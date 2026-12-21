// Run with node --experimental-strip-types scripts/benchmark-library.mjs.
// This check never opens the configured library or binds a server to a fixed port.
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createServer } from "node:http";
import { ResearchLibraryStore } from "../server/researchLibraryStore.ts";
import { createResearchLibraryMiddleware } from "../server/researchLibraryPlugin.ts";
import {
  createResearchNote,
  createResearchNotebook,
} from "../src/domain/researchNotebook.ts";
import {
  createResearchLibraryFile,
  RESEARCH_LIBRARY_FILENAME,
  parseResearchLibraryFile,
} from "../src/state/researchLibraryFile.ts";
import { ResearchLibraryClient } from "../src/state/researchLibraryClient.ts";
import { ResearchLibraryController } from "../src/state/researchLibraryController.ts";

const base = path.resolve(".mewiki");
await mkdir(base, { recursive: true });
const root = await mkdtemp(path.join(base, "synthetic-sqlite-"));
const directory = path.join(root, "large");
const store = new ResearchLibraryStore({
  settingsFile: path.join(root, "settings.json"),
});
const handler = createResearchLibraryMiddleware(store);
const server = createServer(
  (req, res) => void handler(req, res, () => res.end()),
);
const bytes = (value) => Buffer.byteLength(JSON.stringify(value));
const measure = async (name, work) => {
  const start = performance.now();
  const result = await work();
  console.log(name, Math.round(performance.now() - start), "ms");
  return result;
};
try {
  const notes = Array.from({ length: 4096 }, (_, i) => ({
    ...createResearchNote("测试笔记 " + i),
    blocks: [
      {
        id: "p" + i,
        type: "paragraph",
        text:
          "分布式估计与误差传播。".repeat(565) +
          (i === 4095 ? "命中末篇" : String(i)),
      },
    ],
  }));
  const notebook = {
    ...createResearchNotebook(),
    view: "notes",
    activeNoteId: notes[0].id,
    notes,
  };
  await mkdir(directory);
  const file = await createResearchLibraryFile(notebook);
  const source = path.join(directory, RESEARCH_LIBRARY_FILENAME);
  await writeFile(source, JSON.stringify(file));
  await store.connect({
    directory,
    mode: "open",
    notebook: createResearchNotebook(),
  });
  assert.ok(bytes(file) > 64 * 1024 * 1024);
  console.log("notes", notes.length, "JSON bytes", bytes(file));
  await measure("upgrade and verify", () =>
    store.upgrade({ directory, baseRevision: file.revision }),
  );
  assert.equal(await readFile(source, "utf8"), JSON.stringify(file));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = "http://127.0.0.1:" + server.address().port;
  const requests = [];
  const client = new ResearchLibraryClient(async (input, init) => {
    const response = await fetch(url + input, init);
    const body = await response.arrayBuffer();
    requests.push({
      route: input,
      method: init.method,
      sent: Buffer.byteLength(init.body ?? ""),
      received: body.byteLength,
    });
    return new Response(body, {
      headers: response.headers,
      status: response.status,
    });
  });
  const controller = new ResearchLibraryController({
    client,
    state: createResearchNotebook(),
    cache: {
      write() {
        throw Error("unexpected full cache");
      },
      original: () => null,
    },
    autosave: { enabled: false, delayMs: 500 },
  });
  await measure("workspace", () => controller.initialize());
  assert.equal(controller.getSnapshot().status, "saved");
  assert.equal(requests.filter((r) => r.route.endsWith("/notes")).length, 1);
  assert.ok(
    requests.reduce((sum, r) => sum + r.received, 0) < bytes(file) / 10,
  );
  assert.deepEqual(
    await measure("search", () =>
      client.search({ ...controller.query(), text: "命中末篇" }),
    ),
    [notes.at(-1).id],
  );
  controller.setState((s) => ({
    ...s,
    notes: s.notes.map((note, i) =>
      i
        ? note
        : {
            ...note,
            blocks: [
              { ...note.blocks[0], text: "已更新" + note.blocks[0].text },
            ],
          },
    ),
  }));
  await measure("save", () => controller.flush());
  assert.ok(requests.at(-1).sent < 65536);
  console.table(requests);
  const expected = {
    ...notebook,
    notes: notes.map((note, i) =>
      i
        ? note
        : {
            ...note,
            blocks: [
              { ...note.blocks[0], text: "已更新" + note.blocks[0].text },
            ],
          },
    ),
  };
  const content = await measure("JSON backup", () => controller.exportBackup());
  const restored = await parseResearchLibraryFile(content);
  assert.deepEqual(restored.notebook, expected);
  await measure("JSON restore", () =>
    client.importBackup({ ...controller.query(), content }),
  );
  const response = await measure("ZIP preparation", () =>
    fetch(url + "/api/research-library/media/exports", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-webbench-request": "research-library",
      },
      body: JSON.stringify({
        directory,
        notebook: expected,
        format: "library",
      }),
    }),
  );
  const plan = await response.json();
  assert.equal(response.status, 200, plan.error);
  const archive = await fetch(
    url +
      "/api/research-library/media/exports/" +
      plan.id +
      "?" +
      new URLSearchParams({ directory }),
  );
  assert.equal(archive.status, 200);
  const upload = await measure("ZIP round trip", () =>
    fetch(
      url +
        "/api/research-library/media/import?" +
        new URLSearchParams({ directory }),
      {
        method: "POST",
        headers: {
          "content-type": "application/octet-stream",
          "x-webbench-request": "research-library",
        },
        duplex: "half",
        body: archive.body,
      },
    ),
  );
  const bundle = await upload.json();
  assert.equal(upload.status, 200, bundle.error);
  assert.deepEqual(
    (await parseResearchLibraryFile(bundle.content)).notebook,
    expected,
  );
  controller.dispose();
  console.log("All notes verified.");
} finally {
  server.closeAllConnections();
  server.close();
  if (
    path.dirname(root) === base &&
    path.basename(root).startsWith("synthetic-sqlite-")
  )
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
}
