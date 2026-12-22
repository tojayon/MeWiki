import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import type { Plugin } from "vite";
import {
  ResearchLibraryError,
  ResearchLibraryStore,
} from "./researchLibraryStore.ts";
import { ResearchMediaStore } from "./researchMediaStore.ts";
import { ResearchCloudSync } from "./researchCloudSync.ts";
import { freezeSelection, selectionAddress } from "../src/integrations/referenceSelection.ts";
import {
  createResearchMediaMiddleware,
  researchMediaPrefix,
} from "./researchMediaPlugin.ts";

const prefix = "/api/research-library";
const unpackConversation = promisify(gunzip);
const loopback = new Set(["127.0.0.1", "localhost", "[::1]"]);
function requireLocalRequest(request: IncomingMessage) {
  const host = new URL(`http://${request.headers.host ?? "invalid"}`);
  const remote = request.socket.remoteAddress;
  if (
    !loopback.has(host.hostname) ||
    !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(remote ?? "")
  )
    throw new ResearchLibraryError("资料库保存接口仅允许本机访问。", 403);
  if (request.headers.origin && request.headers.origin !== host.origin)
    throw new ResearchLibraryError(
      "资料库保存接口只接受当前工作台的请求。",
      403,
    );
  if (
    request.method !== "GET" &&
    (request.headers["x-webbench-request"] !== "research-library" ||
      !request.headers["content-type"]?.startsWith("application/json"))
  )
    throw new ResearchLibraryError("资料库保存请求来源无效。", 403);
}
async function body(request: IncomingMessage) {
  const route = request.url?.split("?")[0];
  const conversation = route === prefix + "/ai-conversations";
  const bulk = ["/connect","/import","/restore"].some(suffix => route === prefix + suffix);
  const limit = (bulk ? 512 : 64) * 1024 * 1024;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > limit)
      throw new ResearchLibraryError(
        conversation ? "所选修改过大，请减少本次勾选的批次后重试。" :
          bulk ? "资料库迁移或恢复请求超过 512 MiB。" : "资料库超过单次保存的 64 MiB 大小限制。",
        413,
      );
    chunks.push(buffer);
  }
  try {
    const compressed = conversation && request.headers["content-encoding"] === "gzip";
    const bytes = Buffer.concat(chunks);
    const raw = compressed ? await unpackConversation(bytes, { maxOutputLength: 512 * 1024 * 1024 }) : bytes;
    const value: unknown = JSON.parse(raw.toString("utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error();
    return value as Record<string, unknown>;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE")
      throw new ResearchLibraryError("所选修改过大，请减少本次勾选的批次后重试。", 413);
    throw new ResearchLibraryError("保存请求不是有效的 JSON。");
  }
}

export function createResearchLibraryMiddleware(store: ResearchLibraryStore) {
  // Coalesce concurrent requests for several selections of the same library.
  // Never cache a completed read across refreshes or across libraries.
  const reads = new Map<string, ReturnType<ResearchLibraryStore["read"]>>();
  function readForSelection(id: string) {
    const pending = reads.get(id);
    if (pending) return pending;
    const read = store.read(id).finally(() => reads.delete(id));
    reads.set(id, read);
    return read;
  }
  const media = new ResearchMediaStore(store);
  const sync = new ResearchCloudSync(store, media);
  const mediaHandler = createResearchMediaMiddleware(media);
  return async (
    request: IncomingMessage,
    response: ServerResponse,
    next: () => void,
  ) => {
    const route = request.url?.split("?")[0] ?? "";
    if (
      route === researchMediaPrefix ||
      route.startsWith(researchMediaPrefix + "/")
    ) {
      await mediaHandler(request, response, next);
      return;
    }
    if (route !== prefix && !route.startsWith(prefix + "/")) {
      next();
      return;
    }
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    try {
      requireLocalRequest(request);
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const libraryId = url.searchParams.get("library") ?? "default";
      let result: unknown;
      if (route === prefix + "/cloud-sync" && request.method === "POST")
        result = await sync.handle(libraryId, await body(request));
      else if (route === prefix + "/ai-conversations") {
        const operation = url.searchParams.get("operation") ?? "";
        if (request.method === "GET" && operation === "list")
          result = await store.aiConversations(libraryId, operation, {});
        else if (request.method === "POST" && ["open", "save", "activate", "read-reviews", "save-reviews", "review-receipt"].includes(operation))
          result = await store.aiConversations(libraryId, operation, await body(request));
        else throw new ResearchLibraryError("AI 对话接口不存在。", 404);
      } else if (request.method === "GET" && route === prefix + "/catalog")
        result = await store.catalog();
      else if (request.method === "GET" && route === prefix)
        result = request.headers["x-mewiki-workspace"] === "outline"
          ? await store.workspace(libraryId,decodeURIComponent(String(request.headers["x-mewiki-revision"] ?? "")))
          : await store.read(libraryId);
      else if (request.method === "GET" && route === prefix + "/history")
        result = await store.history(libraryId);
      else if (request.method === "GET" && route === researchMediaPrefix + "/assets") {
        const directory = url.searchParams.get("directory") ?? "";
        result = await media.assets(directory);
      }
      else if (request.method === "GET" && route === prefix + "/object-storage")
        result = await store.objectStorageStatus();
      else if (request.method === "POST" && route === prefix + "/object-storage/test")
        result = await store.testObjectStorage(await body(request) as Parameters<ResearchLibraryStore["testObjectStorage"]>[0]).then(() => ({ connected: true }));
      else {
        const value = await body(request);
        if (request.method === "POST" && route === prefix + "/upgrade")
          result = await store.upgrade(value as unknown as Parameters<ResearchLibraryStore["upgrade"]>[0],libraryId,
            (directory,notebook) => media.verifyLibraryAssets(directory,notebook));
        else if (request.method === "POST" && route === prefix + "/revision")
          result = await store.readRevision(value as unknown as Parameters<ResearchLibraryStore["readRevision"]>[0],libraryId);
        else if (request.method === "POST" && route === prefix + "/notes")
          result = await store.notes(value as unknown as Parameters<ResearchLibraryStore["notes"]>[0],libraryId);
        else if (request.method === "POST" && route === prefix + "/search")
          result = await store.search(value as unknown as Parameters<ResearchLibraryStore["search"]>[0],libraryId);
        else if (request.method === "POST" && route === prefix + "/backlinks")
          result = await store.backlinks(value as unknown as Parameters<ResearchLibraryStore["backlinks"]>[0],libraryId);
        else if (request.method === "PUT" && route === prefix && "delta" in value)
          result = await store.saveDelta(value as unknown as Parameters<ResearchLibraryStore["saveDelta"]>[0],libraryId);
        else if (request.method === "POST" && route === prefix + "/selection") {
          const address = selectionAddress(value);
          if (address.libraryId !== libraryId)
            throw new ResearchLibraryError("来源资料库不一致。", 400);
          const { file } = await readForSelection(libraryId);
          if (!file) throw new ResearchLibraryError("来源资料库不可用。", 404);
          result = await freezeSelection(file.notebook, address);
        } else if (request.method === "PUT" && route === prefix + "/object-storage")
          result = await store.updateObjectStorage(value as Parameters<ResearchLibraryStore["updateObjectStorage"]>[0]);
        else if (request.method === "POST" && route === prefix + "/object-storage/sync")
          result = await media.syncObjectStorage(value.directory as string, Array.isArray(value.assetIds) ? value.assetIds as string[] : undefined);
        else if (request.method === "DELETE" && route === prefix + "/object-storage")
          result = await store.updateObjectStorage(null);
        else if (request.method === "POST" && route === prefix + "/catalog")
          result = await store.registerLibrary(
            value as unknown as Parameters<
              ResearchLibraryStore["registerLibrary"]
            >[0],
          );
        else if (request.method === "PATCH" && route === prefix + "/catalog")
          result = await store.updateLibrary(value.id as string, value);
        else if (request.method === "DELETE" && route === prefix + "/catalog")
          result = await store.removeLibrary(value.id as string);
        else if (request.method === "POST" && route === prefix + "/inspect")
          result = await store.inspect(value.directory as string);
        else if (request.method === "POST" && route === prefix + "/connect") {
          result = await store.connect(
            value as unknown as Parameters<ResearchLibraryStore["connect"]>[0],
            libraryId,
            (sourceDirectory) =>
              media.prepareConnect(
                value as Parameters<ResearchMediaStore["prepareConnect"]>[0],
                libraryId,
                sourceDirectory,
              ),
          );
          // A cleanup failure cannot turn an already committed save into an apparent failed connection.
          await media
            .finishConnect(
              value as { directory: string; mediaStagingId?: string },
            )
            .catch(() => {});
        } else if (request.method === "PUT" && route === prefix)
          result = await store.save(
            value as unknown as Parameters<ResearchLibraryStore["save"]>[0],
            libraryId,
          );
        else if (request.method === "POST" && route === prefix + "/restore")
          result = await store.restore(
            value as unknown as Parameters<ResearchLibraryStore["restore"]>[0],
            libraryId,
          );
        else if (request.method === "POST" && route === prefix + "/import")
          result = await store.importBackup(
            value as unknown as Parameters<
              ResearchLibraryStore["importBackup"]
            >[0],
            libraryId,
          );
        else throw new ResearchLibraryError("资料库接口不存在。", 404);
      }
      response.end(JSON.stringify(result));
    } catch (error) {
      response.statusCode =
        error instanceof ResearchLibraryError ? error.status : 400;
      response.end(
        JSON.stringify({
          error:
            error instanceof Error ? error.message : "本地资料库保存失败。",
        }),
      );
    }
  };
}

export function researchLibraryPlugin(): Plugin {
  let root = process.cwd();
  let middleware: ReturnType<typeof createResearchLibraryMiddleware>;
  const handler = () =>
    (middleware ??= createResearchLibraryMiddleware(
      new ResearchLibraryStore({
        settingsFile:
          process.env.MEWIKI_RESEARCH_SETTINGS ??
          path.join(root, ".mewiki", "research-library-settings.json"),
      }),
    ));
  return {
    name: "mewiki-local-research-library",
    configResolved(config) {
      root = config.root;
    },
    configureServer(server) {
      server.middlewares.use(handler());
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler());
    },
  };
}
