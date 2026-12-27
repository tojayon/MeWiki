import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { createResearchNotebook } from "../src/domain/researchNotebook.ts";
import {
  parseResearchLibraryFile,
  RESEARCH_LIBRARY_FILENAME,
} from "../src/state/researchLibraryFile.ts";
import { createExternalAiReview } from '../src/ai/externalReview.ts';
import { createNotebookFixture } from '../src/domain/testUtils/notebook.ts';
import { planExternalApprovals, type ReviewSnapshot } from '../src/ai/externalReviewBatch.ts';
import { libraryDelta } from '../src/state/researchLibraryDelta.ts';
import { ResearchLibraryStore } from "./researchLibraryStore.ts";

const roots: string[] = [];
async function fixture(limit = 30) {
  const root = await mkdtemp(path.join(tmpdir(), "webbench-library-test-"));
  roots.push(root);
  return {
    root,
    directory: path.join(root, "用户 资料库"),
    store: new ResearchLibraryStore({
      settingsFile: path.join(root, "settings.json"),
      historyLimit: limit,
    }),
  };
}
afterEach(async () => {
  for (const root of roots.splice(0)) {
    if (
      path.dirname(root) !== path.resolve(tmpdir()) ||
      !path.basename(root).startsWith("webbench-library-test-")
    )
      throw new Error("Invalid test cleanup path");
    await rm(root, { recursive: true, force: true });
  }
});

