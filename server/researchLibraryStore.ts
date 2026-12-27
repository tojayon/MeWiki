import {
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import path from "node:path";
import { setTimeout as waitForLock } from "node:timers/promises";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { diskAiConversations, type ReviewCommit } from "./aiConversationDisk.ts";
import { S3ObjectStorage } from "./researchObjectStorage.ts";
import type { AiSession } from "../src/ai/session.ts";
import type { ResearchNotebookState } from "../src/domain/researchNotebook.ts";
import type { ObjectStorageConfiguration, ObjectStorageInput, ObjectStorageStatus } from "../src/domain/researchObjectStorage.ts";
import type {
  LibraryCatalog,
  LibraryProfile,
} from "../src/state/researchLibraryCatalog.ts";
interface LibrarySettings {
  version: 2;
  directory: string | null;
  name: string;
  libraries: LibraryProfile[];
  contextDefaults: Record<string, string>;
  objectStorage?: ObjectStorageConfiguration;
}
import {
  createResearchLibraryFile,
  parseResearchLibraryFile,
  RESEARCH_LIBRARY_FILENAME,
  researchLibrarySummary,
  type ResearchLibraryFile,
  type ResearchLibrarySummary,
} from "../src/state/researchLibraryFile.ts";

import { ResearchLibraryError, staleRevision } from "./researchLibraryError.ts";
import { createSqliteLibrary, sqliteExists, sqliteLibrary, type SqliteLibrary } from "./sqliteLibrary.ts";
import { SQLITE_LIBRARY_FILENAME } from "../src/state/researchLibraryFile.ts";
import { applyLibraryDelta, type LibraryFormat, type LibraryQuery, type LibraryDeltaWrite, type LibraryStamp } from "../src/state/researchLibraryDelta.ts";
export { ResearchLibraryError };
export interface LibraryLocation {
  directory: string | null;
  file: ResearchLibraryFile | null;
  storage?: LibraryFormat;
  bytes?: number;
  error?: string;
}
export interface LibraryHistoryEntry extends ResearchLibrarySummary {
  filename: string;
}
interface SaveRequest {
  directory: string;
  baseRevision: string | null;
  notebook: ResearchNotebookState;
}
interface DraftBackup {
  notebook: ResearchNotebookState;
  browserBackup?: unknown;
}

const isMissing = (error: unknown) =>
  (error as NodeJS.ErrnoException)?.code === "ENOENT";
const message = (error: unknown) =>
  error instanceof Error ? error.message : "无法读取本地资料库。";
const serialize = (value: unknown) => JSON.stringify(value, null, 2) + "\n";
function normalizeObjectStorage(value: unknown): ObjectStorageConfiguration | undefined {
  if (value === undefined || value === null) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new ResearchLibraryError("对象存储配置无效。", 400);
  const item = value as Record<string, unknown>;
  if (typeof item.endpoint !== "string" || typeof item.region !== "string" ||
      typeof item.bucket !== "string" || typeof item.prefix !== "string" ||
      typeof item.forcePathStyle !== "boolean" || typeof item.accessKeyId !== "string" ||
      typeof item.secretAccessKey !== "string")
    throw new ResearchLibraryError("对象存储配置字段无效。", 400);
  let endpoint: URL;
  try {
    endpoint = new URL(item.endpoint);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname);
    if (!(["https:", "http:"].includes(endpoint.protocol)) ||
        endpoint.protocol === "http:" && !loopback || endpoint.username || endpoint.password || endpoint.pathname !== "/" || endpoint.search || endpoint.hash)
      throw new Error();
  } catch { throw new ResearchLibraryError("对象存储地址必须是安全的 HTTPS 服务地址。", 400); }
  const bucket = item.bucket.trim();
  const region = item.region.trim();
  const prefix = item.prefix.replace(/^\/+|\/+$/g, "");
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) || bucket.includes("..") ||
      !/^[a-z0-9-]{1,64}$/.test(region) || prefix.length > 240 ||
      prefix.split("/").some(part => !part || part === "." || part === ".." || !/^[a-zA-Z0-9._-]{1,100}$/.test(part)) ||
      !item.accessKeyId.trim() || item.accessKeyId.length > 512 || !item.secretAccessKey.trim() || item.secretAccessKey.length > 2048)
    throw new ResearchLibraryError("对象存储桶、区域、前缀或密钥无效。", 400);
  return { endpoint: endpoint.origin, region, bucket, prefix, forcePathStyle: item.forcePathStyle,
    accessKeyId: item.accessKeyId, secretAccessKey: item.secretAccessKey };
}
const objectStorageStatus = (configuration?: ObjectStorageConfiguration): ObjectStorageStatus => ({
  enabled: Boolean(configuration), endpoint: configuration?.endpoint ?? "", region: configuration?.region ?? "us-east-1",
  bucket: configuration?.bucket ?? "", prefix: configuration?.prefix ?? "mewiki/attachments",
  forcePathStyle: configuration?.forcePathStyle ?? false, hasCredentials: Boolean(configuration?.accessKeyId && configuration.secretAccessKey),
});

