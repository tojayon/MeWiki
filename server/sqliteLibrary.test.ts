import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm, readdir, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { tmpdir } from "node:os";
import {
  createResearchNote,
  createResearchNotebook,
  updateResearchNote,
} from "../src/domain/researchNotebook.ts";
import { isDeferredNote } from "../src/domain/researchNoteCatalog.ts";
import { createFolder, deleteFolder, moveNotes } from "../src/domain/researchFolders.ts";
import { ensureTheoryMaps } from "../src/domain/researchTheoryMap.ts";
import { researchNoteLinkMarkdown } from "../src/domain/researchNoteLinks.ts";
import {
  createResearchLibraryFile,
  parseResearchLibraryFile,
  RESEARCH_LIBRARY_FILENAME,
  SQLITE_LIBRARY_FILENAME,
} from "../src/state/researchLibraryFile.ts";
import { libraryDelta } from "../src/state/researchLibraryDelta.ts";
import {
  ResearchLibraryController,
  type LibraryPendingRecovery,
} from "../src/state/researchLibraryController.ts";
import { ResearchLibraryClient } from "../src/state/researchLibraryClient.ts";
import { createResearchLibraryMiddleware } from "./researchLibraryPlugin.ts";
import { ResearchLibraryStore } from "./researchLibraryStore.ts";

let root = "";
let server: Server | undefined;
afterEach(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
  }
  if (
    path.dirname(root) === path.resolve(tmpdir()) &&
    path.basename(root).startsWith("mewiki-db-test-")
  )
    await rm(root, { recursive: true, force: true });
});

async function fixture(
  storage: "json" | "sqlite" = "sqlite",
  historyLimit = 3,
) {
  root = await mkdtemp(path.join(tmpdir(), "mewiki-db-test-"));
  const directory = path.join(root, "小组笔记");
  const settingsFile = path.join(root, "isolated.json");
  const store = new ResearchLibraryStore({ settingsFile, historyLimit });
  const first = createResearchNote("第一篇");
  const second = createResearchNote("后续推导");
  const third = createResearchNote("待查");
  first.blocks = [
    { id: "a", type: "paragraph", text: '中文检索 AND 50% _ 中文 "测"' },
  ];
  second.reviewStatus = "reviewed";
  second.blocks = [
    {
      id: "f",
      type: "formula",
      tex: "x",
      derivationReferences: [
        { id: "r", title: "依据", sourceNoteId: first.id, blockIds: ["a"] },
      ],
    },
  ];
  third.blocks = [
    {
      id: "b",
      type: "paragraph",
      text: "保留未加载正文" + researchNoteLinkMarkdown(first),
    },
  ];
  const notebook = ensureTheoryMaps({
    ...createResearchNotebook(),
    view: "notes",
    activeNoteId: first.id,
    notes: [first, second, third],
  });
  const initial = await store.connect({
    directory,
    notebook,
    mode: "create",
    storage,
  });
  const base = { directory, baseRevision: initial.file!.revision };
  const dbFile = path.join(directory, SQLITE_LIBRARY_FILENAME);
  return {
    directory,
    store,
    settingsFile,
    base,
    first: notebook.notes[0],
    second: notebook.notes[1],
    third: notebook.notes[2],
    notebook,
    dbFile,
  };
}
async function transport(store: ResearchLibraryStore) {
  const handler = createResearchLibraryMiddleware(store);
  server = createServer((request, response) => {
    void handler(request, response, () => response.end());
  });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const url =
    "http://127.0.0.1:" + (typeof address === "object" ? address!.port : 0);
  const writes: string[] = [];
  const client = new ResearchLibraryClient((input, init) => {
    if (init?.method === "PUT") writes.push(String(init.body));
    return fetch(url + input, init);
  });
  return { client, writes };
}

