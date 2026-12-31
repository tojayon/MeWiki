import { createNotebookFixture as createResearchNotebook } from "../domain/testUtils/notebook.ts";
import { createFolder, moveNotes } from "../domain/researchFolders.ts";
import { afterEach, describe, expect, it, vi } from "vitest";

import { notebookAutosaveKey, readNotebookAutosave } from "./notebookAutosave.ts";
import { createLibrarySession } from "./researchLibrarySession.ts";
import {
  createResearchLibraryFile,
  type ResearchLibraryFile,
} from "./researchLibraryFile.ts";
import { ResearchLibraryController, type LibraryPendingRecovery } from "./researchLibraryController.ts";
import {
  ResearchLibraryHttpError,
  type ResearchLibraryTransport,
  type LibraryLocation,
} from "./researchLibraryClient.ts";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((accept, refuse) => {
    resolve = accept;
    reject = refuse;
  });
  return { promise, resolve, reject };
}
async function fixture() {
  let file = await createResearchLibraryFile(createResearchNotebook());
  let saveGate: ReturnType<typeof deferred<void>> | undefined;
  let readGate: ReturnType<typeof deferred<LibraryLocation>> | undefined;
  let error: Error | undefined;
  const writes: string[] = [];
  const client: ResearchLibraryTransport = {
    read: async () =>
      readGate ? await readGate.promise : { directory: "D:/library", file },
    inspect: async (directory) => ({ directory, exists: false, summary: null }),
    connect: async (request) => ({
      directory: request.directory,
      file: await createResearchLibraryFile(request.notebook),
    }),
    save: async (request) => {
      const base = file.revision;
      if (saveGate) await saveGate.promise;
      if (error) throw error;
      if (request.baseRevision !== base)
        throw new ResearchLibraryHttpError("已有新版本", 409);
      file = await createResearchLibraryFile(request.notebook);
      writes.push(file.notebook.notes[0].title);
      return { directory: "D:/library", file };
    },
    history: async () => [],
    restore: async () => ({ directory: "D:/library", file }),
    importBackup: async () => ({ directory: "D:/library", file }),
  };
  const cached: string[] = [];
  const pending = vi.fn<(value: LibraryPendingRecovery | null) => void>();
  const controller = new ResearchLibraryController({
    client,
    state: createResearchNotebook(),
    delay: 60_000,
    cache: {
      pending,
      write: (state) => {
        cached.push(state.notes[0].title);
      },
      original: () => ({ current: "原始浏览器数据" }),
    },
  });
  const edit = (title: string) =>
    controller.setState((state) => ({
      ...state,
      notes: state.notes.map((note, index) =>
        index ? note : { ...note, title },
      ),
    }));
  return {
    controller,
    edit,
    writes,
    cached,
    pending,
    file: () => file,
    setFile: (next: ResearchLibraryFile) => {
      file = next;
    },
    blockSave: () => (saveGate = deferred<void>()),
    blockRead: () => (readGate = deferred<LibraryLocation>()),
    fail: (next?: Error) => {
      error = next;
    },
  };
}

