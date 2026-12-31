import {
  deferredDependencies,
  isDeferredNote,
} from "../domain/researchNoteCatalog.ts";
import type {
  ResearchNote,
  ResearchNotebookState,
} from "../domain/researchNotebook.ts";
import {
  normalizeNotebookAutosave,
  type NotebookAutosave,
} from "./notebookAutosave.ts";
import {
  libraryDelta,
  entityId,
  applyLibraryDelta,
  type LibraryDelta,
  type LibraryDeltaWrite,
  type LibraryWriteReceipt,
  type LibraryFormat,
  type LibraryQuery,
} from "./researchLibraryDelta.ts";
import {
  assertResearchLibraryNotebook,
  createResearchLibraryFile,
} from "./researchLibraryFile.ts";
import {
  ResearchLibraryHttpError,
  type ResearchLibraryTransport,
  type LibraryLocation,
  type WorkspaceLocation,
} from "./researchLibraryClient.ts";

export type LibrarySaveStatus =
  "loading" | "browser" | "saved" | "pending" | "saving" | "error" | "conflict";
type SaveMode = "manual" | "automatic";
export interface ResearchLibrarySnapshot {
  notebook: ResearchNotebookState;
  storage?: LibraryFormat;
  revision?: string;
  bytes?: number;
  elapsedMs?: number;
  loadError?: string;
  autosave: NotebookAutosave;
  directory: string | null;
  status: LibrarySaveStatus;
  savedAt: string | null;
  error: string;
  cacheError: string;
  busy: boolean;
}
interface Options {
  state: ResearchNotebookState;
  client: ResearchLibraryTransport;
  cache: {
    write(state: ResearchNotebookState): void;
    read?(): ResearchNotebookState;
    original(): unknown;
    preserve?(state: ResearchNotebookState): void;
    pending?(recovery: LibraryPendingRecovery | null): void;
  };
  recovery?: LibraryPendingRecovery;
  delay?: number;
  autosave?: NotebookAutosave;
  persistAutosave?(autosave: NotebookAutosave): void;
  notify?(location: WorkspaceLocation): void;
  prepareMedia?(
    directory: string,
    notebook: ResearchNotebookState,
    sourceDirectory: string | null,
  ): Promise<string | undefined>;
}
export interface LibraryPendingRecovery {
  directory: string;
  baseRevision: string;
  notebook: ResearchNotebookState;
  delta?: LibraryDelta;
}
const differs = (state: ResearchNotebookState, other?: ResearchNotebookState) =>
  !other || !!libraryDelta(other, state);
function touchedNoteIds(delta: LibraryDelta) {
  const change = delta.changes.find(item => item.kind === "notes");
  return [
    ...(change?.put.map(item => entityId("notes", item)) ?? []),
    ...(change?.remove ?? []),
    ...(delta.noteHeaders?.map(note => note.id) ?? []),
  ];
}
const reason = (error: unknown) =>
  error instanceof Error ? error.message : "本地资料库操作失败。";
const autosaveCacheError = "自动保存设置仅在当前窗口生效，未能写入浏览器缓存。";

