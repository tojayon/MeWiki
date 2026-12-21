import { afterEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ResearchLibraryStore } from "./researchLibraryStore.ts";
import { createResearchLibraryMiddleware } from "./researchLibraryPlugin.ts";
import { createNotebookFixture } from "../src/domain/testUtils/notebook.ts";
import { createAiSession } from "../src/ai/session.ts";
import { identifyAiConversation } from "../src/ai/conversations.ts";

let server: Server | undefined;
let root = "";
afterEach(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
  }
  if (
    root &&
    path.dirname(root) === path.resolve(tmpdir()) &&
    path.basename(root).startsWith("webbench-api-test-")
  )
    await rm(root, { recursive: true, force: true });
});
async function start(existingRoot?: string) {
  root = existingRoot ?? await mkdtemp(path.join(tmpdir(), "webbench-api-test-"));
  const handler = createResearchLibraryMiddleware(
    new ResearchLibraryStore({
      settingsFile: path.join(root, "settings.json"),
    }),
  );
  server = createServer((request, response) => {
    void handler(request, response, () => {
      response.statusCode = 404;
      response.end();
    });
  });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  return `http://127.0.0.1:${typeof address === "object" ? address!.port : 0}/api/research-library`;
}
describe("local library HTTP boundary", () => {
  it("persists independent AI conversations across server restarts and rejects stale writes", async () => {
    let base = await start();
    const headers = { "Content-Type": "application/json", "X-WebBench-Request": "research-library" };
    const post = (url: string, value: object) => fetch(base + url, {
      method: "POST", headers, body: JSON.stringify(value),
    });
    const register = await post("/catalog", {
      name: "测试库", directory: path.join(root, "library"), mode: "create", notebook: createNotebookFixture(),
    });
    expect(register.status).toBe(200);
    const { id } = await register.json();
    const endpoint = (operation: string, libraryId = id) => "/ai-conversations?library=" + libraryId + "&operation=" + operation;
    const opened = await post(endpoint("open"), {});
    expect(opened.status).toBe(200);
    const { session, revision } = await opened.json();
    const current = { ...session, draft: "磁盘草稿" };
    const next = identifyAiConversation(createAiSession(id));
    expect((await post(endpoint("activate"), { current, revision, target: next })).status).toBe(200);
    expect((await post(endpoint("save"), { current, revision })).status).toBe(400);
    expect(await (await fetch(base + endpoint("list", "default"))).json()).toEqual([]);
    server!.closeAllConnections();
    await new Promise<void>(resolve => server!.close(() => resolve()));
    base = await start(root);
    const reopened = await (await post(endpoint("open"), {})).json();
    expect(reopened.session.conversationId).toBe(next.conversationId);
    expect(await (await fetch(base + endpoint("list"))).json()).toHaveLength(1);
    const restored = await (await post(endpoint("activate"), { current: reopened.session,
      revision: reopened.revision, target: session.conversationId })).json();
    expect(restored.session.draft).toBe("磁盘草稿");
  });
  it("serves the unconfigured state without storing browser data", async () => {
    const url = await start();
    const response = await fetch(url);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ directory: null, file: null });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
  it("limits reference reads to same-origin, explicitly selected content in the addressed library", async () => {
    const url = await start();
    const origin = new URL(url).origin;
    const headers = { "Content-Type":"application/json", "X-WebBench-Request":"research-library", origin };
    const directory = path.join(root, "only-this-library");
    const notebook = createNotebookFixture();
    const note = notebook.notes.find(note => note.id === "fixture-definition")!;
    note.blocks.push({id:"ignored",type:"paragraph",text:"other-private-text"});
    const first = await fetch(url+"/connect", {method:"POST",headers,body:JSON.stringify({directory,mode:"create",notebook})});
    expect(first.status).toBe(200);
    const revision = (await first.json()).file.revision;
    const address = {libraryId:"default",noteId:note.id,blockIds:[note.id+":text"]};
    const read = (target = address, from = origin) => fetch(url+"/selection",{method:"POST",headers:{...headers,origin:from},body:JSON.stringify(target)});
    const response = await read();
    expect(response.status).toBe(200);
    const projected = await response.json();
    expect(projected).toMatchObject(address);
    expect(projected.content).not.toContain("other-private-text");
    expect(JSON.stringify(projected)).not.toContain("only-this-library");
    expect((await read({...address,libraryId:"unknown"})).status).toBe(400);
    expect((await read({...address,blockIds:["absent"]})).status).toBe(400);
    expect((await read(address,"http://127.0.0.1:9999")).status).toBe(403);
    expect((await (await fetch(url)).json()).file.revision).toBe(revision);
  });
  it("stores custom bucket credentials behind the local API without returning them", async () => {
    const base = await start();
    const headers = { "Content-Type": "application/json", "X-WebBench-Request": "research-library" };
    const configuration = { endpoint: "https://objects.example.test", region: "us-east-1", bucket: "private-library",
      prefix: "mewiki/attachments", forcePathStyle: false, accessKeyId: "private-access", secretAccessKey: "private-secret" };
    const response = await fetch(base + "/object-storage", { method: "PUT", headers, body: JSON.stringify(configuration) });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ enabled: true, hasCredentials: true, bucket: configuration.bucket });
    const status = await fetch(base + "/object-storage");
    const visible = await status.text();
    expect(status.status).toBe(200);
    expect(visible).not.toContain(configuration.accessKeyId);
    expect(visible).not.toContain(configuration.secretAccessKey);
  });
  it("rejects cross-origin mutations and malformed requests before touching files", async () => {
    const url = await start();
    const headers = {
      "Content-Type": "application/json",
      "X-WebBench-Request": "research-library",
    };
    expect(
      (
        await fetch(url + "/inspect", {
          method: "POST",
          headers: { ...headers, Origin: "https://example.com" },
          body: "{}",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(url + "/inspect", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        })
      ).status,
    ).toBe(403);
    expect(
      (await fetch(url + "/inspect", { method: "POST", headers, body: "{" }))
        .status,
    ).toBe(400);
    expect(
      (
        await fetch(url + "/inspect", {
          method: "POST",
          headers,
          body: JSON.stringify({ directory: "relative" }),
        })
      ).status,
    ).toBe(400);
    expect(await (await fetch(url)).json()).toEqual({
      directory: null,
      file: null,
    });
  });
});