describe("SQLite local library", () => {
  it("persists folders as settings and moves catalog-only notes without overwriting their bodies", async () => {
    const { store, notebook, third, base } = await fixture();
    const { client, writes } = await transport(store);
    const options = {
      state: notebook, client, cache: { write() {}, original: () => null },
      autosave: { enabled: false, delayMs: 600 },
    };
    const initial = new ResearchLibraryController(options);
    await initial.initialize();
    const root = createFolder(initial.getSnapshot().notebook, "research", null, "研究");
    const nested = createFolder(root.state, "research", root.folder.id, "测试");
    initial.setState(moveNotes(nested.state, "research", [third.id], nested.folder.id));
    expect(isDeferredNote(initial.getSnapshot().notebook.notes[2])).toBe(true);
    await initial.flush();
    expect(JSON.parse(writes[0]).delta).toMatchObject({
      settings: { folders: [root.folder, nested.folder] },
      noteHeaders: [{ id: third.id, folderId: nested.folder.id, order: 0 }],
    });
    initial.dispose();
    const disk = (await store.read()).file!;
    expect(disk.notebook.notes[2]).toEqual({ ...third, folderId: nested.folder.id, order: 0 });
    const broken = { ...disk.notebook, folders: [root.folder] };
    await expect(store.saveDelta({ ...base, baseRevision: disk.revision,
      delta: libraryDelta(disk.notebook, broken)! })).rejects.toThrow("所属目录");
    const reopened = new ResearchLibraryController(options);
    await reopened.initialize();
    expect(reopened.getSnapshot().notebook.folders).toEqual(nested.state.folders);
    reopened.setState(current => deleteFolder(current, "research", nested.folder.id));
    await reopened.loadNotes([third.id]);
    expect(reopened.getSnapshot().notebook.notes[2]).toEqual({ ...third, folderId: root.folder.id, order: 0 });
    await reopened.flush();
    reopened.dispose();
    expect((await store.read()).file!.notebook.folders).toEqual([root.folder]);
  });
  it("publishes only a complete migration, retains the exact JSON and fails closed on missing or broken databases", async () => {
    const { directory, store, settingsFile, base, dbFile } =
      await fixture("json");
    const source = path.join(directory, RESEARCH_LIBRARY_FILENAME);
    const bytes = await readFile(source);
    await expect(
      store.upgrade({ ...base, baseRevision: "stale" }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      store.upgrade(base, "default", async () => {
        throw new Error("缺少附件");
      }),
    ).rejects.toThrow("缺少附件");
    expect(await readdir(directory)).not.toContain(SQLITE_LIBRARY_FILENAME);
    const upgraded = await store.upgrade(base);
    expect(upgraded.storage).toBe("sqlite");
    expect(upgraded.file!.notebook).toEqual(
      (await parseResearchLibraryFile(bytes.toString())).notebook,
    );
    const restart = new ResearchLibraryStore({ settingsFile });
    expect((await restart.read()).file!.revision).toBe(upgraded.file!.revision);
    expect(upgraded.file!.revision).not.toBe(base.baseRevision);
    await expect(
      store.save({ ...base, notebook: upgraded.file!.notebook }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(store.upgrade(base)).rejects.toMatchObject({ status: 409 });
    await store.save({
      ...base,
      baseRevision: upgraded.file!.revision,
      notebook: { ...upgraded.file!.notebook, view: "maps" },
    });
    expect(await readFile(source)).toEqual(bytes);
    await writeFile(dbFile, "损坏");
    expect(await restart.read()).toMatchObject({
      file: null,
      error: expect.any(String),
    });
    await rm(dbFile);
    expect(await restart.read()).toMatchObject({
      file: null,
      error: expect.stringContaining("mewiki.db"),
    });
    await expect(
      store.save({ ...base, notebook: upgraded.file!.notebook }),
    ).rejects.toThrow();
    expect(await readFile(source)).toEqual(bytes);
  });
  it("rolls back a failed multi-entity operation and protects concurrent revisions across stores", async () => {
    const { base, store, settingsFile, first, second, dbFile } =
      await fixture();
    const next = { ...first, title: "新值" };
    const delta = {
      changes: [{ kind: "notes" as const, put: [next], remove: [] }],
    };
    await expect(
      store.saveDelta({
        ...base,
        delta: {
          changes: [
            ...delta.changes,
            { kind: "symbols", put: [], remove: ["missing"], order: [] },
          ],
        },
      }),
    ).rejects.toThrow();
    expect((await store.read()).file!.notebook.notes[0]).toEqual(first);
    const peer = new ResearchLibraryStore({ settingsFile });
    const saved = await store.saveDelta({ ...base, delta });
    await expect(peer.saveDelta({ ...base, delta })).rejects.toMatchObject({
      status: 409,
    });
    expect((await peer.read()).file!.revision).toBe(saved.revision);
    const db = new DatabaseSync(dbFile, { readOnly: true });
    try {
      expect(
        db.prepare("SELECT kind,id FROM entities WHERE since>1").all(),
      ).toEqual([{ kind: "notes", id: first.id }]);
      expect(
        db
          .prepare("SELECT count(*) AS n FROM entities WHERE id=?")
          .get(second.id)?.n,
      ).toBe(1);
    } finally {
      db.close();
    }
    expect(await store.history()).toHaveLength(1);
  });
  it("queries Chinese substrings, literals and backlinks and restores them with entity order and old history", async () => {
    const { store, base, first, second, third, notebook } =
      await fixture("json");
    const original = await store.save({
      ...base,
      notebook: { ...notebook, view: "foundations" },
    });
    const query = { ...base, baseRevision: original.file!.revision };
    query.baseRevision = (await store.upgrade(query)).file!.revision;
    for (const text of ["中文", "中文检索", "AND", "50%", "% _", '"测"', "测"])
      expect(await store.search({ ...query, text })).toEqual([first.id]);
    expect(
      (await store.backlinks({ ...query, target: first.id }))
        .map((row) => row.noteId)
        .sort(),
    ).toEqual([second.id, third.id].sort());
    const next = {
      ...original.file!.notebook,
      notes: [third, { ...first, blocks: [] }],
    };
    const change = await store.saveDelta({
      ...query,
      delta: libraryDelta(original.file!.notebook, next)!,
    });
    const live = { directory: base.directory, baseRevision: change.revision };
    expect((await store.read()).file!.notebook.notes).toEqual(next.notes);
    expect(await store.search({ ...live, text: "中文" })).toEqual([]);
    expect(
      (await store.backlinks({ ...live, target: first.id })).map(
        (row) => row.noteId,
      ),
    ).toEqual([third.id]);
    const history = await store.history();
    expect(history).toHaveLength(2);
    const restored = await store.restore({
      ...live,
      filename: history[0].filename,
    });
    expect(restored.file!.notebook).toEqual(original.file!.notebook);
    expect(
      (
        await store.restore({
          ...live,
          baseRevision: restored.file!.revision,
          filename: history[1].filename,
        })
      ).file!.notebook.view,
    ).toBe(notebook.view);
  });
  it("retains a verified draft after a lost receipt without silently adopting concurrent unseen edits", async () => {
    const { store, notebook, first, third } = await fixture();
    const { client } = await transport(store);
    const controller = new ResearchLibraryController({
      state: notebook,
      client,
      cache: { write() {}, original: () => null },
      autosave: { enabled: false, delayMs: 600 },
    });
    await controller.initialize();
    const submit = client.saveDelta.bind(client);
    client.saveDelta = async (request) => {
      await submit(request);
      throw new Error("lost response");
    };
    controller.setState((state) =>
      updateResearchNote(state, first.id, { title: "first edit" }),
    );
    await expect(controller.flush()).rejects.toThrow("lost response");
    await controller.retry();
    expect(controller.hasUnsavedChanges()).toBe(false);
    controller.dispose();
    const second = new ResearchLibraryController({
      state: notebook,
      client,
      cache: { write() {}, original: () => null },
      autosave: { enabled: false, delayMs: 600 },
    });
    await second.initialize();
    second.setState((state) =>
      updateResearchNote(state, first.id, { title: "second edit" }),
    );
    await expect(second.flush()).rejects.toThrow("lost response");
    const remote = await store.read();
    await store.saveDelta({
      directory: remote.directory!,
      baseRevision: remote.file!.revision,
      delta: {
        changes: [
          { kind: "notes", put: [{ ...third, blocks: [] }], remove: [] },
        ],
      },
    });
    await expect(second.retry()).rejects.toThrow("不同的新版本");
    expect(second.getSnapshot().status).toBe("conflict");
    expect((await second.completeNotebook()).notes[2].blocks).toEqual(
      third.blocks,
    );
    second.dispose();
  });
  it("only allows the issuing library, version and directory to export after removal", async () => {
    const { store, notebook, base } = await fixture();
    const directory = path.join(root, "second");
    const profile = await store.registerLibrary({
      name: "隔离版",
      directory,
      mode: "create",
      notebook,
    });
    const location = await store.workspace(profile.id);
    if (!("outline" in location) || !location.outline)
      throw new Error("missing outline");
    const request = {
      directory,
      baseRevision: location.outline.revision,
      exportGrant: location.exportGrant,
    };
    await store.removeLibrary(profile.id);
    await expect(
      store.readRevision(request, profile.id),
    ).resolves.toMatchObject({
      directory,
      file: { revision: request.baseRevision },
    });
    await expect(
      store.readRevision({ ...request, ...base }, profile.id),
    ).rejects.toThrow();
    await expect(
      store.readRevision({ ...request, exportGrant: undefined }, profile.id),
    ).rejects.toThrow();
    await expect(store.readRevision(request, "default")).rejects.toThrow();
    await expect(
      store.saveDelta({ ...request, delta: { changes: [] } }, profile.id),
    ).rejects.toThrow();
  });
  it("keeps catalog-only notes intact when a client clones metadata, and protects expired drafts", async () => {
    const { store, first, third, notebook, base } = await fixture("sqlite", 1);
    const { client } = await transport(store);
    let pending: LibraryPendingRecovery | null = null;
    const cache = {
      write() {},
      original: () => null,
      pending(value: LibraryPendingRecovery | null) {
        pending = value;
      },
    };
    const options = {
      state: notebook,
      client,
      cache,
      autosave: { enabled: false, delayMs: 600 },
    };
    const controller = new ResearchLibraryController(options);
    await controller.initialize();
    controller.setState((state) => {
      const changed = structuredClone(state);
      changed.notes[2].tags = ["从未加载"];
      return changed;
    });
    expect(isDeferredNote(controller.getSnapshot().notebook.notes[2])).toBe(
      true,
    );
    expect((await controller.completeNotebook()).notes[2].blocks).toEqual(
      third.blocks,
    );
    const recovery = JSON.parse(JSON.stringify(pending));
    expect(recovery.delta.noteHeaders[0].id).toBe(third.id);
    controller.dispose();
    for (let i = 0; i < 2; i++) {
      const change = await store.saveDelta({
        ...base,
        delta: {
          changes: [
            {
              kind: "notes",
              put: [{ ...first, title: "新版本" + i }],
              remove: [],
            },
          ],
        },
      });
      base.baseRevision = change.revision;
    }
    const next = new ResearchLibraryController({ ...options, recovery });
    await next.initialize();
    expect(next.getSnapshot().error).toContain("已保留草稿");
    await expect(next.exportBackup()).rejects.toThrow("已保留草稿");
    expect(pending).toEqual(recovery);
    next.dispose();
  });
  it("retains bounded version ranges and rejects corrupt payloads instead of silently overwriting them", async () => {
    const { store, base, first, dbFile } = await fixture();
    for (let i = 0; i < 7; i++) {
      const saved = await store.saveDelta({
        ...base,
        delta: {
          changes: [
            {
              kind: "notes",
              remove: [],
              put: [{ ...first, title: "历史" + i }],
            },
          ],
        },
      });
      base.baseRevision = saved.revision;
    }
    const history = await store.history();
    expect(history).toHaveLength(3);
    const restored = await store.restore({
      ...base,
      filename: history[2].filename,
    });
    expect(restored.file!.notebook.notes[0].title).toBe("历史3");
    const db = new DatabaseSync(dbFile);
    try {
      db.prepare(
        "UPDATE entities SET payload='{}' WHERE id=? AND until IS NULL",
      ).run(first.id);
    } finally {
      db.close();
    }
    expect((await store.read()).error).toContain("完整性");
    await expect(
      store.saveDelta({
        ...base,
        baseRevision: restored.file!.revision,
        delta: { changes: [{ kind: "notes", remove: [], put: [first] }] },
      }),
    ).rejects.toThrow("完整性");
  });
  it("loads bodies on demand, overlays metadata without deleting text, and recovers unsaved deltas across refresh", async () => {
    const { store, first, second, third, notebook } = await fixture();
    const { client, writes } = await transport(store);
    const pending: LibraryPendingRecovery[] = [];
    const cache = {
      write() {
        throw new Error("SQLite must not write a full browser cache");
      },
      original: () => null,
      pending(value: LibraryPendingRecovery | null) {
        if (value) pending.push(value);
      },
    };
    const options = {
      state: notebook,
      client,
      cache,
      autosave: { enabled: false, delayMs: 600 },
    };
    const controller = new ResearchLibraryController(options);
    await controller.initialize();
    await controller.retry("automatic");
    const view = controller.getSnapshot();
    expect(view.status).toBe("saved");
    expect(view.notebook.notes.map(isDeferredNote)).toEqual([
      false,
      true,
      true,
    ]);
    expect(view.cacheError).toBe("");
    await expect(createResearchLibraryFile(view.notebook)).rejects.toThrow(
      "正文",
    );
    controller.setState((state) =>
      updateResearchNote(state, first.id, { title: "当前修改" }),
    );
    expect(controller.getSnapshot().notebook.notes[1].reviewStatus).toBe(
      "pending",
    );
    const delta = pending.at(-1)!.delta!;
    expect(JSON.stringify(delta)).not.toContain("保留未加载正文");
    expect(
      (await parseResearchLibraryFile(await controller.exportBackup())).notebook
        .notes[2],
    ).toEqual(third);
    await controller.flush();
    expect(writes).toHaveLength(1);
    expect(writes[0]).not.toContain("保留未加载正文");
    expect(
      JSON.parse(writes[0]).delta.noteHeaders.map(
        (note: { id: string }) => note.id,
      ),
    ).toContain(second.id);
    const disk = (await store.read()).file!.notebook;
    expect(disk.notes[1].blocks).toEqual(second.blocks);
    expect(disk.notes[2]).toEqual(third);
    await controller.loadNotes([second.id]);
    expect(controller.hasUnsavedChanges()).toBe(false);
    expect(controller.getSnapshot().notebook.notes.map(isDeferredNote)).toEqual(
      [false, false, true],
    );
    controller.setState((state) =>
      updateResearchNote(state, second.id, { title: "待恢复" }),
    );
    const recovery = JSON.parse(
      JSON.stringify({ ...pending.at(-1), notebook: undefined }),
    );
    controller.dispose();
    const recovered = new ResearchLibraryController({ ...options, recovery });
    await recovered.initialize();
    expect(recovered.getSnapshot().status).toBe("pending");
    expect(recovered.getSnapshot().notebook.notes[1].title).toBe("待恢复");
    await recovered.flush();
    expect((await store.read()).file!.notebook.notes[2]).toEqual(third);
    recovered.dispose();
  });
});