/** Coordinates editing and durable writes independently of React rendering. */
export class ResearchLibraryController {
  readonly client: ResearchLibraryTransport;
  private readonly options: Options;
  private value: ResearchLibrarySnapshot;
  private readonly listeners = new Set<() => void>();
  private revision: string | null = null;
  private saved?: ResearchNotebookState;
  private attempted?: ResearchNotebookState;
  private recovering = false;
  private hydration: Promise<void> = Promise.resolve();
  private dirty = false;
  private initialized = false;
  private initialReadFailed = false;
  private initialization: Promise<void> | null = null;
  private blocked = false;
  private generation = 0;
  private connectionGeneration = 0;
  private incomingBrowserState: ResearchNotebookState | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private inFlight: Promise<void> | null = null;
  private settingsDrafts = new Set<() => void>();
  constructor(options: Options) {
    this.options = options;
    this.dirty = Boolean(options.recovery);
    this.client = options.client;
    const autosave = normalizeNotebookAutosave(options.autosave);
    if (options.delay !== undefined) autosave.delayMs = options.delay;
    this.value = {
      notebook: options.state,
      autosave,
      directory: null,
      status: "loading",
      savedAt: null,
      error: "",
      cacheError: "",
      busy: false,
    };
  }
  getSnapshot = () => this.value;
  setAutosave(next: NotebookAutosave, source: "local" | "storage" = "local") {
    const autosave = normalizeNotebookAutosave(next);
    const current = this.value.autosave;
    if (
      autosave.enabled === current.enabled &&
      autosave.delayMs === current.delayMs
    )
      return;
    this.patch({ autosave });
    this.schedule();
    try {
      if (source === "local") this.options.persistAutosave?.(autosave);
      if (this.value.cacheError === autosaveCacheError)
        this.patch({ cacheError: "" });
    } catch {
      if (!this.value.cacheError)
        this.patch({ cacheError: autosaveCacheError });
    }
  }
  registerSettingsDraft(commit: () => void) {
    this.settingsDrafts.add(commit);
    return () => this.settingsDrafts.delete(commit);
  }
  commitSettingsDrafts() {
    for (const commit of [...this.settingsDrafts]) commit();
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private patch(patch: Partial<ResearchLibrarySnapshot>) {
    this.value = { ...this.value, ...patch };
    this.listeners.forEach((listener) => listener());
  }
  private cache(state: ResearchNotebookState) {
    if (this.value.storage === "sqlite" || this.recovering) return;
    try {
      this.options.cache.write(state);
      if (this.value.cacheError) this.patch({ cacheError: "" });
    } catch {
      this.patch({
        cacheError: "浏览器缓存写入失败，请保持页面打开并导出完整备份。",
      });
    }
  }
  private cancelTimer() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
  private rememberPending(changes?: LibraryDelta) {
    if (this.recovering) return;
    try {
      const delta =
        this.value.storage === "sqlite" && this.saved
          ? (changes ?? libraryDelta(this.saved, this.value.notebook))
          : undefined;
      if (this.value.storage === "sqlite" && this.dirty && !delta) {
        if (!this.saved) return;
        this.options.cache.pending?.(null);
        return;
      }
      this.options.cache.pending?.(
        this.dirty && this.value.directory && this.revision
          ? {
              directory: this.value.directory,
              baseRevision: this.revision,
              notebook: this.value.notebook,
              ...(delta ? { delta } : {}),
            }
          : null,
      );
    } catch {
      this.patch({
        cacheError:
          "待保存修改未能写入浏览器缓存，请保持页面打开并导出完整备份。",
      });
    }
  }
  private schedule() {
    this.cancelTimer();
    if (
      !this.value.autosave.enabled ||
      !this.initialized ||
      !this.value.directory ||
      !this.dirty ||
      this.blocked ||
      this.value.busy
    )
      return;
    this.timer = setTimeout(() => {
      // An older autosave must not interrupt an ongoing color drag or typing burst.
      void this.saveChanges("automatic").catch(() => {});
    }, this.value.autosave.delayMs);
  }
  setState = (
    update:
      | ResearchNotebookState
      | ((previous: ResearchNotebookState) => ResearchNotebookState),
  ) => {
    const previous = this.value.notebook;
    let next = typeof update === "function" ? update(previous) : update;
    if (next === previous) return;
    // Copying an unloaded directory entry can strip its WeakMap marker. Restore
    // the original placeholder on metadata-only edits, never save it as [].
    if (this.value.storage === "sqlite" && previous.notes !== next.notes) {
      const pending = new Map(
        previous.notes.filter(isDeferredNote).map((note) => [note.id, note]),
      );
      if (pending.size) {
        const notes = next.notes.map((note) => {
          const source = pending.get(note.id);
          if (!source || note.blocks === source.blocks) return note;
          if (note.blocks.length) throw new Error("笔记正文尚未读取。");
          return { ...note, blocks: source.blocks };
        });
        next = { ...next, notes };
      }
    }
    const changed = libraryDelta(previous, next);
    this.patch({ notebook: next });
    this.cache(next);
    if (!changed) return;
    this.generation++;
    const cumulative =
      previous === this.saved ? changed : libraryDelta(this.saved, next);
    this.dirty = !!this.attempted || !!cumulative;
    if (
      this.initialized &&
      this.value.directory &&
      !this.blocked &&
      !this.value.busy
    )
      this.patch({
        status: this.inFlight ? "saving" : this.dirty ? "pending" : "saved",
      });
    this.rememberPending(cumulative);
    this.schedule();
  };
  /** Browser storage synchronizes unbound notebooks; bound libraries sync from disk. */
  acceptBrowserState(state: ResearchNotebookState) {
    // An unresolved local recovery is not an unbound browser notebook.
    if (this.options.recovery && this.dirty) return;
    if (!this.initialized) {
      this.incomingBrowserState = state;
      return;
    }
    if (this.value.directory) return;
    this.patch({ notebook: state });
  }
  initialize(): Promise<void> {
    return (this.initialization ??= this.loadInitial());
  }
  private async loadInitial() {
    const generation = this.generation;
    const connection = this.connectionGeneration;
    try {
      const recovery = this.options.recovery;
      this.recovering = Boolean(recovery?.delta);
      const location =
        recovery && !recovery.delta
          ? await this.client.read()
          : await this.readWorkspace();
      if (connection !== this.connectionGeneration) return;
      if (recovery?.delta && this.recovering) {
        if (
          location.directory !== recovery.directory ||
          !location.file ||
          !this.client.readRevision
        )
          throw new Error("无法读取待恢复草稿的原资料库，已保留草稿。");
        // When recovering across revisions compare complete snapshots. The usual
        // refresh path only reads the directory and active note.
        if (
          location.file.revision !== recovery.baseRevision &&
          location.file.notebook.notes.some(isDeferredNote)
        ) {
          const current = await this.client.readRevision({
            directory: recovery.directory,
            baseRevision: location.file.revision,
          });
          if (
            !current.file ||
            current.file.revision !== location.file.revision ||
            current.directory !== recovery.directory
          )
            throw new Error("无法确认待恢复草稿的原版本，已保留草稿。");
          location.file = current.file;
        }
        const base =
          location.file.revision === recovery.baseRevision
            ? location
            : await this.client.readRevision({
                directory: recovery.directory,
                baseRevision: recovery.baseRevision,
              });
        if (
          !base.file ||
          base.file.revision !== recovery.baseRevision ||
          base.directory !== recovery.directory ||
          generation !== this.generation
        )
          throw new Error("无法确认待恢复草稿的原版本，已保留草稿。");
        if (connection !== this.connectionGeneration) return;
        this.patch({
          notebook: applyLibraryDelta(base.file.notebook, recovery.delta),
        });
        this.saved = base.file.notebook;
        this.recovering = false;
      }
      this.initialized = true;
      this.initialReadFailed = Boolean(location.error);
      if (location.error) {
        this.blocked = true;
        this.patch({
          directory: location.directory,
          status: "error",
          error: location.error,
        });
      } else if (location.file) {
        this.revision = location.file.revision;
        const disk = location.file.notebook;
        this.patch({
          storage: location.storage,
          bytes: location.bytes,
          revision: location.file.revision,
        });
        if (
          !recovery?.delta ||
          location.file.revision === recovery.baseRevision
        )
          this.saved = disk;
        if (
          recovery &&
          differs(this.value.notebook, disk) &&
          location.directory === recovery.directory &&
          location.file.revision === recovery.baseRevision &&
          this.generation === generation
        ) {
          this.dirty = true;
          this.blocked = false;
          this.patch({
            directory: location.directory,
            savedAt: location.file.savedAt,
            status: "pending",
            error: "",
          });
          this.schedule();
        } else if (
          (this.generation !== generation || recovery || this.dirty) &&
          differs(this.value.notebook, disk)
        ) {
          this.dirty = true;
          this.blocked = true;
          // Keep the draft's actual baseline; the new disk revision is not permission to overwrite it.
          this.revision = recovery?.baseRevision ?? null;
          if (!recovery?.delta) this.saved = undefined;
          this.patch({
            directory: recovery?.directory ?? location.directory,
            savedAt: location.file.savedAt,
            status: "conflict",
            error:
              "读取本地资料库期间发生了编辑，当前修改已保留。请先导出当前修改，再读取本地版本。",
          });
        } else this.adopt(location);
      } else if (this.options.recovery) {
        this.blocked = true;
        this.patch({
          directory: this.options.recovery.directory,
          status: "conflict",
          error:
            "原资料库连接已更改，待保存修改已保留。请先导出当前修改，再重新检查保存位置。",
        });
      } else {
        const latest = this.options.cache.read?.() ?? this.incomingBrowserState;
        if (latest && this.generation === generation)
          this.patch({ notebook: latest });
        this.incomingBrowserState = undefined;
        this.blocked = false;
        this.patch({ status: "browser", directory: null, error: "" });
        this.cache(this.value.notebook);
      }
    } catch (error) {
      if (connection !== this.connectionGeneration) return;
      this.initialized = true;
      this.initialReadFailed = true;
      this.blocked = true;
      this.patch({
        status: "error",
        error: this.recovering
          ? "无法确认待恢复草稿的原版本，已保留草稿。"
          : reason(error),
      });
    }
  }
  private async readWorkspace(revision?: string): Promise<WorkspaceLocation> {
    if (!this.client.workspace) return this.client.read();
    const location = await this.client.workspace(revision);
    if (location.file && location.directory && location.storage === "sqlite") {
      const { notebook, revision: baseRevision } = location.file;
      const primary =
        notebook.notes.find((note) => note.id === notebook.activeNoteId) ??
        notebook.notes[0];
      const ids =
        notebook.view === "maps" ||
        notebook.view === "dictionary" ||
        notebook.theoryMaps?.noteViewOpen
          ? undefined
          : primary
            ? [primary.id]
            : [];
      const loaded = await this.fetchNotes(
        notebook,
        { directory: location.directory, baseRevision },
        ids,
      );
      location.file.notebook = this.materialize(notebook, loaded);
    }
    return location;
  }
  private async fetchNotes(
    state: ResearchNotebookState,
    query: LibraryQuery,
    ids?: readonly string[],
  ) {
    const result = new Map<string, ResearchNote>();
    // Page headers belong to the saved revision even if a local, unsaved
    // operation has already moved its notes and removed their old folder.
    const folders = this.revision === query.baseRevision && this.saved ? this.saved.folders : state.folders;
    const notes = new Map(state.notes.map((note) => [note.id, note]));
    const required = new Set(ids ?? notes.keys());
    // Load consumers as well as sources before allowing a referenced output
    // to be removed. Only follow formula edges backwards, not ordinary links.
    const consumers = new Map<string, string[]>();
    if (ids)
      for (const note of notes.values()) {
        for (const source of deferredDependencies(note)?.formulas ?? []) {
          const list = consumers.get(source) ?? [];
          list.push(note.id);
          consumers.set(source, list);
        }
      }
    for (const id of required) {
      const note = notes.get(id);
      const refs = note && deferredDependencies(note);
      for (const consumer of consumers.get(id) ?? []) required.add(consumer);
      if (refs)
        for (const target of [...refs.formulas, ...refs.embeds, ...refs.links])
          required.add(target);
    }
    const remaining = [...required].filter((id) => {
      const note = notes.get(id);
      return note && isDeferredNote(note);
    });
    for (let start = 0; start < remaining.length; start += 128) {
      const batch = remaining.slice(start, start + 128);
      const response = await this.client.notes!({ ...query, ids: batch });
      if (
        response.revision !== query.baseRevision ||
        response.notes.length !== batch.length ||
        response.notes.some((note, i) => note.id !== batch[i])
      )
        throw new Error("笔记正文与目录版本不一致。");
      assertResearchLibraryNotebook({
        version: 8,
        open: true,
        view: "notes",
        activeNoteId: "",
        activeSymbolId: "",
        symbols: [],
        folders,
        notes: response.notes,
      });
      for (const note of response.notes) result.set(note.id, note);
    }
    return result;
  }
  private materialize(
    state: ResearchNotebookState,
    loaded: Map<string, ResearchNote>,
  ) {
    if (!loaded.size) return state;
    const notes = state.notes.map((note) => {
      const full = loaded.get(note.id);
      return full && isDeferredNote(note)
        ? { ...note, blocks: full.blocks }
        : note;
    });
    return { ...state, notes };
  }
  query(): LibraryQuery | undefined {
    return this.value.storage === "sqlite" &&
      this.value.directory &&
      this.revision
      ? { directory: this.value.directory, baseRevision: this.revision }
      : undefined;
  }
  /** Merge just the requested bodies into both snapshots, without marking them as edits. */
  loadNotes(ids?: readonly string[]): Promise<void> {
    const connection = this.connectionGeneration;
    const load = async (): Promise<void> => {
      if (connection !== this.connectionGeneration) return;
      if (this.inFlight) await this.inFlight.catch(() => {});
      if (connection !== this.connectionGeneration) return;
      const query = this.query();
      const selected = ids && new Set(ids);
      if (
        !query ||
        !this.value.notebook.notes.some(
          (note) =>
            isDeferredNote(note) && (!selected || selected.has(note.id)),
        )
      )
        return;
      let loaded;
      try {
        loaded = await this.fetchNotes(this.value.notebook, query, ids);
      } catch (error) {
        if (connection !== this.connectionGeneration) return;
        if (this.inFlight) await this.inFlight.catch(() => {});
        if (query.baseRevision !== this.revision) return load();
        this.patch({ loadError: reason(error) });
        throw error;
      }
      if (connection !== this.connectionGeneration) return;
      if (this.inFlight) await this.inFlight.catch(() => {});
      if (query.baseRevision !== this.revision) return load();
      if (this.saved) this.saved = this.materialize(this.saved, loaded);
      if (this.attempted)
        this.attempted = this.materialize(this.attempted, loaded);
      this.patch({
        notebook: this.materialize(this.value.notebook, loaded),
        loadError: undefined,
      });
    };
    const pending: Promise<void> = this.hydration.then(load);
    this.hydration = pending.catch(() => {});
    return pending;
  }
  async completeNotebook() {
    if (this.recovering)
      throw new Error("无法确认待恢复草稿的原版本，已保留草稿。");
    const state = this.value.notebook;
    if (!state.notes.some(isDeferredNote)) return state;
    const query = this.query();
    if (!query || !this.client.readRevision || !this.saved)
      throw new Error("笔记正文尚未读取。");
    const delta = libraryDelta(this.saved, state);
    const location = await this.client.readRevision(query);
    if (
      !location.file ||
      location.file.revision !== query.baseRevision ||
      location.directory !== query.directory
    )
      throw new Error("笔记正文与目录版本不一致。");
    return delta
      ? applyLibraryDelta(location.file.notebook, delta)
      : location.file.notebook;
  }
  changedNotes(notes: readonly ResearchNote[] = this.value.notebook.notes) {
    const initial = new Map(this.saved?.notes.map((note) => [note.id, note]));
    return notes.filter((note) => initial.get(note.id) !== note);
  }
  private adopt(location: WorkspaceLocation) {
    if (!location.file)
      throw new Error(location.error ?? "本地资料库未能读取。");
    const notebook = {
      ...location.file.notebook,
      open: this.value.notebook.open,
    };
    if (this.dirty && this.value.storage !== "sqlite")
      this.options.cache.preserve?.(this.value.notebook);
    this.revision = location.file.revision;
    this.saved = notebook;
    this.attempted = undefined;
    this.dirty = false;
    this.blocked = false;
    this.initialReadFailed = false;
    this.patch({
      notebook,
      storage: location.storage,
      bytes: location.bytes,
      revision: this.revision,
      loadError: undefined,
      elapsedMs: undefined,
      directory: location.directory,
      status: "saved",
      savedAt: location.file.savedAt,
      error: "",
    });
    this.cache(notebook);
    this.rememberPending();
  }
  /** External approval commits both stores under the same library lock. Publish only the confirmed version. */
  async commitReviewedChanges<T extends { saved?: LibraryWriteReceipt & { exportGrant?: string } }>(
    expected: ResearchNotebookState, next: ResearchNotebookState, write: (change: LibraryDeltaWrite) => Promise<T>,
  ): Promise<T> {
    const { directory } = this.value;
    const baseRevision = this.revision;
    if (!directory || !baseRevision || this.inFlight || this.blocked || this.dirty || this.value.busy ||
        expected !== this.value.notebook || !this.initialized || this.settingsDrafts.size)
      throw new Error("笔记在保存建议时已变化，请重新核对后再试。");
    const delta = libraryDelta(expected, next);
    if (!delta) throw new Error("此操作没有产生内容变化。");
    this.cancelTimer();
    this.patch({ busy: true, status: "saving" });
    const pending = Promise.resolve().then(() => write({ directory, baseRevision, delta }));
    const saving = pending.then(() => {});
    this.inFlight = saving;
    try {
      await saving;
      const result = await pending;
      const receipt = result.saved;
      if (!receipt || receipt.directory !== directory || !receipt.revision || !receipt.savedAt)
        throw new Error("保存后未能回读资料库。");
      this.client.rememberGrant?.(receipt.revision, receipt.exportGrant);
      this.generation++;
      this.revision = receipt.revision;
      this.saved = next;
      const local = this.value.notebook;
      const concurrent = local !== expected && libraryDelta(expected, local);
      // Keep navigation and unrelated edits that arrived while a large review was being written.
      const touched = new Set(touchedNoteIds(delta));
      const colliding = concurrent && touchedNoteIds(concurrent).some(id => touched.has(id));
      let notebook = next;
      if (concurrent) {
        if (colliding) {
          notebook = local;
          this.blocked = true;
        } else {
          try { notebook = applyLibraryDelta(next, concurrent); }
          catch { notebook = local; this.blocked = true; }
        }
      }
      this.dirty = differs(notebook, next);
      this.patch({ notebook, revision: receipt.revision, savedAt: receipt.savedAt, bytes: receipt.bytes, elapsedMs: receipt.elapsedMs,
        status: this.blocked ? "conflict" : this.dirty ? "pending" : "saved",
        error: this.blocked ? "其他页面已保存新版本，当前页面的修改已保留。请先导出当前修改，再读取本地版本。" : "" });
      this.cache(notebook);
      this.rememberPending();
      this.options.notify?.({ directory, storage: this.value.storage, file: { revision: receipt.revision, savedAt: receipt.savedAt, notebook: next } });
      return result;
    } finally {
      if (this.inFlight === saving) this.inFlight = null;
      this.patch({ busy: false, ...(this.value.status === "saving" ? { status: this.dirty ? "pending" as const : "saved" as const } : {}) });
      this.schedule();
    }
  }
  async flush(mode: SaveMode = "manual"): Promise<void> {
    this.commitSettingsDrafts();
    return this.saveChanges(mode);
  }
  private async saveChanges(mode: SaveMode): Promise<void> {
    if (mode === "automatic" && !this.value.autosave.enabled) return;
    this.cancelTimer();
    if (this.inFlight) {
      // The active writer will drain an expired timer once its revision is known.
      if (mode === "automatic") return;
      await this.inFlight;
      return await this.saveChanges(mode);
    }
    if (
      !this.initialized ||
      !this.value.directory ||
      !this.dirty ||
      this.value.busy
    )
      return;
    if (this.blocked || !this.revision)
      throw new Error(
        this.value.error || "自动保存已暂停，请先读取本地资料库。",
      );
    const notebook = this.value.notebook;
    const directory = this.value.directory;
    const baseRevision = this.revision;
    const delta =
      this.value.storage === "sqlite" && this.saved
        ? libraryDelta(this.saved, notebook)
        : undefined;
    if (
      this.value.storage === "sqlite" &&
      (!this.saved || !this.client.saveDelta)
    )
      throw new Error("缺少 SQLite 资料库保存基线。");
    if (this.value.storage === "sqlite" && !delta) {
      this.dirty = false;
      this.patch({ status: "saved" });
      this.rememberPending();
      return;
    }
    this.attempted = notebook;
    this.patch({ status: "saving", error: "" });
    const saving = (async () => {
      try {
        const started = performance.now();
        const location: WorkspaceLocation & { elapsedMs?: number } = delta
          ? await this.client.saveDelta!({
              directory,
              baseRevision,
              delta,
            }).then((receipt) => {
              if (
                receipt.directory !== directory ||
                !receipt.revision ||
                !receipt.savedAt
              )
                throw new Error("保存后未能回读资料库。");
              return {
                directory,
                storage: "sqlite" as const,
                bytes: receipt.bytes,
                elapsedMs: receipt.elapsedMs,
                file: { ...receipt, notebook },
              };
            })
          : await this.client.save({ directory, baseRevision, notebook });
        if (!location.file) throw new Error("保存后未能回读资料库。");
        this.revision = location.file.revision;
        this.saved = notebook;
        this.attempted = undefined;
        this.dirty = differs(this.value.notebook, notebook);
        this.patch({
          storage: location.storage ?? this.value.storage,
          bytes: location.bytes,
          revision: this.revision,
          elapsedMs:
            location.elapsedMs ?? Math.round(performance.now() - started),
          savedAt: location.file.savedAt,
          status: this.dirty ? "pending" : "saved",
          error: "",
        });
        this.options.notify?.(location);
        this.rememberPending();
      } catch (error) {
        this.blocked = true;
        this.patch({
          status:
            error instanceof ResearchLibraryHttpError && error.status === 409
              ? "conflict"
              : "error",
          error: reason(error),
        });
        throw error;
      }
    })();
    this.inFlight = saving;
    try {
      await saving;
    } finally {
      if (this.inFlight === saving) this.inFlight = null;
    }
    // Respect a new delay or an opt-out while the submitted snapshot was writing.
    if (
      this.dirty &&
      !this.blocked &&
      this.value.autosave.enabled &&
      (mode === "manual" || this.timer === undefined)
    )
      await this.saveChanges(mode);
  }
  async synchronize() {
    this.commitSettingsDrafts();
    if (!this.initialized || this.inFlight || this.value.busy) return;
    const generation = this.generation;
    const revision = this.revision;
    const connection = this.connectionGeneration;
    const current = () =>
      generation === this.generation &&
      revision === this.revision &&
      connection === this.connectionGeneration &&
      !this.settingsDrafts.size &&
      !this.inFlight &&
      !this.value.busy;
    try {
      const location = await this.readWorkspace(
        this.value.storage === "sqlite" ? (revision ?? undefined) : undefined,
      );
      if (
        !current() ||
        (location.unchanged && location.directory === this.value.directory)
      )
        return;
      if (location.error) {
        if (this.value.storage !== "sqlite") this.revision = null;
        this.blocked = true;
        this.patch({
          directory: location.directory,
          status: "error",
          error: location.error,
        });
        return;
      }
      if (!location.file) {
        if (!this.value.directory) return;
        this.blocked = true;
        this.patch({
          status: "conflict",
          error: "本地保存设置已更改，当前修改已保留，请重新设置保存路径。",
        });
        return;
      }
      if (
        location.file.revision === this.revision &&
        location.directory === this.value.directory &&
        location.storage === this.value.storage
      )
        return;
      if (this.dirty) {
        this.blocked = true;
        this.cancelTimer();
        this.patch({
          status: "conflict",
          error:
            "其他页面已保存新版本，当前页面的修改已保留。请先导出当前修改，再读取本地版本。",
        });
      } else this.adopt(location);
    } catch (error) {
      if (current()) {
        this.blocked = true;
        this.patch({ status: "error", error: reason(error) });
      }
    }
  }
  async retry(mode: SaveMode = "manual") {
    this.commitSettingsDrafts();
    this.cancelTimer();
    if (this.inFlight) await this.inFlight.catch(() => {});
    if (this.initialReadFailed) {
      if (this.value.busy) throw new Error("资料库操作尚未完成，请稍后重试。");
      await this.loadInitial();
      if (this.value.status === "error" || this.value.status === "conflict")
        throw new Error(this.value.error);
      if (this.dirty && !this.blocked) await this.flush(mode);
      return;
    }
    const generation = this.generation;
    const revision = this.revision;
    const connection = this.connectionGeneration;
    const lazy =
      !this.dirty && !this.blocked && this.value.storage === "sqlite";
    const location: WorkspaceLocation = lazy
      ? await this.readWorkspace(revision ?? undefined)
      : await this.client.read();
    if (
      generation !== this.generation ||
      revision !== this.revision ||
      connection !== this.connectionGeneration ||
      this.inFlight ||
      this.value.busy
    )
      throw new Error(
        "读取期间内容或保存位置已更新，旧结果已忽略；如仍需重试，请再次点击。",
      );
    if (
      lazy &&
      location.unchanged &&
      location.directory === this.value.directory
    )
      return;
    if (location.error) {
      if (this.value.storage !== "sqlite") this.revision = null;
      this.blocked = true;
      this.patch({
        status: "error",
        directory: location.directory,
        error: location.error,
      });
      throw new Error(location.error);
    }
    if (!location.file) {
      if (this.value.directory)
        throw new Error("本地保存设置已更改，请重新检查保存路径。");
      this.blocked = false;
      this.patch({ status: "browser", error: "" });
      return;
    }
    const remote = location.file.notebook;
    // Only compare with bodies from the original baseline. A concurrent edit to
    // an unopened note must never be mistaken for our lost save receipt.
    const baseline =
      this.dirty &&
      location.directory === this.value.directory &&
      location.file.revision !== revision &&
      revision &&
      this.saved?.notes.some(isDeferredNote) &&
      this.client.readRevision &&
      location.directory
        ? await this.client.readRevision({
            directory: location.directory,
            baseRevision: revision,
          })
        : undefined;
    if (
      generation !== this.generation ||
      connection !== this.connectionGeneration ||
      revision !== this.revision ||
      this.inFlight ||
      this.value.busy
    )
      throw new Error(
        "读取期间内容或保存位置已更新，旧结果已忽略；如仍需重试，请再次点击。",
      );
    const equivalent = (state?: ResearchNotebookState) => {
      if (!state) return false;
      if (!state.notes.some(isDeferredNote)) return !differs(remote, state);
      if (
        !baseline?.file ||
        baseline.file.revision !== revision ||
        baseline.directory !== location.directory
      )
        return false;
      const originals = new Map(
        baseline.file.notebook.notes.map((note) => [note.id, note]),
      );
      return !differs(remote, this.materialize(state, originals));
    };
    if (
      this.dirty &&
      (location.directory !== this.value.directory ||
        (location.file.revision !== this.revision &&
          !equivalent(this.attempted) &&
          !equivalent(this.saved)))
    ) {
      this.blocked = true;
      this.patch({
        status: "conflict",
        error:
          "本地资料库已有不同的新版本。当前修改已保留，请先导出，再读取本地版本。",
      });
      throw new Error(this.value.error);
    }
    if (!this.dirty) this.adopt(location);
    else {
      this.revision = location.file.revision;
      this.saved = remote;
      this.attempted = undefined;
      this.blocked = false;
      const notebook = this.materialize(
        this.value.notebook,
        new Map(remote.notes.map((note) => [note.id, note])),
      );
      this.dirty = differs(notebook, remote);
      this.patch({
        notebook,
        storage: location.storage,
        bytes: location.bytes,
        revision: this.revision,
      });
      this.patch({
        status: this.dirty ? "pending" : "saved",
        directory: location.directory,
        savedAt: location.file.savedAt,
        error: "",
      });
      this.rememberPending();
      await this.flush(mode);
    }
  }
  private async replace(operation: () => Promise<LibraryLocation>) {
    if (this.value.busy) throw new Error("资料库操作尚未完成，请稍后重试。");
    this.cancelTimer();
    this.connectionGeneration++;
    this.patch({ busy: true });
    try {
      if (this.inFlight) await this.inFlight.catch(() => {});
      const generation = this.generation;
      const location = await operation();
      if (generation !== this.generation) {
        // Preserve the previous binding and baseline so an export can still
        // reconstruct the unsaved changes if a replacement raced with editing.
        this.blocked = true;
        this.patch({
          directory: this.value.directory ?? location.directory,
          status: "conflict",
          savedAt: this.value.savedAt ?? location.file?.savedAt ?? null,
          error:
            "资料库操作期间发生了编辑，当前修改已保留。请导出当前修改后读取本地版本。",
        });
      } else this.adopt(location);
      this.initialized = true;
      this.options.notify?.(location);
    } catch (error) {
      if (!this.initialized) {
        this.initialized = true;
        this.blocked = true;
        this.patch({ status: "error" });
      }
      this.patch({ error: reason(error) });
      throw error;
    } finally {
      this.patch({ busy: false });
      this.schedule();
    }
  }
  async upgrade() {
    this.commitSettingsDrafts();
    await this.flush();
    if (
      this.dirty ||
      this.blocked ||
      this.value.storage !== "json" ||
      !this.value.directory ||
      !this.revision ||
      !this.client.upgrade
    )
      throw new Error("请先保存当前 JSON 资料库。");
    const query = {
      directory: this.value.directory,
      baseRevision: this.revision,
    };
    return this.replace(() => this.client.upgrade!(query));
  }
  connect(directory: string, mode: "create" | "open") {
    this.commitSettingsDrafts();
    return this.replace(async () => {
      const notebook = await this.completeNotebook();
      const mediaStagingId = await this.options.prepareMedia?.(
        directory,
        notebook,
        this.value.directory,
      );
      return this.client.connect({
        directory,
        mode,
        notebook,
        ...(mediaStagingId ? { mediaStagingId } : {}),
        browserBackup: this.options.cache.original(),
      });
    });
  }
  reloadLocal() {
    if (!this.value.directory) return this.retry();
    return this.connect(this.value.directory, "open");
  }
  async restore(filename: string) {
    if (!this.value.directory) throw new Error("请先设置本地保存路径。");
    this.commitSettingsDrafts();
    if (this.dirty && !this.blocked) await this.flush();
    return await this.replace(async () => {
      const location =
        this.value.storage === "sqlite" ? undefined : await this.client.read();
      const baseRevision =
        location?.directory === this.value.directory &&
        location?.error &&
        !location.file
          ? null
          : this.revision;
      return await this.client.restore({
        directory: this.value.directory!,
        baseRevision,
        filename,
        ...(this.dirty || this.value.storage !== "sqlite"
          ? {
              draft: {
                notebook: await this.completeNotebook(),
                browserBackup: this.options.cache.original(),
              },
            }
          : {}),
      });
    });
  }
  async importBackup(content: string) {
    if (!this.value.directory)
      throw new Error("请先设置本地保存路径，再恢复完整备份。");
    this.commitSettingsDrafts();
    if (this.dirty && !this.blocked) await this.flush();
    return await this.replace(async () => {
      const location =
        this.value.storage === "sqlite" ? undefined : await this.client.read();
      const baseRevision =
        location?.directory === this.value.directory &&
        location?.error &&
        !location.file
          ? null
          : this.revision;
      return await this.client.importBackup({
        directory: this.value.directory!,
        baseRevision,
        content,
        ...(this.dirty || this.value.storage !== "sqlite"
          ? {
              draft: {
                notebook: await this.completeNotebook(),
                browserBackup: this.options.cache.original(),
              },
            }
          : {}),
      });
    });
  }
  async exportBackup() {
    this.commitSettingsDrafts();
    return (
      JSON.stringify(
        await createResearchLibraryFile(await this.completeNotebook()),
        null,
        2,
      ) + "\n"
    );
  }
  hasUnsavedChanges() {
    if (this.settingsDrafts.size) return true;
    return (
      this.dirty &&
      Boolean(
        this.value.directory ||
        this.value.status === "error" ||
        this.value.cacheError,
      )
    );
  }
  dispose() {
    this.commitSettingsDrafts();
    this.cancelTimer();
    this.listeners.clear();
  }
}