describe("notebook autosave preferences", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("keeps preferences local to the library and reads changes from other windows without echoing them", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: vi.fn((key: string, value: string) => { values.set(key, value); }),
    };
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("sessionStorage", { getItem: () => null });
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("document", new EventTarget());
    const key = notebookAutosaveKey("one");
    const session = createLibrarySession("one");
    session.watchBrowser();
    expect(session.controller.getSnapshot().autosave).toEqual({ enabled: true, delayMs: 600 });
    const disabled = { enabled: false, delayMs: 10000 };
    session.controller.setAutosave(disabled);
    expect(readNotebookAutosave(storage, key)).toEqual(disabled);
    expect(readNotebookAutosave(storage, notebookAutosaveKey("two"))).toEqual({ enabled: true, delayMs: 600 });
    values.set(key, JSON.stringify({ enabled: true, delayMs: 5000 }));
    window.dispatchEvent(Object.assign(new Event("storage"), { key }));
    expect(session.controller.getSnapshot().autosave).toEqual({ enabled: true, delayMs: 5000 });
    session.stop();
    values.set(key, JSON.stringify({ enabled: false, delayMs: -1 }));
    session.watchBrowser();
    expect(session.controller.getSnapshot().autosave).toEqual({ enabled: false, delayMs: 600 });
    values.delete(key);
    window.dispatchEvent(Object.assign(new Event("storage"), { key: null }));
    expect(session.controller.getSnapshot().autosave).toEqual({ enabled: true, delayMs: 600 });
    expect(storage.setItem).toHaveBeenCalledTimes(1);
    storage.setItem.mockImplementationOnce(() => { throw new Error("Storage unavailable"); });
    session.controller.setAutosave(disabled);
    expect(session.controller.getSnapshot().autosave).toEqual(disabled);
    expect(session.controller.getSnapshot().cacheError).toContain("自动保存设置");
    session.dispose();
  });

  it("cancels queued and background saves but keeps drafts recoverable and allows explicit saves", async () => {
    vi.useFakeTimers();
    const f = await fixture();
    await f.controller.initialize();
    f.edit("已安排定时保存");
    f.controller.setAutosave({ enabled: false, delayMs: 600 });
    const unregister = f.controller.registerSettingsDraft(() => {
      unregister();
      f.edit("后台保留的草稿");
    });
    await f.controller.flush("automatic");
    vi.advanceTimersByTime(60_000);
    expect(f.controller.getSnapshot().status).toBe("pending");
    expect(f.controller.hasUnsavedChanges()).toBe(true);
    expect(f.cached.at(-1)).toBe("后台保留的草稿");
    expect(f.pending.mock.lastCall?.[0]?.notebook.notes[0].title).toBe("后台保留的草稿");
    expect(f.writes).toEqual([]);
    await f.controller.flush();
    expect(f.writes).toEqual(["后台保留的草稿"]);
    expect(f.pending).toHaveBeenLastCalledWith(null);
    expect(f.controller.hasUnsavedChanges()).toBe(false);
    f.controller.dispose();
  });

  it("schedules pending work from the latest edit when re-enabled or retimed", async () => {
    vi.useFakeTimers();
    const f = await fixture();
    await f.controller.initialize();
    const save = vi.spyOn(f.controller.client, "save");
    f.controller.setAutosave({ enabled: false, delayMs: 1000 });
    f.edit("等待重新开启");
    f.controller.setAutosave({ enabled: true, delayMs: 1000 });
    vi.advanceTimersByTime(900);
    f.controller.setAutosave({ enabled: true, delayMs: 3000 });
    vi.advanceTimersByTime(2999);
    expect(save).not.toHaveBeenCalled();
    f.edit("继续编辑");
    vi.advanceTimersByTime(2999);
    expect(save).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(save).toHaveBeenCalledTimes(1);
    await f.controller.flush();
    expect(f.writes).toEqual(["继续编辑"]);
    f.controller.dispose();
  });

  it.each(["automatic", "manual"] as const)("does not drain a later edit when autosave is disabled during a %s write", async mode => {
    vi.useFakeTimers();
    const f = await fixture();
    await f.controller.initialize();
    const gate = f.blockSave();
    f.edit("已经发出的保存");
    const saving = f.controller.flush(mode);
    f.edit("保持待保存");
    vi.advanceTimersByTime(60_000);
    f.controller.setAutosave({ enabled: false, delayMs: 600 });
    gate.resolve();
    await saving;
    expect(f.writes).toEqual(["已经发出的保存"]);
    expect(f.controller.getSnapshot().status).toBe("pending");
    expect(f.pending.mock.lastCall?.[0]?.baseRevision).toBe(f.file().revision);
    await f.controller.flush();
    expect(f.writes).toEqual(["已经发出的保存", "保持待保存"]);
    f.controller.dispose();
  });

  it("keeps the new delay when an older automatic write finishes", async () => {
    vi.useFakeTimers();
    const f = await fixture();
    await f.controller.initialize();
    const gate = f.blockSave();
    f.edit("正在保存");
    const saving = f.controller.flush("automatic");
    f.edit("按新间隔保存");
    f.controller.setAutosave({ enabled: true, delayMs: 5000 });
    gate.resolve();
    await saving;
    vi.advanceTimersByTime(4999);
    expect(f.writes).toEqual(["正在保存"]);
    expect(f.controller.getSnapshot().status).toBe("pending");
    vi.advanceTimersByTime(1);
    expect(f.controller.getSnapshot().status).toBe("saving");
    await f.controller.flush();
    expect(f.writes).toEqual(["正在保存", "按新间隔保存"]);
    f.controller.dispose();
  });

  it("respects the disabled preference on recovery and retains conflict protection after enabling", async () => {
    vi.useFakeTimers();
    const f = await fixture();
    const draft = structuredClone(f.file().notebook);
    draft.notes[0].title = "恢复后仍待手动保存";
    const controller = new ResearchLibraryController({
      client: f.controller.client,
      state: draft,
      autosave: { enabled: false, delayMs: 600 },
      recovery: { directory: "D:/library", baseRevision: f.file().revision, notebook: draft },
      cache: { write: () => {}, original: () => null },
    });
    await controller.initialize();
    // Switching into a library checks the disk revision a second time.
    await controller.retry("automatic");
    vi.advanceTimersByTime(60_000);
    expect(controller.getSnapshot().status).toBe("pending");
    f.setFile(await createResearchLibraryFile(createResearchNotebook()));
    await controller.synchronize();
    controller.setAutosave({ enabled: true, delayMs: 600 });
    vi.advanceTimersByTime(600);
    expect(controller.getSnapshot().status).toBe("conflict");
    expect(f.writes).toEqual([]);
    controller.dispose();
    f.controller.dispose();
  });
});