/** The temporary file and final file share a directory, so replacement is atomic. */
export async function atomicWrite(filename: string, content: string) {
  await mkdir(path.dirname(filename), { recursive: true });
  const temporary = path.join(
    path.dirname(filename),
    `.${path.basename(filename)}.${crypto.randomUUID()}.tmp`,
  );
  try {
      const handle = await open(temporary, "wx", 0o600);
    try {
      await handle.writeFile(content, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, filename);
  } finally {
    await rm(temporary, { force: true });
  }
}

export class ResearchLibraryStore {
  cloudSyncFile(libraryId: string) {
    return this.settingsFile + '.cloud-' + createHash('sha256').update(libraryId).digest('hex') + '.json';
  }
  private readonly settingsFile: string;
  private readonly historyLimit: number;
  private queue: Promise<unknown> = Promise.resolve();
  private objectStorageCache?: { key: string; storage: S3ObjectStorage };
  private readonly objectStorageClient?: import("./researchObjectStorage.ts").ObjectStorageClient;
  constructor(options: { settingsFile: string; historyLimit?: number; objectStorageClient?: import("./researchObjectStorage.ts").ObjectStorageClient }) {
    this.settingsFile = path.resolve(options.settingsFile);
    this.historyLimit = Math.max(0, Math.floor(options.historyLimit ?? 30));
    this.objectStorageClient = options.objectStorageClient;
  }
  private serial<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation);
    this.queue = result.catch(() => {});
    return result;
  }
  /** Also prevents two running WebBench services from racing over the same setting. */
  private async exclusive<T>(operation: () => Promise<T>): Promise<T> {
    await mkdir(path.dirname(this.settingsFile), { recursive: true });
    const lockname = this.settingsFile + ".lock";
    // Desktop draft saves and MCP submissions use separate processes. Wait only
    // for the lock, never retry an operation that may already have written data.
    const acquire = async (attempt = 0): Promise<import("node:fs/promises").FileHandle> => {
      try {
        return await open(lockname, "wx");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        let stale = false;
        try {
          const lock = JSON.parse(await readFile(lockname, "utf8")) as {
            pid: number;
          };
          if (Number.isInteger(lock.pid) && lock.pid > 0) {
            try {
              process.kill(lock.pid, 0);
            } catch (cause) {
              stale = (cause as NodeJS.ErrnoException).code === "ESRCH";
            }
          }
        } catch {
          /* Another process may still be creating its lock. */
        }
        if (stale) {
          await rm(lockname, { force: true });
          return await open(lockname, "wx");
        }
        if (attempt < 15) {
          await waitForLock(Math.min(20 * (attempt + 1), 150));
          return acquire(attempt + 1);
        }
        throw new ResearchLibraryError(
          "另一个工作台服务正在保存资料库，请稍后重试。",
          409,
        );
      }
    };
    const lock = await acquire();
    try {
      await lock.writeFile(JSON.stringify({ pid: process.pid }), "utf8");
      return await operation();
    } finally {
      await lock.close();
      await rm(lockname, { force: true });
    }
  }
  private mutate<T>(operation: () => Promise<T>) {
    return this.serial(() => this.exclusive(operation));
  }
  private directory(value: string): string {
    if (
      typeof value !== "string" ||
      !value.trim() ||
      !path.isAbsolute(value.trim())
    )
      throw new ResearchLibraryError("请输入本机文件夹的完整绝对路径。");
    return path.resolve(value.trim());
  }
  private async settings(): Promise<LibrarySettings> {
    let content: string;
    try {
      content = await readFile(this.settingsFile, "utf8");
    } catch (error) {
      if (isMissing(error))
        return {
          version: 2,
          directory: null,
          name: "浏览器资料库",
          libraries: [],
          contextDefaults: {},
        };
      throw error;
    }
    const value = JSON.parse(content) as LibrarySettings;
    if (value.objectStorage) value.objectStorage = normalizeObjectStorage(value.objectStorage);
    if (Number(value.version) === 1)
      return {
        version: 2,
        directory: this.directory(value.directory!),
        name: "原资料库",
        libraries: [],
        contextDefaults: {},
      };
    if (
      value.version !== 2 ||
      !Array.isArray(value.libraries) ||
      !value.contextDefaults ||
      typeof value.contextDefaults !== "object" ||
      Array.isArray(value.contextDefaults)
    )
      throw new ResearchLibraryError("本地保存设置版本不受支持。");
    const ids = new Set(["default"]);
    const libraries = value.libraries.map((item) => {
      if (
        !item ||
        typeof item.id !== "string" ||
        !/^[a-zA-Z0-9_-]{1,100}$/.test(item.id) ||
        ids.has(item.id)
      )
        throw new ResearchLibraryError("资料库标识无效或重复。");
      ids.add(item.id);
      return {
        id: item.id,
        name: this.libraryName(item.name),
        directory: this.directory(item.directory!),
      };
    });
    for (const [context, id] of Object.entries(value.contextDefaults)) {
      if (!/^[a-zA-Z0-9._-]{1,128}$/.test(context) || !ids.has(id))
        throw new ResearchLibraryError("资料库入口设置无效。");
    }
    return {
      version: 2,
      name: this.libraryName(value.name),
      directory:
        value.directory === null ? null : this.directory(value.directory),
      libraries,
      contextDefaults: value.contextDefaults,
      ...(value.objectStorage ? { objectStorage: normalizeObjectStorage(value.objectStorage) } : {}),
    };
  }
  objectStorageStatus(): Promise<ObjectStorageStatus> {
    return this.serial(async () => objectStorageStatus((await this.settings()).objectStorage));
  }
  objectStorageCredentials(): Promise<ObjectStorageConfiguration | undefined> {
    return this.serial(async () => (await this.settings()).objectStorage);
  }
  async configuredObjectStorage(): Promise<S3ObjectStorage | undefined> {
    // Attachment migration already owns the write queue. Settings are replaced atomically.
    const configuration = (await this.settings()).objectStorage;
    if (!configuration) {
      this.objectStorageCache?.storage.destroy();
      this.objectStorageCache = undefined;
      return;
    }
    const key = JSON.stringify(configuration);
    if (this.objectStorageCache?.key !== key) {
      this.objectStorageCache?.storage.destroy();
      this.objectStorageCache = { key, storage: new S3ObjectStorage(configuration, this.objectStorageClient) };
    }
    return this.objectStorageCache.storage;
  }
  testObjectStorage(input: ObjectStorageInput): Promise<void> {
    return this.serial(async () => {
      const previous = (await this.settings()).objectStorage;
      const configuration = normalizeObjectStorage({ ...input,
        accessKeyId: input.accessKeyId?.trim() ? input.accessKeyId : previous?.accessKeyId,
        secretAccessKey: input.secretAccessKey?.trim() ? input.secretAccessKey : previous?.secretAccessKey,
      });
      if (!configuration) throw new ResearchLibraryError("请先填写对象存储连接信息。", 400);
      const storage = new S3ObjectStorage(configuration);
      try { await storage.checkAccess(); }
      catch (error) { throw new ResearchLibraryError(error instanceof Error ? error.message : "云存储连接失败。"); }
      finally { storage.destroy(); }
    });
  }
  updateObjectStorage(input: ObjectStorageInput | null): Promise<ObjectStorageStatus> {
    return this.mutate(async () => {
      const settings = await this.settings();
      if (input === null) delete settings.objectStorage;
      else {
        const previous = settings.objectStorage;
        settings.objectStorage = normalizeObjectStorage({ ...input,
          accessKeyId: input.accessKeyId?.trim() ? input.accessKeyId : previous?.accessKeyId,
          secretAccessKey: input.secretAccessKey?.trim() ? input.secretAccessKey : previous?.secretAccessKey,
        });
      }
      await atomicWrite(this.settingsFile, serialize(settings));
      return objectStorageStatus(settings.objectStorage);
    });
  }
  private libraryName(value: string): string {
    if (typeof value !== "string" || !value.trim() || value.trim().length > 100)
      throw new ResearchLibraryError("资料库名称应为 1 至 100 个字符。");
    return value.trim();
  }
  private profile(settings: LibrarySettings, id = "default"): LibraryProfile {
    if (id === "default")
      return { id, name: settings.name, directory: settings.directory };
    const profile = settings.libraries.find((item) => item.id === id);
    if (!profile)
      throw new ResearchLibraryError("资料库不存在或已从列表移除。", 404);
    return profile;
  }
  private async configured(id = "default"): Promise<string | null> {
    return this.profile(await this.settings(), id).directory;
  }
  aiConversations(libraryId: string, operation: string, input: Record<string, unknown>) {
    return this.mutate(async () => {
      const directory = await this.configured(libraryId);
      return diskAiConversations(this.aiConversationDirectory(libraryId, directory), libraryId, operation, input, atomicWrite,
        directory ? this.reviewCommit(libraryId, directory, input.write as LibraryDeltaWrite | undefined) : undefined);
    });
  }
  private reviewCommit(libraryId: string, directory: string, write?: LibraryDeltaWrite): ReviewCommit {
    const started = performance.now();
    return {
      contains: async revision => {
        if (await sqliteExists(directory)) return sqliteLibrary(directory, false, db =>
          db.head().revision === revision || db.history().some(item => item.filename === "sqlite-" + revision + ".webbench.json"));
        return (await this.jsonFile(directory)).revision === revision ||
          (await this.listHistory(directory)).some(item => item.filename.endsWith("-" + revision + ".webbench.json"));
      },
      save: async stamp => {
        if (!write || write.directory !== directory || typeof write.baseRevision !== "string" || !write.baseRevision ||
            !write.delta?.changes?.length) throw staleRevision();
        if (await sqliteExists(directory)) {
          sqliteLibrary(directory, true, db => db.save(write.baseRevision, write.delta, this.historyLimit, stamp.revision));
        } else {
          const previous = await this.jsonFile(directory);
          if (previous.revision !== write.baseRevision) throw staleRevision();
          const notebook = applyLibraryDelta(previous.notebook, write.delta);
          await this.replace({ directory, baseRevision: write.baseRevision, notebook }, false, libraryId, stamp);
        }
      },
      receipt: async stamp => {
        const sqlite = await sqliteExists(directory);
        const head = sqlite ? sqliteLibrary(directory, false, db => db.head()) : await this.jsonFile(directory);
        if (head.revision !== stamp.revision) throw staleRevision();
        const bytes = (await stat(path.join(directory, sqlite ? SQLITE_LIBRARY_FILENAME : RESEARCH_LIBRARY_FILENAME))).size;
        return { revision: head.revision, savedAt: head.savedAt, directory, bytes, elapsedMs: Math.round(performance.now() - started),
          ...(sqlite ? { exportGrant: this.exportGrant(libraryId, directory, head.revision) } : {}) };
      },
    };
  }
  private aiConversationDirectory(libraryId: string, directory: string | null) {
    const key = createHash("sha256").update(libraryId).digest("hex");
    const root = directory ? path.join(directory, ".mewiki", "ai-conversations-v1") : this.settingsFile + ".ai-conversations-v1";
    return path.join(root, key);
  }
  /** One reader per MCP connection. The tool context clones the snapshot before use. */
  createExternalAiReader(libraryId: string, directory: string) {
    let cached: (LibraryStamp & { notebook: ResearchNotebookState }) | undefined;
    return () => this.serial(async () => {
      const bound = await this.configured(libraryId);
      if (!bound || bound !== directory)
        throw new ResearchLibraryError("资料库目录已改变，请重启 MCP 连接。", 409);
      if (!await sqliteExists(bound)) {
        cached = undefined;
        return this.jsonFile(bound);
      }
      // Check the head and load any replacement in the same read transaction.
      const snapshot = sqliteLibrary(bound, false, db =>
        cached && cached.revision === db.head().revision ? cached : db.read());
      cached = snapshot;
      return snapshot;
    });
  }
  readExternalAiReview(libraryId: string, directory: string, conversationId: string) {
    return this.mutate(async () => {
      const bound = await this.binding(directory, libraryId);
      return await diskAiConversations(this.aiConversationDirectory(libraryId, bound), libraryId, "resume-external",
        { conversationId }, atomicWrite, this.reviewCommit(libraryId, bound)) as { revision: string; session: AiSession };
    });
  }
  archiveExternalAiReview(libraryId: string, directory: string, revision: string, session: AiSession,
    replaces?: { conversationId: string; revision: string }) {
    return this.mutate(async () => {
      const bound = await this.binding(directory, libraryId);
      const latest = await sqliteExists(bound)
        ? sqliteLibrary(bound,false,db => db.head().revision)
        : (await this.jsonFile(bound)).revision;
      // Only this mismatch is guaranteed to precede any archive write.
      if (latest !== revision)
        throw Object.assign(new ResearchLibraryError("资料库已更新，请重新读取目标并提交建议。", 409),
          { code: "REVIEW_REVISION_CHANGED" });
      await diskAiConversations(this.aiConversationDirectory(libraryId, bound), libraryId, "archive", { session, replaces }, atomicWrite, this.reviewCommit(libraryId, bound));
    });
  }
  catalog(): Promise<LibraryCatalog> {
    return this.serial(async () => {
      const settings = await this.settings();
      return {
        libraries: [this.profile(settings), ...settings.libraries],
        contextDefaults: settings.contextDefaults,
      };
    });
  }
  private async assertUniqueDirectory(
    settings: LibrarySettings,
    directory: string,
    exceptId?: string,
  ) {
    const key = async (value: string) => {
      let resolved = value;
      try {
        resolved = await realpath(value);
      } catch (error) {
        if (!isMissing(error)) throw error;
      }
      return process.platform === "win32" ? resolved.toLowerCase() : resolved;
    };
    const target = await key(directory);
    for (const item of [this.profile(settings), ...settings.libraries]) {
      if (
        item.id !== exceptId &&
        item.directory &&
        (await key(item.directory)) === target
      )
        throw new ResearchLibraryError(
          "此目录已属于另一个资料库，请从列表中选择，或修改该资料库的名称。",
          409,
        );
    }
  }
  registerLibrary(request: {
    name: string;
    directory: string;
    mode: "create" | "open";
    storage?: LibraryFormat;
    notebook: ResearchNotebookState;
  }): Promise<LibraryProfile> {
    return this.mutate(async () => {
      const settings = await this.settings();
      const name = this.libraryName(request.name);
      const directory = this.directory(request.directory);
      await this.assertUniqueDirectory(settings, directory);
      const target = await this.inspect(directory);
      if (request.mode !== "create" && request.mode !== "open")
        throw new ResearchLibraryError("请选择新建或添加已有资料库。");
      if (request.mode === "create" && target.exists)
        throw new ResearchLibraryError(
          "此目录已有资料库，请选择添加已有资料库。",
          409,
        );
      if (request.mode === "open" && !target.exists)
        throw new ResearchLibraryError("此目录没有资料库。", 409);
      if (request.mode === "create")
        await this.create(directory,request.notebook,request.storage);
      await this.file(directory);
      const profile = { id: crypto.randomUUID(), name, directory };
      settings.libraries.push(profile);
      await atomicWrite(this.settingsFile, serialize(settings));
      return profile;
    });
  }
  async validateConnection(directory: string, libraryId = "default") {
    const settings = await this.settings();
    this.profile(settings, libraryId);
    await this.assertUniqueDirectory(
      settings,
      this.directory(directory),
      libraryId,
    );
  }
  updateLibrary(
    id: string,
    patch: { name?: string; context?: string; useAsDefault?: boolean },
  ): Promise<LibraryCatalog> {
    return this.mutate(async () => {
      const settings = await this.settings();
      const profile = this.profile(settings, id);
      if (patch.name !== undefined) profile.name = this.libraryName(patch.name);
      if (id === "default") settings.name = profile.name;
      if (patch.context !== undefined) {
        if (
          !/^[a-zA-Z0-9._-]{1,128}$/.test(patch.context) ||
          typeof patch.useAsDefault !== "boolean"
        )
          throw new ResearchLibraryError("资料库入口设置无效。");
        if (patch.useAsDefault) settings.contextDefaults[patch.context] = id;
        else if (settings.contextDefaults[patch.context] === id)
          delete settings.contextDefaults[patch.context];
      }
      await atomicWrite(this.settingsFile, serialize(settings));
      return {
        libraries: [this.profile(settings), ...settings.libraries],
        contextDefaults: settings.contextDefaults,
      };
    });
  }
  removeLibrary(id: string): Promise<LibraryCatalog> {
    return this.mutate(async () => {
      const settings = await this.settings();
      this.profile(settings, id);
      if (id === "default")
        throw new ResearchLibraryError(
          "原资料库不能从列表移除，可修改名称或连接保存目录。",
        );
      settings.libraries = settings.libraries.filter((item) => item.id !== id);
      settings.contextDefaults = Object.fromEntries(
        Object.entries(settings.contextDefaults).filter(
          ([, value]) => value !== id,
        ),
      );
      await atomicWrite(this.settingsFile, serialize(settings));
      return {
        libraries: [this.profile(settings), ...settings.libraries],
        contextDefaults: settings.contextDefaults,
      };
    });
  }
  private async binding(
    expected: string,
    libraryId = "default",
  ): Promise<string> {
    const directory = await this.configured(libraryId);
    if (!directory || directory !== this.directory(expected))
      throw new ResearchLibraryError(
        "保存目录已更改，请重新读取本地资料库后继续。",
        409,
      );
    return directory;
  }
  /** Attachments share the configured library binding, but never enter notebook JSON. */
  async attachmentDirectory(expected: string): Promise<string> {
    const settings = await this.settings();
    const directory = this.directory(expected);
    const profile = [this.profile(settings), ...settings.libraries].find(
      (item) => item.directory === directory,
    );
    if (!profile?.directory)
      throw new ResearchLibraryError(
        "附件目录已更改或资料库已从列表移除。",
        409,
      );
    return profile.directory;
  }
  private async create(directory: string, notebook: ResearchNotebookState, storage: LibraryFormat = "sqlite") {
    const file = await createResearchLibraryFile(notebook);
    if (storage === "sqlite") await createSqliteLibrary(directory, file);
    else if (storage === "json") await atomicWrite(path.join(directory, RESEARCH_LIBRARY_FILENAME),serialize(file));
    else throw new ResearchLibraryError("资料库存储格式无效。");
  }
  private async file(directory: string) {
    if (await sqliteExists(directory)) {
      const snapshot = sqliteLibrary(directory,false,db => db.read());
      return createResearchLibraryFile(snapshot.notebook,snapshot);
    }
    return this.jsonFile(directory);
  }
  private async jsonFile(directory: string) {
    try {
      return await parseResearchLibraryFile(
        await readFile(path.join(directory, RESEARCH_LIBRARY_FILENAME), "utf8"),
      );
    } catch (error) {
      if (isMissing(error))
        throw new ResearchLibraryError(
          "本地资料库文件不存在，已暂停自动保存。可从历史版本或完整备份恢复。",
        );
      throw error;
    }
  }
  private async location(directory: string): Promise<LibraryLocation> {
    const file = await this.file(directory);
    const storage = await sqliteExists(directory) ? "sqlite" : "json";
    const bytes = (await stat(path.join(directory, storage === "sqlite" ? SQLITE_LIBRARY_FILENAME : RESEARCH_LIBRARY_FILENAME))).size;
    return { directory, file, storage, bytes };
  }
  read(libraryId = "default"): Promise<LibraryLocation> {
    return this.serial(async () => {
      const directory = await this.configured(libraryId);
      if (!directory) return { directory: null, file: null };
      try {
        return await this.location(directory);
      } catch (error) {
        return { directory, file: null, error: message(error) };
      }
    });
  }
  // An already open window can still finish an export if another window unregisters
  // the library. A grant only covers this exact revision, for this service lifetime.
  private readonly exportKey = randomBytes(32);
  private exportGrant(id: string, directory: string, revision: string) {
    return createHmac("sha256", this.exportKey)
      .update(JSON.stringify([id, directory, revision])).digest("hex");
  }
  readRevision(request: LibraryQuery & { exportGrant?: string }, libraryId = "default") {
    return this.serial(async () => {
      const {directory,baseRevision,exportGrant} = request;
      const granted = typeof exportGrant === "string" && /^[0-9a-f]{64}$/.test(exportGrant) &&
        typeof directory === "string" && typeof baseRevision === "string" &&
        timingSafeEqual(Buffer.from(exportGrant),Buffer.from(this.exportGrant(libraryId,directory,baseRevision)));
      const snapshot = granted && await sqliteExists(directory)
        ? sqliteLibrary(directory,false,db => db.read(baseRevision))
        : await this.database(request,libraryId,false,db => db.read(baseRevision));
      return { directory:request.directory,storage:"sqlite",file:await createResearchLibraryFile(snapshot.notebook,snapshot) };
    });
  }
  workspace(libraryId: string, revision?: string) {
    return this.serial(async () => {
      const directory = await this.configured(libraryId);
      if (!directory) return { directory: null, file: null };
      try {
        if (!await sqliteExists(directory)) return await this.location(directory);
        const bytes = (await stat(path.join(directory, SQLITE_LIBRARY_FILENAME))).size;
        return sqliteLibrary(directory,false,db => {
          const head = db.head();
          const exportGrant = this.exportGrant(libraryId, directory, head.revision);
          if (revision && head.revision === revision)
            return { directory, storage: "sqlite", unchanged: true, exportGrant, ...head };
          return { directory, storage: "sqlite", bytes, exportGrant, outline: db.outline() };
        });
      } catch (error) {
        return { directory, file: null, error: message(error) };
      }
    });
  }
  private async database<T>(request: LibraryQuery, libraryId: string, write: boolean, use: (db: SqliteLibrary) => T) {
    const directory = await this.binding(request.directory, libraryId);
    if (!request.baseRevision || typeof request.baseRevision !== "string" || !await sqliteExists(directory)) throw staleRevision();
    return sqliteLibrary(directory, write, use);
  }
  notes(request: LibraryQuery & { ids: string[] }, libraryId = "default") {
    return this.serial(() => this.database(request, libraryId, false, db => db.notes(request.baseRevision, request.ids)));
  }
  search(request: LibraryQuery & { text: string }, libraryId = "default") {
    return this.serial(() => this.database(request, libraryId, false, db => db.search(request.baseRevision, request.text)));
  }
  backlinks(request: LibraryQuery & { target: string }, libraryId = "default") {
    return this.serial(() => this.database(request, libraryId, false, db => db.backlinks(request.baseRevision, request.target)));
  }
  saveDelta(request: LibraryDeltaWrite, libraryId = "default") {
    return this.mutate(async () => {
      const start = performance.now();
      const head = await this.database(request, libraryId, true, db => db.save(request.baseRevision,request.delta,this.historyLimit));
      const bytes = (await stat(path.join(request.directory, SQLITE_LIBRARY_FILENAME))).size;
      return { ...head, exportGrant: this.exportGrant(libraryId,request.directory,head.revision), directory: request.directory, bytes, elapsedMs: Math.round(performance.now()-start) };
    });
  }
  upgrade(request: LibraryQuery, libraryId = "default", verifyAssets?: (directory: string, state: ResearchNotebookState) => Promise<void>) {
    return this.mutate(async () => {
      const directory = await this.binding(request.directory,libraryId);
      if (await sqliteExists(directory)) throw new ResearchLibraryError("此目录已有 SQLite 资料库，请重新读取。",409);
      const file = await this.jsonFile(directory);
      if (!request.baseRevision || request.baseRevision !== file.revision) throw staleRevision();
      await verifyAssets?.(directory,file.notebook);
      // A JSON window opened before the upgrade must not be able to save
      // a full payload using its former revision, even before the first edit.
      const upgraded = await createResearchLibraryFile(file.notebook,{revision:crypto.randomUUID(),savedAt:file.savedAt});
      await createSqliteLibrary(directory, upgraded, async () => {
        if ((await this.jsonFile(directory)).checksum !== file.checksum) throw staleRevision();
      });
      return this.location(directory);
    });
  }
  async inspect(input: string) {
    const directory = this.directory(input);
    if (await sqliteExists(directory)) return { directory, exists:true, storage:"sqlite",
      summary: sqliteLibrary(directory,false,db => db.summary()) };
    try {
      await stat(path.join(directory, RESEARCH_LIBRARY_FILENAME));
      const file = await this.file(directory);
      return { directory, exists: true, storage:"json", summary: researchLibrarySummary(file) };
    } catch (error) {
      if (isMissing(error)) return { directory, exists: false, summary: null };
      throw error;
    }
  }
  private async migrationBackup(
    directory: string,
    notebook: ResearchNotebookState,
    browser: unknown,
  ) {
    const snapshot = await createResearchLibraryFile(notebook);
    // Raw strings preserve older formats and any fields that migration does not understand.
    const content = serialize({
      format: "webbench-browser-migration",
      version: 1,
      createdAt: new Date().toISOString(),
      browser: browser ?? null,
      snapshot,
    });
    const filename = path.join(
      directory,
      "migration-backups",
      `browser-${Date.now()}-${crypto.randomUUID()}.json`,
    );
    await atomicWrite(filename, content);
    const verified = JSON.parse(await readFile(filename, "utf8")) as {
      snapshot: ResearchLibraryFile;
    };
    await parseResearchLibraryFile(JSON.stringify(verified.snapshot));
  }
  connect(
    request: {
      directory: string;
      mode: "create" | "open";
      storage?: LibraryFormat;
      notebook: ResearchNotebookState;
      browserBackup?: unknown;
    },
    libraryId = "default",
    prepare?: (sourceDirectory: string | null) => Promise<void>,
  ): Promise<LibraryLocation> {
    return this.mutate(async () => {
      const settings = await this.settings();
      const profile = this.profile(settings, libraryId);
      const directory = this.directory(request.directory);
      await this.assertUniqueDirectory(settings, directory, libraryId);
      const target = await this.inspect(directory);
      if (request.mode !== "create" && request.mode !== "open")
        throw new ResearchLibraryError("请选择创建或打开资料库。");
      if (request.mode === "create" && target.exists)
        throw new ResearchLibraryError(
          "该目录已有资料库，请选择打开，已停止覆盖。",
          409,
        );
      if (request.mode === "open" && !target.exists)
        throw new ResearchLibraryError("该目录没有资料库，请先检查路径。", 409);
      // Keep directory registration and attachment preparation under the same cross-process lock.
      // Pass the source directly so the preparer does not re-enter this store's serial read queue.
      await prepare?.(profile.directory);
      await this.migrationBackup(
        directory,
        request.notebook,
        request.browserBackup,
      );
      if (!target.exists) await this.create(directory,request.notebook,request.storage);
      const location = await this.location(directory);
      // The binding changes only after both the browser backup and the main file can be read back.
      if (libraryId === "default") settings.directory = directory;
      else profile.directory = directory;
      await atomicWrite(this.settingsFile, serialize(settings));
      return location;
    });
  }
  private async archive(directory: string, file: ResearchLibraryFile) {
    const filename = `${file.savedAt.replaceAll(":", "-")}-${file.revision}.webbench.json`;
    await atomicWrite(
      path.join(directory, "history", filename),
      serialize(file),
    );
  }
  private async prune(directory: string) {
    // Most saves do not need to read any historical body. Only delete a verified
    // file after proving that enough valid newer snapshots are still available.
    const folder = path.join(directory,"history");
    const names = (await readdir(folder)).filter(name => name.endsWith(".webbench.json"));
    if (names.length <= this.historyLimit) return;
    const history = await this.listHistory(directory);
    for (const entry of history.slice(this.historyLimit))
      await rm(path.join(folder, entry.filename));
  }
  private async replace(
    request: SaveRequest,
    recovery = false,
    libraryId = "default",
    stamp?: LibraryStamp,
  ): Promise<LibraryLocation> {
    const directory = await this.binding(request.directory, libraryId);
    if (await sqliteExists(directory)) {
      if (!request.baseRevision) throw new ResearchLibraryError("无法确认 SQLite 当前版本，请保留原目录，在新库中恢复备份。",409);
      sqliteLibrary(directory,true,db => db.replace(request.baseRevision!,request.notebook,this.historyLimit));
      return this.location(directory);
    }
    let current: ResearchLibraryFile | null = null;
    try {
      current = await this.file(directory);
    } catch (error) {
      if (!recovery || request.baseRevision !== null) throw error;
      try {
        const damaged = await readFile(
          path.join(directory, RESEARCH_LIBRARY_FILENAME),
          "utf8",
        );
        await atomicWrite(
          path.join(
            directory,
            "migration-backups",
            `damaged-${Date.now()}-${crypto.randomUUID()}.json`,
          ),
          damaged,
        );
      } catch (cause) {
        if (!isMissing(cause)) throw cause;
      }
    }
    if ((current?.revision ?? null) !== request.baseRevision)
      throw new ResearchLibraryError(
        "本地资料库已有新版本，当前修改尚未写入。请先导出当前修改，再读取本地版本。",
        409,
      );
    const next = await createResearchLibraryFile(request.notebook, stamp);
    if (current) await this.archive(directory, current);
    await atomicWrite(
      path.join(directory, RESEARCH_LIBRARY_FILENAME),
      serialize(next),
    );
    const verified = await this.file(directory);
    if (verified.revision !== next.revision)
      throw new ResearchLibraryError("保存后回读校验失败，请检查目录。", 500);
    await this.prune(directory);
    return { directory, file: verified, storage:"json", bytes: (await stat(path.join(directory,RESEARCH_LIBRARY_FILENAME))).size };
  }
  save(request: SaveRequest, libraryId = "default"): Promise<LibraryLocation> {
    if (!request.baseRevision)
      return Promise.reject(
        new ResearchLibraryError("缺少本地修订号，已停止自动覆盖。", 409),
      );
    return this.mutate(() => this.replace(request, false, libraryId));
  }
  private historyName(filename: string) {
    if (
      typeof filename !== "string" ||
      !/^[\w.-]+\.webbench\.json$/.test(filename) ||
      filename.includes("..")
    )
      throw new ResearchLibraryError("历史版本名称无效。");
    return filename;
  }
  private async listHistory(directory: string): Promise<LibraryHistoryEntry[]> {
    let filenames: string[];
    try {
      filenames = await readdir(path.join(directory, "history"));
    } catch (error) {
      if (isMissing(error)) return [];
      throw error;
    }
    const entries: LibraryHistoryEntry[] = [];
    for (const filename of filenames) {
      if (!filename.endsWith(".webbench.json")) continue;
      // A damaged history file stays on disk but is never offered as a valid recovery point.
      try {
        this.historyName(filename);
        const file = await parseResearchLibraryFile(
          await readFile(path.join(directory, "history", filename), "utf8"),
        );
        entries.push({ filename, ...researchLibrarySummary(file) });
      } catch {
        /* Leave the invalid file for diagnosis. */
      }
    }
    return entries.sort(
      (a, b) =>
        b.savedAt.localeCompare(a.savedAt) ||
        b.filename.localeCompare(a.filename),
    );
  }
  history(libraryId = "default"): Promise<LibraryHistoryEntry[]> {
    return this.serial(async () => {
      const directory = await this.configured(libraryId);
      if (!directory) return [];
      const legacy = await this.listHistory(directory);
      if (!await sqliteExists(directory)) return legacy;
      return [...sqliteLibrary(directory,false,db => db.history()),...legacy];
    });
  }
  restore(
    request: {
      directory: string;
      baseRevision: string | null;
      filename: string;
      draft?: DraftBackup;
    },
    libraryId = "default",
  ): Promise<LibraryLocation> {
    return this.mutate(async () => {
      const directory = await this.binding(request.directory, libraryId);
      const name = this.historyName(request.filename);
      const revision = /^sqlite-([a-f0-9-]{36})\.webbench\.json$/.exec(name)?.[1];
      const file = revision && await sqliteExists(directory)
        ? sqliteLibrary(directory,false,db => db.read(revision))
        : await parseResearchLibraryFile(await readFile(path.join(directory,"history",name),"utf8"));
      if (request.draft)
        await this.migrationBackup(
          directory,
          request.draft.notebook,
          request.draft.browserBackup,
        );
      return await this.replace(
        { ...request, notebook: file.notebook },
        true,
        libraryId,
      );
    });
  }
  importBackup(
    request: {
      directory: string;
      baseRevision: string | null;
      content: string;
      draft?: DraftBackup;
    },
    libraryId = "default",
  ): Promise<LibraryLocation> {
    return this.mutate(async () => {
      const file = await parseResearchLibraryFile(request.content);
      if (request.draft)
        await this.migrationBackup(
          await this.binding(request.directory, libraryId),
          request.draft.notebook,
          request.draft.browserBackup,
        );
      return await this.replace(
        { ...request, notebook: file.notebook },
        true,
        libraryId,
      );
    });
  }
}