describe("local research library storage", () => {
  it.each(['json', 'sqlite'] as const)('refreshes the MCP reader after an independent save and marks only pre-archive revision races in %s', async storage => {
    const { root, directory, store } = await fixture();
    const notebook = createNotebookFixture();
    const lib = await store.registerLibrary({ name: '独立窗口', mode: 'create', storage, directory, notebook });
    const mcp = new ResearchLibraryStore({ settingsFile: path.join(root, 'settings.json') });
    const read = mcp.createExternalAiReader(lib.id, directory);
    const first = await read();
    if (storage === 'sqlite') {
      expect(await read()).toBe(first);
      expect(await mcp.createExternalAiReader(lib.id, directory)()).not.toBe(first);
    }
    const next = structuredClone(first.notebook);
    next.notes[0].title = '桌面端刚刚修改';
    const saved = await store.save({ directory, baseRevision: first.revision, notebook: next }, lib.id);
    const active = await store.aiConversations(lib.id, 'open', {}) as ReviewSnapshot;
    await expect(mcp.archiveExternalAiReview(lib.id, directory, first.revision, active.session))
      .rejects.toMatchObject({ code: 'REVIEW_REVISION_CHANGED', status: 409 });
    expect(await store.aiConversations(lib.id, 'list', {})).toEqual([]);
    const refreshed = await read();
    expect(refreshed.revision).toBe(saved.file!.revision);
    expect(refreshed.notebook.notes[0].title).toBe('桌面端刚刚修改');
    expect(first.notebook.notes[0].title).not.toBe(refreshed.notebook.notes[0].title);
    if (storage === 'sqlite') expect(await read()).toBe(refreshed);
    await expect(mcp.archiveExternalAiReview(lib.id, directory, refreshed.revision, active.session))
      .rejects.not.toHaveProperty('code', 'REVIEW_REVISION_CHANGED');
  });

  it('rejects a cached MCP read after a directory change, a mismatched library or removal', async () => {
    const { root, directory, store } = await fixture();
    const notebook = createNotebookFixture();
    const lib = await store.registerLibrary({ name: '测试一', mode: 'create', directory, notebook });
    const read = store.createExternalAiReader(lib.id, directory);
    const original = await read();
    const other = path.join(root, '另一个库');
    const second = await store.registerLibrary({ name: '测试二', mode: 'create', directory: other, notebook });
    await expect(store.createExternalAiReader(second.id, directory)()).rejects.toThrow('目录已改变');
    const moved = path.join(root, '目录变更');
    await store.connect({ directory: moved, mode: 'create', notebook }, lib.id);
    await expect(read()).rejects.toThrow('目录已改变');
    const active = await store.aiConversations(lib.id, 'open', {}) as ReviewSnapshot;
    await expect(store.archiveExternalAiReview(lib.id, directory, original.revision, active.session))
      .rejects.not.toHaveProperty('code', 'REVIEW_REVISION_CHANGED');
    const rebound = store.createExternalAiReader(lib.id, moved);
    expect((await rebound()).revision).not.toBe(original.revision);
    await store.removeLibrary(lib.id);
    await expect(rebound()).rejects.toThrow('移除');
  });

  it.each(['json', 'sqlite'] as const)('commits the review and notebook together in %s, including a lost receipt', async storage => {
    const { directory, store } = await fixture();
    const notebook = createNotebookFixture(), noteId = 'fixture-definition';
    const lib = await store.registerLibrary({ name: '审阅', mode: 'create', directory, storage, notebook });
    const { file } = await store.read(lib.id);
    const call = createExternalAiReview({ libraryId: lib.id, read: async () => file!,
      archive: (revision, session) => store.archiveExternalAiReview(lib.id, directory, revision, session) });
    await call('read_note', { noteId });
    await call('propose_edit', { action: 'block-insert', blockType: 'paragraph', noteId, fields: { text: '仅插入一次' } });
    await call('submit_review');
    const active = await store.aiConversations(lib.id, 'open', {}) as ReviewSnapshot;
    const conversationId = active.session.conversationId!, id = active.session.proposals[0].id;
    const selection = [{ conversationId, ids: [id], revision: active.revision }];
    const { updates, notebook: next } = planExternalApprovals(file!.notebook, lib.id, selection, [active], { action: 'apply', baseRevision: file!.revision });
    const transaction = crypto.randomUUID(), request = { activeId: conversationId, revision: active.revision, transaction,
      items: updates.map(item => ({ ...item, conversationId })),
      write: { directory, baseRevision: file!.revision, delta: libraryDelta(file!.notebook, next)! } };
    const read = () => store.aiConversations(lib.id, 'open', {});
    await expect(store.aiConversations(lib.id, 'save-reviews', { ...request, write: { ...request.write, baseRevision: 'stale' } })).rejects.toThrow();
    expect(await read()).toEqual(active);
    await expect(store.aiConversations(lib.id, 'save-reviews', { ...request, write: { ...request.write, delta: { changes: [{ kind: 'notes', put: [{}], remove: [] }] } } })).rejects.toThrow();
    expect(await read()).toEqual(active);
    expect((await store.read(lib.id)).file?.revision).toBe(file!.revision);
    const receipt = await store.aiConversations(lib.id, 'save-reviews', request) as { revisions: string[]; saved: { revision: string } };
    expect((await store.read(lib.id)).file?.revision).toBe(receipt.saved.revision);
    expect(await read()).toMatchObject({ revision: receipt.revisions[0], session: { appliedIds: [id] } });
    expect(await store.aiConversations(lib.id, 'review-receipt', { transaction })).toMatchObject({
      revisions: receipt.revisions, saved: { revision: receipt.saved.revision },
    });
    await expect(store.aiConversations(lib.id, 'save-reviews', request)).rejects.toThrow();
    expect((await store.read(lib.id)).file!.notebook.notes.find(item => item.id === noteId)!.blocks.filter(block =>
      'text' in block && block.text === '仅插入一次')).toHaveLength(1);
  });

  it("waits for a transient MCP lock without overwriting a pending desktop draft", async () => {
    const { root, store } = await fixture();
    const opened = await store.aiConversations('default', 'open', {}) as { revision: string; session: object };
    const lock = path.join(root, 'settings.json.lock');
    await writeFile(lock, JSON.stringify({ pid: process.pid }));
    const pending = store.aiConversations('default', 'save', { revision: opened.revision, current: { ...opened.session, draft: '保留我的草稿' } });
    const release = new Promise<void>((resolve, reject) => setTimeout(() => { void rm(lock).then(resolve, reject); }, 80));
    await Promise.all([release, pending]);
    expect(await store.aiConversations('default', 'open', {})).toMatchObject({ session: { draft: '保留我的草稿' } });
  });
  it("persists custom object storage credentials privately and returns only a redacted status", async () => {
    const { root, store } = await fixture();
    const config = {
      endpoint: "https://objects.example.test",
      region: "us-east-1",
      bucket: "private-library",
      prefix: "mewiki/attachments",
      forcePathStyle: false,
      accessKeyId: "test-access-key",
      secretAccessKey: "test-secret-key-value",
    };
    expect(await store.updateObjectStorage(config)).toEqual({
      enabled: true,
      endpoint: config.endpoint,
      region: config.region,
      bucket: config.bucket,
      prefix: config.prefix,
      forcePathStyle: false,
      hasCredentials: true,
    });
    expect(JSON.stringify(await store.objectStorageStatus())).not.toContain(config.accessKeyId);
    expect(JSON.stringify(await store.objectStorageStatus())).not.toContain(config.secretAccessKey);
    const persisted = await readFile(path.join(root, "settings.json"), "utf8");
    expect(persisted).toContain(config.accessKeyId);
    expect(persisted).toContain(config.secretAccessKey);
    const restarted = new ResearchLibraryStore({ settingsFile: path.join(root, "settings.json") });
    expect(await restarted.objectStorageCredentials()).toEqual(config);
    expect(await restarted.objectStorageStatus()).toMatchObject({ enabled: true, hasCredentials: true });
  });

  it("backs up original browser data before switching to a read-back verified local library", async () => {
    const { directory, store } = await fixture();
    const notebook = createResearchNotebook();
    expect(await store.read()).toEqual({ directory: null, file: null });
    expect((await store.inspect(directory)).exists).toBe(false);
    const result = await store.connect({
      directory,
      mode: "create", storage: "json",
      notebook,
      browserBackup: {
        current: JSON.stringify(notebook),
        legacy: "原始旧数据",
      },
    });
    expect(result.file!.notebook).toEqual(notebook);
    expect(
      (
        await parseResearchLibraryFile(
          await readFile(
            path.join(directory, RESEARCH_LIBRARY_FILENAME),
            "utf8",
          ),
        )
      ).notebook,
    ).toEqual(notebook);
    const migrations = await readdir(path.join(directory, "migration-backups"));
    const original = JSON.parse(
      await readFile(
        path.join(directory, "migration-backups", migrations[0]),
        "utf8",
      ),
    );
    expect(original.browser.legacy).toBe("原始旧数据");
    expect(
      (await parseResearchLibraryFile(JSON.stringify(original.snapshot)))
        .notebook,
    ).toEqual(notebook);
    expect((await store.read()).file!.revision).toBe(result.file!.revision);
  });

  it("does not overwrite an existing target and remembers the directory across service restarts", async () => {
    const { root, directory, store } = await fixture();
    const notebook = createResearchNotebook();
    const saved = await store.connect({ directory, mode: "create", storage: "json", notebook });
    await expect(
      store.connect({ directory, mode: "create", storage: "json", notebook }),
    ).rejects.toThrow("已有");
    const restarted = new ResearchLibraryStore({
      settingsFile: path.join(root, "settings.json"),
    });
    expect((await restarted.read()).file!.revision).toBe(saved.file!.revision);
    await expect(store.inspect("relative/path")).rejects.toThrow("完整");
  });

  it("serializes competing writes, rejects stale revisions and retains a recoverable previous version", async () => {
    const { directory, store } = await fixture();
    const notebook = createResearchNotebook();
    const original = (
      await store.connect({ directory, mode: "create", storage: "json", notebook })
    ).file!;
    const edited = structuredClone(notebook);
    edited.notes[0].title = "成功的第一份修改";
    const request = {
      directory,
      baseRevision: original.revision,
      notebook: edited,
    };
    const results = await Promise.allSettled([
      store.save(request),
      store.save(request),
    ]);
    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === "rejected"),
    ).toHaveLength(1);
    const history = await store.history();
    expect(history).toHaveLength(1);
    const current = (await store.read()).file!;
    const restored = await store.restore({
      directory,
      baseRevision: current.revision,
      filename: history[0].filename,
    });
    expect(restored.file!.notebook).toEqual(notebook);
    expect((await store.history()).length).toBe(2);
  });

  it("rejects writes to a previous binding after another page switches directories", async () => {
    const { root, directory, store } = await fixture();
    const notebook = createResearchNotebook();
    const first = (await store.connect({ directory, mode: "create", storage: "json", notebook }))
      .file!;
    const other = path.join(root, "另一目录");
    await store.connect({ directory: other, mode: "create", storage: "json", notebook });
    await expect(
      store.save({ directory, baseRevision: first.revision, notebook }),
    ).rejects.toThrow("目录已更改");
    expect((await store.read()).directory).toBe(other);
  });

  it("keeps bounded history and preserves current files when an import is invalid", async () => {
    const { directory, store } = await fixture(3);
    const notebook = createResearchNotebook();
    let current = (await store.connect({ directory, mode: "create", storage: "json", notebook }))
      .file!;
    for (let i = 0; i < 5; i++) {
      const next = structuredClone(notebook);
      next.notes[0].title = `历史 ${i}`;
      current = (
        await store.save({
          directory,
          baseRevision: current.revision,
          notebook: next,
        })
      ).file!;
    }
    expect(await store.history()).toHaveLength(3);
    await expect(
      store.importBackup({
        directory,
        baseRevision: current.revision,
        content: "{}",
      }),
    ).rejects.toThrow("备份");
    expect((await store.read()).file!.revision).toBe(current.revision);
    await expect(
      store.restore({
        directory,
        baseRevision: current.revision,
        filename: "../settings.json",
      }),
    ).rejects.toThrow("历史");
  });
  it("preserves the unsaved editor snapshot before restoring a history entry", async () => {
    const { directory, store } = await fixture();
    const notebook = createResearchNotebook();
    const original = (
      await store.connect({ directory, mode: "create", storage: "json", notebook })
    ).file!;
    const current = (
      await store.save({
        directory,
        baseRevision: original.revision,
        notebook: { ...notebook, view: "maps" },
      })
    ).file!;
    const draft = structuredClone(notebook);
    draft.notes[0].title = "未保存的编辑也须保留";
    const history = await store.history();
    await store.restore({
      directory,
      baseRevision: current.revision,
      filename: history[0].filename,
      draft: { notebook: draft, browserBackup: { current: "原始草稿" } },
    });
    const files = await readdir(path.join(directory, "migration-backups"));
    const copies = await Promise.all(
      files.map(async (file) =>
        JSON.parse(
          await readFile(
            path.join(directory, "migration-backups", file),
            "utf8",
          ),
        ),
      ),
    );
    expect(
      copies.some(
        (file) =>
          file.snapshot.notebook.notes[0].title === "未保存的编辑也须保留",
      ),
    ).toBe(true);
  });

  it("pauses on a damaged main file and can explicitly recover history while preserving the damaged bytes", async () => {
    const { directory, store } = await fixture();
    const notebook = createResearchNotebook();
    const original = (
      await store.connect({ directory, mode: "create", storage: "json", notebook })
    ).file!;
    await store.save({
      directory,
      baseRevision: original.revision,
      notebook: { ...notebook, view: "maps" },
    });
    await writeFile(
      path.join(directory, RESEARCH_LIBRARY_FILENAME),
      "损坏原文",
      "utf8",
    );
    expect(await store.read()).toMatchObject({
      directory,
      file: null,
      error: expect.stringContaining("JSON"),
    });
    await expect(
      store.save({ directory, baseRevision: original.revision, notebook }),
    ).rejects.toThrow();
    const history = await store.history();
    const restored = await store.restore({
      directory,
      baseRevision: null,
      filename: history[0].filename,
    });
    expect(restored.file!.notebook).toEqual(notebook);
    const recovery = (
      await readdir(path.join(directory, "migration-backups"))
    ).find((filename) => filename.startsWith("damaged-"))!;
    expect(
      await readFile(
        path.join(directory, "migration-backups", recovery),
        "utf8",
      ),
    ).toBe("损坏原文");
  });
});