describe("research library autosave coordination", () => {
  it("protects a reviewed folder move from simultaneous edits to the same note header", async () => {
    const f = await fixture();
    const project = createFolder(createResearchNotebook(), "research", null, "项目");
    f.setFile(await createResearchLibraryFile(project.state));
    await f.controller.initialize();
    const before = f.controller.getSnapshot().notebook;
    const next = moveNotes(before, "research", ["fixture-results"], project.folder.id);
    const pending = f.controller.commitReviewedChanges(before, next, async () => ({
      saved: { directory: "D:/library", revision: "moved", savedAt: new Date().toISOString(), bytes: 100, elapsedMs: 2 },
    }));
    f.controller.setState({ ...before, notes: before.notes.map(note =>
      note.id === "fixture-results" ? { ...note, title: "并发标题" } : note) });
    await pending;
    expect(f.controller.getSnapshot()).toMatchObject({ revision: "moved", status: "conflict" });
    expect(f.controller.getSnapshot().notebook.notes.find(n => n.id === "fixture-results")?.title).toBe("并发标题");
    f.controller.dispose();
  });
  it("leaves a failed review untouched and keeps edits made during a successful retry", async () => {
    const { controller } = await fixture();
    await controller.initialize();
    const { notebook: before, revision } = controller.getSnapshot();
    const next = { ...before, notes: before.notes.map((note, i) => i ? note : { ...note, title: "审批后" }) };
    await expect(controller.commitReviewedChanges(before, next, async () => { throw new Error("写入失败"); })).rejects.toThrow("写入失败");
    expect(controller.getSnapshot()).toMatchObject({ notebook: before, revision, busy: false, status: "saved" });
    const receipt = deferred<{ saved: { directory: string; revision: string; savedAt: string; bytes: number; elapsedMs: number } }>();
    const pending = controller.commitReviewedChanges(before, next, () => receipt.promise);
    expect(controller.getSnapshot().notebook).toBe(before);
    controller.setState({ ...before, notes: before.notes.map((note, i) => i !== 1 ? note : { ...note, title: "保留后来的修改" }) });
    receipt.resolve({ saved: { directory: "D:/library", revision: "review", savedAt: new Date().toISOString(), bytes: 100, elapsedMs: 2 } });
    await pending;
    expect(controller.getSnapshot()).toMatchObject({ revision: "review", status: "pending", busy: false });
    expect(controller.getSnapshot().notebook.notes.slice(0, 2).map(note => note.title)).toEqual(["审批后", "保留后来的修改"]);
    controller.setAutosave({ enabled: false, delayMs: 1000 });
  });
  it("includes pending settings once in explicit saves, scoped to their own library", async () => {
    const f = await fixture(), other = await fixture();
    await Promise.all([f.controller.initialize(), other.controller.initialize()]);
    const unregister = f.controller.registerSettingsDraft(() => {
      unregister();
      f.edit("设置末次修改");
    });
    expect(f.controller.hasUnsavedChanges()).toBe(true);
    await other.controller.flush();
    expect(f.cached).not.toContain("设置末次修改");
    await f.controller.flush();
    await f.controller.flush();
    expect(f.writes).toEqual(["设置末次修改"]);
    expect(other.writes).toEqual([]);
    expect(f.controller.hasUnsavedChanges()).toBe(false);
    f.controller.dispose();
    other.controller.dispose();
  });
  it("does not replace the note with a slow read that predates a new settings draft", async () => {
    const f = await fixture();
    await f.controller.initialize();
    const original = f.controller.getSnapshot().notebook;
    const remote = await createResearchLibraryFile({ ...original, notes: original.notes.map(note => ({ ...note, title: "远端标题" })) });
    const gate = f.blockRead();
    const loading = f.controller.synchronize();
    const unregister = f.controller.registerSettingsDraft(() => {
      unregister();
      f.edit("保留手动输入");
    });
    gate.resolve({ directory: "D:/library", file: remote });
    await loading;
    expect(f.controller.getSnapshot().notebook).toBe(original);
    const backup = JSON.parse(await f.controller.exportBackup());
    expect(backup.notebook.notes[0].title).toBe("保留手动输入");
    f.controller.dispose();
  });
  it("loads the authoritative local file before permitting writes", async () => {
    const f = await fixture();
    const file = await createResearchLibraryFile({
      ...createResearchNotebook(),
      view: "foundations",
    });
    f.setFile(file);
    await f.controller.initialize();
    expect(f.controller.getSnapshot().notebook.view).toBe("foundations");
    expect(f.writes).toEqual([]);
    expect(f.controller.getSnapshot().status).toBe("saved");
    f.controller.dispose();
  });
  it("preserves edits made during a slow initial read and reports the conflict", async () => {
    const f = await fixture();
    const gate = f.blockRead();
    const loading = f.controller.initialize();
    f.edit("启动期间的修改");
    gate.resolve({ directory: "D:/library", file: f.file() });
    await loading;
    expect(f.controller.getSnapshot().notebook.notes[0].title).toBe(
      "启动期间的修改",
    );
    expect(f.controller.getSnapshot().status).toBe("conflict");
    expect(f.writes).toEqual([]);
    f.controller.dispose();
  });
  it("serializes slow autosaves and drains the latest edit instead of losing it", async () => {
    const f = await fixture();
    await f.controller.initialize();
    const gate = f.blockSave();
    f.edit("第一笔修改");
    const saving = f.controller.flush();
    f.edit("写入期间的最新修改");
    gate.resolve();
    await saving;
    expect(f.writes).toEqual(["第一笔修改", "写入期间的最新修改"]);
    expect(f.file().notebook.notes[0].title).toBe("写入期间的最新修改");
    expect(f.controller.getSnapshot().status).toBe("saved");
    f.controller.dispose();
  });
  it("never labels a failed write as saved and can retry after service recovery", async () => {
    const f = await fixture();
    await f.controller.initialize();
    f.fail(new Error("目录无法写入"));
    f.edit("仍在浏览器中的修改");
    await expect(f.controller.flush()).rejects.toThrow("目录无法写入");
    expect(f.controller.getSnapshot().status).toBe("error");
    expect(f.cached).toContain("仍在浏览器中的修改");
    f.fail();
    await f.controller.retry();
    expect(f.file().notebook.notes[0].title).toBe("仍在浏览器中的修改");
    expect(f.controller.getSnapshot().status).toBe("saved");
    f.controller.dispose();
  });
  it("keeps current drafts when another page commits a different version", async () => {
    const f = await fixture();
    await f.controller.initialize();
    f.edit("当前页面未保存");
    const next = createResearchNotebook();
    next.notes[0].title = "其他页面的新版本";
    f.setFile(await createResearchLibraryFile(next));
    await f.controller.synchronize();
    expect(f.controller.getSnapshot().status).toBe("conflict");
    expect(f.controller.getSnapshot().notebook.notes[0].title).toBe(
      "当前页面未保存",
    );
    expect(f.writes).toEqual([]);
    f.controller.dispose();
  });
  it("recognizes a committed write after a lost response and safely saves later edits", async () => {
    const f = await fixture();
    await f.controller.initialize();
    f.edit("已写入但回执丢失");
    const committed = await createResearchLibraryFile(
      f.controller.getSnapshot().notebook,
    );
    f.fail(new Error("连接断开"));
    await expect(f.controller.flush()).rejects.toThrow();
    f.setFile(committed);
    f.edit("后续编辑");
    f.fail();
    await f.controller.retry();
    expect(f.controller.getSnapshot().status).toBe("saved");
    expect(f.file().notebook.notes[0].title).toBe("后续编辑");
    f.controller.dispose();
  });
  it("reports saved after all pending changes are reverted", async () => {
    const f = await fixture();
    await f.controller.initialize();
    const original = f.controller.getSnapshot().notebook.notes[0].title;
    f.edit("临时修改");
    f.edit(original);
    await f.controller.flush();
    expect(f.controller.getSnapshot().status).toBe("saved");
    expect(f.writes).toEqual([]);
    f.controller.dispose();
  });
  it("resumes an interrupted cached save only when its original disk revision still matches", async () => {
    const f = await fixture();
    const draft = structuredClone(f.file().notebook);
    draft.notes[0].title = "页面关闭前的待保存修改";
    const controller = new ResearchLibraryController({
      state: draft,
      client: f.controller.client,
      delay: 60_000,
      recovery: {
        directory: "D:/library",
        baseRevision: f.file().revision,
        notebook: draft,
      },
      cache: { write: () => {}, original: () => null },
    });
    await controller.initialize();
    expect(controller.getSnapshot().status).toBe("pending");
    await controller.flush();
    expect(f.file().notebook.notes[0].title).toBe("页面关闭前的待保存修改");
    controller.dispose();
    f.controller.dispose();
  });
  it("preserves a pending recovery through an initial service failure and saves it on retry", async () => {
    const f = await fixture();
    const draft = structuredClone(f.file().notebook);
    draft.notes[0].title = "服务恢复后仍应保留的草稿";
    const transport = f.controller.client;
    let offline = true;
    const controller = new ResearchLibraryController({
      state: draft,
      client: {
        ...transport,
        read: async () => {
          if (offline) throw new Error("暂时离线");
          return transport.read();
        },
      },
      recovery: {
        directory: "D:/library",
        baseRevision: f.file().revision,
        notebook: draft,
      },
      delay: 60_000,
      cache: { write: () => {}, original: () => null },
    });
    await controller.initialize();
    expect(controller.getSnapshot().status).toBe("error");
    offline = false;
    await controller.retry();
    expect(controller.getSnapshot().notebook.notes[0].title).toBe(
      draft.notes[0].title,
    );
    await controller.flush();
    expect(f.file().notebook.notes[0].title).toBe(draft.notes[0].title);
    controller.dispose();
    f.controller.dispose();
  });
  it("keeps the original recovery baseline when another window has saved a newer disk revision", async () => {
    const f = await fixture();
    const base = f.file();
    const draft = structuredClone(base.notebook);
    draft.notes[0].title = "不能覆盖新版本的旧草稿";
    const newer = structuredClone(base.notebook);
    newer.notes[0].title = "另一窗口的新版本";
    f.setFile(await createResearchLibraryFile(newer));
    const controller = new ResearchLibraryController({
      state: draft,
      client: f.controller.client,
      recovery: {
        directory: "D:/library",
        baseRevision: base.revision,
        notebook: draft,
      },
      cache: { write: () => {}, original: () => null },
    });
    await controller.initialize();
    expect(controller.getSnapshot().status).toBe("conflict");
    await expect(controller.retry()).rejects.toThrow(/新版本/);
    expect(controller.getSnapshot().notebook.notes[0].title).toBe(
      draft.notes[0].title,
    );
    expect(f.file().notebook.notes[0].title).toBe(newer.notes[0].title);
    expect(f.writes).toEqual([]);
    controller.dispose();
    f.controller.dispose();
  });
  it("rejects disk-cache storage events while a recovery is waiting for its initial read", async () => {
    const f = await fixture();
    const draft = structuredClone(f.file().notebook);
    draft.notes[0].title = "等待恢复的独立草稿";
    const transport = f.controller.client;
    let offline = true;
    const controller = new ResearchLibraryController({
      state: draft,
      client: {
        ...transport,
        read: async () => {
          if (offline) throw new Error("暂时离线");
          return transport.read();
        },
      },
      recovery: {
        directory: "D:/library",
        baseRevision: f.file().revision,
        notebook: draft,
      },
      cache: { write: () => {}, original: () => null },
    });
    await controller.initialize();
    controller.acceptBrowserState(f.file().notebook);
    offline = false;
    await controller.retry();
    expect(controller.getSnapshot().notebook.notes[0].title).toBe(
      draft.notes[0].title,
    );
    expect(f.file().notebook.notes[0].title).toBe(draft.notes[0].title);
    controller.dispose();
    f.controller.dispose();
  });
  it("ignores a slow synchronization response after newer editing has already saved", async () => {
    const f = await fixture();
    await f.controller.initialize();
    const old = f.file();
    const gate = f.blockRead();
    const reading = f.controller.synchronize();
    f.edit("读取期间已成功保存的新内容");
    await f.controller.flush();
    gate.resolve({ directory: "D:/library", file: old });
    await reading;
    expect(f.controller.getSnapshot().notebook.notes[0].title).toBe(
      "读取期间已成功保存的新内容",
    );
    expect(f.controller.getSnapshot().status).toBe("saved");
    f.controller.dispose();
  });
  it("ignores an initial response that belongs to a directory selected before a completed connection", async () => {
    const f = await fixture();
    const old = f.file();
    const gate = f.blockRead();
    const loading = f.controller.initialize();
    await f.controller.connect("D:/new-library", "create");
    gate.resolve({ directory: "D:/library", file: old });
    await loading;
    expect(f.controller.getSnapshot().directory).toBe("D:/new-library");
    f.controller.dispose();
  });
  it("retains a browser update arriving while an unconfigured local service is still being read", async () => {
    const f = await fixture();
    const gate = f.blockRead();
    const loading = f.controller.initialize();
    const otherPage = createResearchNotebook();
    otherPage.notes[0].title = "另一页面刚保存的浏览器内容";
    f.controller.acceptBrowserState(otherPage);
    gate.resolve({ directory: null, file: null });
    await loading;
    expect(f.controller.getSnapshot().notebook.notes[0].title).toBe(
      "另一页面刚保存的浏览器内容",
    );
    f.controller.dispose();
  });
});
