import type {
  LibraryFormat,
  LibraryStamp,
  LibraryQuery,
  LibraryDeltaWrite,
  LibraryWriteReceipt,
  NotePage,
} from "./researchLibraryDelta.ts";
import {
  deferredNote,
  type NoteCatalogEntry,
} from "../domain/researchNoteCatalog.ts";
import type { ResearchNoteBacklink } from "../domain/researchNoteLinks.ts";
import type { ResearchNotebookState } from "../domain/researchNotebook.ts";
import type {
  LibraryCatalog,
  LibraryProfile,
} from "./researchLibraryCatalog.ts";
import {
  parseResearchLibraryFile,
  type ResearchLibraryFile,
  type ResearchLibrarySummary,
} from "./researchLibraryFile.ts";

export interface LibraryLocation {
  directory: string | null;
  file: ResearchLibraryFile | null;
  storage?: LibraryFormat;
  bytes?: number;
  error?: string;
}
export interface WorkspaceLocation extends Omit<LibraryLocation, "file"> {
  file: (LibraryStamp & { notebook: ResearchNotebookState }) | null;
  unchanged?: boolean;
}
export interface LibraryInspection {
  storage?: LibraryFormat;
  directory: string;
  exists: boolean;
  summary: ResearchLibrarySummary | null;
}
export interface LibraryHistoryEntry extends ResearchLibrarySummary {
  filename: string;
}
export interface LibraryWrite {
  directory: string;
  baseRevision: string | null;
  notebook: ResearchNotebookState;
}
interface DraftBackup {
  notebook: ResearchNotebookState;
  browserBackup?: unknown;
}
export interface ResearchLibraryTransport {
  read(): Promise<LibraryLocation>;
  workspace?(revision?: string): Promise<WorkspaceLocation>;
  readRevision?(request: LibraryQuery): Promise<LibraryLocation>;
  notes?(request: LibraryQuery & { ids: string[] }): Promise<NotePage>;
  search?(request: LibraryQuery & { text: string }): Promise<string[]>;
  backlinks?(
    request: LibraryQuery & { target: string },
  ): Promise<ResearchNoteBacklink[]>;
  upgrade?(request: LibraryQuery): Promise<LibraryLocation>;
  saveDelta?(request: LibraryDeltaWrite): Promise<LibraryWriteReceipt>;
  rememberGrant?(revision?: string, grant?: string): void;
  inspect(directory: string): Promise<LibraryInspection>;
  connect(request: {
    directory: string;
    mode: "create" | "open";
    notebook: ResearchNotebookState;
    browserBackup?: unknown;
    mediaStagingId?: string;
  }): Promise<LibraryLocation>;
  save(request: LibraryWrite): Promise<LibraryLocation>;
  history(): Promise<LibraryHistoryEntry[]>;
  restore(request: {
    directory: string;
    baseRevision: string | null;
    filename: string;
    draft?: DraftBackup;
  }): Promise<LibraryLocation>;
  importBackup(request: {
    directory: string;
    baseRevision: string | null;
    content: string;
    draft?: DraftBackup;
  }): Promise<LibraryLocation>;
}
export class ResearchLibraryHttpError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}
export class ResearchLibraryClient implements ResearchLibraryTransport {
  private readonly fetcher: typeof fetch;
  readonly libraryId: string;
  constructor(
    fetcher: typeof fetch = globalThis.fetch.bind(globalThis),
    libraryId = "default",
  ) {
    this.fetcher = fetcher;
    this.libraryId = libraryId;
  }
  // Keep grants only in the live window. They never enter backups or browser storage.
  private readonly grants = new Map<string, string>();
  rememberGrant(revision?: string, grant?: string) {
    if (!revision || !grant) return;
    this.grants.set(revision, grant);
    if (this.grants.size > 32)
      this.grants.delete(this.grants.keys().next().value!);
  }
  private async request<T>(
    route = "",
    method = "GET",
    value?: unknown,
    signal?: AbortSignal,
    headers?: Record<string, string>,
  ): Promise<T> {
    let response: Response;
    try {
      response = await this.fetcher(
        "/api/research-library" +
          route +
          (this.libraryId === "default"
            ? ""
            : `?library=${encodeURIComponent(this.libraryId)}`),
        {
          method,
          headers: {
            "Content-Type": "application/json",
            "X-WebBench-Request": "research-library",
            ...headers,
          },
          ...(value === undefined ? {} : { body: JSON.stringify(value) }),
          cache: "no-store",
          signal: signal
            ? AbortSignal.any([signal, AbortSignal.timeout(30000)])
            : AbortSignal.timeout(
                [
                  "/upgrade",
                  "/import",
                  "/restore",
                  "/connect",
                  "/revision",
                ].includes(route)
                  ? 600000
                  : 30000,
              ),
        },
      );
    } catch {
      signal?.throwIfAborted();
      throw new ResearchLibraryHttpError(
        "无法连接本地资料库服务。修改尚未写入本地文件，请启动或重启 MeWiki 本地服务后重试。",
        0,
      );
    }
    if (!response.headers.get("content-type")?.includes("application/json"))
      throw new ResearchLibraryHttpError(
        "当前服务尚未加载资料库保存接口，请重启 MeWiki 本地服务后重试。",
        response.status,
      );
    const result = (await response.json()) as T & { error?: string };
    if (!response.ok)
      throw new ResearchLibraryHttpError(
        result.error ?? "本地资料库请求失败。",
        response.status,
      );
    return result;
  }
  private async location(promise: Promise<LibraryLocation>) {
    const result = await promise;
    if (result.file)
      result.file = await parseResearchLibraryFile(JSON.stringify(result.file));
    return result;
  }
  read() {
    return this.location(this.request<LibraryLocation>());
  }
  async workspace(revision?: string): Promise<WorkspaceLocation> {
    const result = await this.request<
      LibraryLocation & {
        outline?: LibraryStamp & {
          state: ResearchNotebookState;
          notes: NoteCatalogEntry[];
        };
        unchanged?: boolean;
        revision?: string;
        exportGrant?: string;
      }
    >("", "GET", undefined, undefined, {
      "X-MeWiki-Workspace": "outline",
      ...(revision
        ? { "X-MeWiki-Revision": encodeURIComponent(revision) }
        : {}),
    });
    this.rememberGrant(
      result.outline?.revision ?? result.revision,
      result.exportGrant,
    );
    if (!result.outline) return this.location(Promise.resolve(result));
    const { state, notes, revision: current, savedAt } = result.outline;
    return {
      directory: result.directory,
      storage: "sqlite",
      bytes: result.bytes,
      file: {
        revision: current,
        savedAt,
        notebook: { ...state, notes: notes.map(deferredNote) },
      },
    };
  }
  notes(request: LibraryQuery & { ids: string[] }) {
    return this.request<NotePage>("/notes", "POST", request);
  }
  readRevision(request: LibraryQuery) {
    return this.location(
      this.request<LibraryLocation>("/revision", "POST", {
        ...request,
        exportGrant: this.grants.get(request.baseRevision),
      }),
    );
  }
  search(request: LibraryQuery & { text: string }) {
    return this.request<string[]>("/search", "POST", request);
  }
  backlinks(request: LibraryQuery & { target: string }) {
    return this.request<ResearchNoteBacklink[]>("/backlinks", "POST", request);
  }
  async saveDelta(request: LibraryDeltaWrite) {
    const { exportGrant, ...receipt } = await this.request<
      LibraryWriteReceipt & { exportGrant?: string }
    >("", "PUT", request);
    this.rememberGrant(receipt.revision, exportGrant);
    return receipt;
  }
  upgrade(request: LibraryQuery) {
    return this.location(
      this.request<LibraryLocation>("/upgrade", "POST", request),
    );
  }
  selection(
    address: import("../integrations/referenceSelection.ts").SelectionAddress,
    signal?: AbortSignal,
  ) {
    return this.request<
      import("../integrations/referenceSelection.ts").NativeSelection
    >(
      "/selection",
      "POST",
      {
        libraryId: address.libraryId,
        noteId: address.noteId,
        blockIds: address.blockIds,
      },
      signal,
    );
  }
  catalog(signal?: AbortSignal) {
    return this.request<LibraryCatalog>("/catalog", "GET", undefined, signal);
  }
  registerLibrary(request: {
    name: string;
    directory: string;
    mode: "create" | "open";
    notebook: ResearchNotebookState;
  }) {
    return this.request<LibraryProfile>("/catalog", "POST", request);
  }
  updateLibrary(
    id: string,
    patch: { name?: string; context?: string; useAsDefault?: boolean },
  ) {
    return this.request<LibraryCatalog>("/catalog", "PATCH", { id, ...patch });
  }
  removeLibrary(id: string) {
    return this.request<LibraryCatalog>("/catalog", "DELETE", { id });
  }
  inspect(directory: string) {
    return this.request<LibraryInspection>("/inspect", "POST", { directory });
  }
  connect(request: Parameters<ResearchLibraryTransport["connect"]>[0]) {
    return this.location(
      this.request<LibraryLocation>("/connect", "POST", request),
    );
  }
  save(request: LibraryWrite) {
    return this.location(this.request<LibraryLocation>("", "PUT", request));
  }
  history() {
    return this.request<LibraryHistoryEntry[]>("/history");
  }
  restore(request: Parameters<ResearchLibraryTransport["restore"]>[0]) {
    return this.location(
      this.request<LibraryLocation>("/restore", "POST", request),
    );
  }
  importBackup(
    request: Parameters<ResearchLibraryTransport["importBackup"]>[0],
  ) {
    return this.location(
      this.request<LibraryLocation>("/import", "POST", request),
    );
  }
}
