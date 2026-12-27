import { openSettingsSection, closeSettingsPage } from "./helpers/settings.ts";
import { createNotebookFixture as createResearchNotebook } from "../src/domain/testUtils/notebook.ts";
import { expect, test, type Page } from "@playwright/test";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createResearchNote } from "../src/domain/researchNotebook.ts";
import { enableNotebookEditing, runNotebookAction } from "./helpers/researchNotebook.ts";
import { BlobReader, TextWriter, ZipReader } from "@zip.js/zip.js";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAACAAAAAYCAYAAACbU/80AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAN0lEQVRIie2WsQ0AAAjC+JqfeLKe4dKB3QSEpoNPxQOqBTOE+IZYRLWK5xjhHCOQVCSbUMpLDg7V2l2IkGDTEwAAAABJRU5ErkJggg==", "base64");
const settings = path.resolve(process.env.MEWIKI_RESEARCH_SETTINGS || ".mewiki/media-e2e-settings.json");
let root: string;
test.beforeEach(async ({ page }) => {
  await rm(settings, { force: true });
  root = await mkdtemp(path.join(tmpdir(), "webbench-media-e2e-"));
  const note = { ...createResearchNote("图片笔记"), id: "media-note", library: "research" as const };
  const state = { ...createResearchNotebook(), notes: [note], activeNoteId: note.id, view: "notes" as const };
  await page.addInitScript(state => { if (!localStorage.getItem("media-test-seeded")) { localStorage.setItem("mewiki:research-notebook", JSON.stringify(state)); localStorage.setItem("media-test-seeded", "1"); } }, state);
  await page.goto("/?page=research-notebook");
  await enableNotebookEditing(page.getByTestId("research-notebook"));
});
test.afterEach(async () => {
  await rm(settings, { force: true });
  if (path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith("webbench-media-e2e-")) await rm(root, { recursive: true, force: true });
});
async function insertImage(page: Page) {
  await page.getByRole("button", { name: "在笔记末尾插入", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "插入笔记内容" });
  await expect(picker.getByRole("group", { name: "媒体", exact: true })).toBeVisible();
  await picker.getByRole("button", { name: "图片", exact: true }).click();
  return page.locator(".research-media-block").last();
}
async function storage(page: Page) {
  await openSettingsSection(page, "storage");
  return page.getByTestId("research-library-storage");
}

test("shows live desktop backup progress until the download is saved", async ({ page }) => {
  await openSettingsSection(page, "backup");
  await page.evaluate(() => {
    document.documentElement.setAttribute("data-mewiki-backup-progress", "");
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (!this.download.endsWith(".zip")) return click.call(this);
      const id = new URL(this.href).pathname.split("/").at(-1);
      document.documentElement.dataset.testBackupId = id;
      window.dispatchEvent(new CustomEvent("mewiki-backup-download", { detail: { id, loaded: 1024, total: 4096, state: "writing" } }));
    };
  });
  const button = page.getByRole("button", { name: "导出含附件备份", exact: true });
  await button.click();
  const progress = page.getByRole("progressbar", { name: "备份导出进度" });
  await expect(progress).toHaveAttribute("value", "1024");
  await expect(progress).toHaveAttribute("max", "4096");
  await expect(button).toBeDisabled();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("mewiki-backup-download", {
    detail: { id: document.documentElement.dataset.testBackupId, state: "complete", loaded: 0, total: 0 },
  })));
  await expect(page.getByText("备份已保存。", { exact: true })).toBeVisible();
  await expect(progress).toBeHidden();
  await expect(button).toBeEnabled();
});
async function pasteImage(page: Page, selector: string, bytes = png, name = "clipboard.png", type = "image/png") {
  return page.evaluate(({ selector, bytes, name, type }) => {
    const transfer = new DataTransfer(); transfer.items.add(new File([new Uint8Array(bytes)], name, { type }));
    const event = new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true });
    document.querySelector(selector)!.dispatchEvent(event);
    return event.defaultPrevented;
  }, { selector, bytes: [...bytes], name, type });
}
async function migrate(page: Page, directory: string) {
  const dialog = await storage(page);
  await dialog.getByRole("textbox", { name: "本地保存路径", exact: true }).fill(directory);
  await dialog.getByRole("button", { name: "检查路径", exact: true }).click();
  await dialog.getByRole("button", { name: "迁移到此目录", exact: true }).click();
  await expect(dialog.getByText("本地自动保存已启用", { exact: true })).toBeVisible();
  await closeSettingsPage(page);
}
async function connect(page: Page, directory = path.join(root, "资料库")) {
  const dialog = await storage(page);
  await dialog.getByRole("textbox", { name: "本地保存路径", exact: true }).fill(directory);
  await dialog.getByRole("button", { name: "检查路径", exact: true }).click();
  await dialog.getByRole("button", { name: "迁移到此目录", exact: true }).click();
  await expect(dialog.getByText("本地自动保存已启用", { exact: true })).toBeVisible();
  return dialog;
}
test("saves selected images independently, renders them after reload, and keeps controls usable on a narrow screen", async ({ page }, testInfo) => {
  const block = await insertImage(page);
  await block.getByLabel("选择图片文件", { exact: true }).setInputFiles({ name: "moon.png", mimeType: "image/png", buffer: png });
  const image = block.locator(".research-media-visual img");
  await expect(image).toBeVisible();
  await block.getByRole("textbox", { name: "图片图注", exact: true }).click();
  const toolbar = block.locator(".research-media-toolbar");
  const imageBounds = (await image.boundingBox())!;
  let toolbarBounds = (await toolbar.boundingBox())!;
  const figureBounds = (await block.boundingBox())!;
  expect(figureBounds.x + figureBounds.width - imageBounds.x - imageBounds.width).toBeLessThan(2);
  expect(toolbarBounds.x).toBeGreaterThanOrEqual(imageBounds.x + imageBounds.width);
  expect(toolbarBounds.y).toBeLessThan(imageBounds.y + imageBounds.height / 2);
  await expect(toolbar).toHaveCSS("flex-direction", "column");
  await expect(toolbar).toHaveCSS("opacity", "1");
  await block.getByRole("button", { name: "图片左对齐", exact: true }).click();
  const deleteButton = block.locator("xpath=..").getByRole("button", { name: "删除笔记内容块", exact: true });
  await expect(deleteButton).toHaveCSS("opacity", "1");
  const deleteBounds = (await deleteButton.boundingBox())!;
  toolbarBounds = (await toolbar.boundingBox())!;
  expect(Math.abs(deleteBounds.x + deleteBounds.width / 2 - toolbarBounds.x - toolbarBounds.width / 2)).toBeLessThan(1);
  await block.getByRole("textbox", { name: "图片图注", exact: true }).fill("月面观测");
  await block.getByRole("button", { name: "图片设置", exact: true }).click();
  await block.getByRole("textbox", { name: "图片替代说明", exact: true }).fill("月面示意图");
  await block.getByRole("combobox", { name: "图片显示宽度", exact: true }).selectOption("75");
  await block.getByRole("button", { name: "图片右对齐", exact: true }).click();
  await page.reload();
  await expect(page.locator(".research-media-block").getByRole("img")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "图片图注", exact: true })).toHaveValue("月面观测");
  await page.setViewportSize({ width: 390, height: 844 });
  for (const name of ["收起文章大纲", "收起笔记左侧面板"]) {
    const toggle = page.getByRole("button", { name, exact: true });
    if (await toggle.isVisible()) await toggle.click();
  }
  await expect(page.locator(".research-media-block").getByRole("img")).toBeVisible();
  await expect(page.locator(".research-media-block").getByRole("img")).toHaveAttribute("alt", "月面示意图");
  await expect(page.getByRole("button", { name: "图片右对齐", exact: true })).toHaveAttribute("aria-pressed", "true");
  const bounds = (await page.locator(".research-media-block img").boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("research-media-mobile.png"), fullPage: true });
  await runNotebookAction(page.getByTestId("research-notebook"), "切换为只读模式");
  const readOnlyToolbar = page.locator(".research-media-block[data-media-kind='image'] .research-media-toolbar");
  await expect(readOnlyToolbar).toHaveCSS("flex-direction", "column");
  const zoomBounds = (await readOnlyToolbar.getByRole("button", { name: "放大图片", exact: true }).boundingBox())!;
  const downloadBounds = (await readOnlyToolbar.locator(".research-media-download").boundingBox())!;
  expect(Math.abs(zoomBounds.x + zoomBounds.width / 2 - downloadBounds.x - downloadBounds.width / 2)).toBeLessThan(1);
  expect(downloadBounds.y).toBeGreaterThan(zoomBounds.y);
  const readOnlyImage = page.locator(".research-media-block[data-media-kind='image'] .research-media-visual img");
  const readOnlyImageBounds = (await readOnlyImage.boundingBox())!;
  const readOnlyFigureBounds = (await page.locator(".research-media-block[data-media-kind='image']").boundingBox())!;
  expect(readOnlyFigureBounds.x + readOnlyFigureBounds.width - readOnlyImageBounds.x - readOnlyImageBounds.width).toBeLessThan(2);
});
test("migrates browser originals before binding the local library and exports a backup with attachments", async ({ page }) => {
  const block = await insertImage(page);
  await block.getByLabel("选择图片文件", { exact: true }).setInputFiles({ name: "moon.png", mimeType: "image/png", buffer: png });
  await expect(block.getByRole("img")).toBeVisible();
  const dialog = await storage(page);
  const directory = path.join(root, "资料库");
  await dialog.getByRole("textbox", { name: "本地保存路径", exact: true }).fill(directory);
  await dialog.getByRole("button", { name: "检查路径", exact: true }).click();
  await dialog.getByRole("button", { name: "迁移到此目录", exact: true }).click();
  await expect(dialog.getByText("本地自动保存已启用", { exact: true })).toBeVisible();
  expect((await readdir(path.join(directory, "assets"))).some(name => name.endsWith(".png"))).toBe(true);
  const downloadPromise = page.waitForEvent("download");
  await openSettingsSection(page, "backup");
  await dialog.getByRole("button", { name: "导出含附件备份", exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.zip$/);
  await openSettingsSection(page, "backup");
  await dialog.getByLabel("选择完整资料库备份").setInputFiles((await download.path())!);
  await expect(dialog.getByLabel("恢复预览")).toBeVisible();
  await dialog.getByRole("button", { name: "确认恢复此版本", exact: true }).click();
  await expect(dialog.getByText("已恢复资料库，原版本已保留。", { exact: true })).toBeVisible();
  await closeSettingsPage(page);
  await page.evaluate(async () => { await new Promise<void>((resolve, reject) => { const request = indexedDB.deleteDatabase("mewiki-research-media"); request.onsuccess = () => resolve(); request.onerror = () => reject(request.error); request.onblocked = () => resolve(); }); });
  await page.reload();
  await expect(page.locator(".research-media-block").getByRole("img")).toBeVisible();
  await page.screenshot({ path: "docs/evidence/research-media-desktop.png", fullPage: true });
  await migrate(page, path.join(root, "新目录"));
  await page.reload();
  await expect(page.locator(".research-media-block").getByRole("img")).toBeVisible();
});
const svg = Buffer.from('<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="128" height="64" viewBox="0 0 128 64"><title>采样信号</title><path d="M0 58 L40 8 L90 52 L128 4" fill="none" stroke="#136fe6" stroke-width="4"/></svg>');

test("renders an SVG image after reload and migration, preserving the original in downloads and Markdown ZIP", async ({ page }) => {
  const block = await insertImage(page);
  const input = block.getByLabel("选择图片文件", { exact: true });
  await expect(input).toHaveAttribute("accept", /(?:^|,)\s*(?:\.svg|image\/svg\+xml)(?:,|$)/i);
  await input.setInputFiles({ name: "signal.svg", mimeType: "image/svg+xml", buffer: svg });
  const image = block.locator(".research-media-visual img");
  const checkImage = async () => {
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  };
  await checkImage();
  await page.reload();
  await checkImage();
  const directory = path.join(root, "SVG 资料库");
  await migrate(page, directory);
  const file = (await readdir(path.join(directory, "assets"))).find(name => name.endsWith(".svg"));
  expect(file).toBeDefined();
  expect(await readFile(path.join(directory, "assets", file!))).toEqual(svg);
  await page.reload();
  await checkImage();
  await block.getByRole("button", { name: "查看图片预览", exact: true }).click();
  const preview = page.getByRole("dialog", { name: "图片预览", exact: true });
  await expect(preview.getByRole("img")).toBeVisible();
  const original = page.waitForEvent("download");
  await preview.getByRole("link", { name: "下载原件", exact: true }).click();
  const download = await original;
  expect(download.suggestedFilename()).toBe("signal.svg");
  expect(await readFile(await download.path())).toEqual(svg);
  await preview.press("Escape");
  await expect(preview).toHaveCount(0);
  const pending = page.waitForEvent("download");
  await runNotebookAction(page.getByTestId("research-notebook"), "导出 Markdown 与附件");
  const archive = await pending;
  const zip = new ZipReader(new BlobReader(new Blob([new Uint8Array(await readFile(await archive.path()))])));
  try {
    const entries = await zip.getEntries();
    const vector = entries.find(entry => entry.filename.endsWith(".svg"))!;
    expect(await vector.getData(new TextWriter())).toBe(svg.toString());
    const markdown = entries.find(entry => entry.filename.endsWith(".md"))!;
    const relative = path.posix.relative(path.posix.dirname(markdown.filename), vector.filename);
    expect(await markdown.getData(new TextWriter())).toContain("](" + relative + ")");
  } finally { await zip.close(); }
});

test("imports an SVG in the library and selects it from an image block", async ({ page }) => {
  await page.getByRole("tab", { name: "图片库", exact: true }).click();
  const library = page.getByRole("complementary", { name: "图片库", exact: true });
  const drawing = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 80">
    <defs><linearGradient id="g"><stop stop-color="blue"/><stop offset="1" stop-color="red"/></linearGradient>
    <clipPath id="clip"><circle cx="80" cy="40" r="36"/></clipPath><rect id="box" width="160" height="80"/></defs>
    <use href="#box" clip-path="url(#clip)" fill="url(#g)"/></svg>`);
  await library.getByLabel("导入图片文件").setInputFiles({ name: "gradient.svg", mimeType: "image/svg+xml", buffer: drawing });
  await expect(library.getByRole("button", { name: "预览图片 gradient.svg", exact: true }).locator("img")).toBeVisible();
  const block = await insertImage(page);
  await block.getByRole("button", { name: "从图片库选择", exact: true }).click();
  await page.getByRole("dialog", { name: "从图片库选择", exact: true }).getByRole("button", { name: "gradient.svg", exact: true }).click();
  const image = block.getByRole("img", { name: "gradient.svg" });
  const pixels = await image.evaluate(async (img: HTMLImageElement) => {
    await img.decode();
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d")!;
    context.drawImage(img, 0, 0, 160, 80);
    return [0, 60, 100].map(x => [...context.getImageData(x, 40, 1, 1).data]);
  });
  expect(pixels[0][3]).toBe(0);
  expect(pixels[1][2]).toBeGreaterThan(pixels[2][2]);
  expect(pixels[1][0]).toBeLessThan(pixels[2][0]);
});

test("pastes an SVG file into the note as an image block", async ({ page }) => {
  expect(await pasteImage(page, ".research-note-page", svg, "clipboard.svg", "image/svg+xml")).toBe(true);
  const block = page.locator('.research-media-block[data-media-kind="image"]');
  await expect(block).toHaveCount(1);
  await expect(block.getByRole("img")).toBeVisible();
  await expect(block.getByRole("link", { name: "下载图片原件" })).toHaveAttribute("download", "clipboard.svg");
});

test("renders an Illustrator-compatible file, preserves its .ai original, and exports both attachments", async ({ page }) => {
  const block = await insertImage(page);
  const illustratorPdf = await readFile(path.resolve("docs/wiki/assets/showcase-document.pdf"));
  await block.getByLabel("选择图片文件", { exact: true }).setInputFiles({ name: "model.ai", mimeType: "application/postscript", buffer: illustratorPdf });
  await expect(block.locator(".research-media-visual canvas")).toBeVisible();
  await expect(block.locator(".research-media-visual .research-pdf-viewport")).toHaveAttribute("aria-busy", "false");
  await expect(block.locator(".research-media-visual .research-pdf-controls")).toBeHidden();
  await expect(block.getByRole("link", { name: "下载图片原件" })).toHaveAttribute("download", "model.ai");
  await page.reload();
  await expect(page.locator(".research-media-block .research-media-visual canvas")).toBeVisible();
  const directory = path.join(root, "Illustrator 资料库");
  await migrate(page, directory);
  const assetNames = await readdir(path.join(directory, "assets"));
  expect(assetNames.some(name => name.endsWith(".ai"))).toBe(true);
  expect(assetNames.some(name => name.endsWith(".png"))).toBe(true);
  await page.reload();
  await expect(page.locator(".research-media-block .research-media-visual canvas")).toBeVisible();
  await block.getByRole("button", { name: "查看图片预览", exact: true }).click();
  const artwork = page.getByRole("dialog", { name: "图片预览", exact: true });
  await expect(artwork.locator(".research-pdf-sheet canvas")).toBeVisible();
  await expect(artwork.locator(".research-pdf-viewport")).toHaveAttribute("aria-busy", "false");
  await artwork.press("Escape");
  await expect(artwork).toHaveCount(0);
  const archivePromise = page.waitForEvent("download");
  await runNotebookAction(page.getByTestId("research-notebook"), "导出 Markdown 与附件");
  const download = await archivePromise;
  const archive = new ZipReader(new BlobReader(new Blob([new Uint8Array(await readFile((await download.path())!))])));
  try {
    const entries = await archive.getEntries();
    expect(entries.some(entry => entry.filename.endsWith(".ai"))).toBe(true);
    expect(entries.some(entry => entry.filename.endsWith(".png"))).toBe(true);
    const markdown = entries.find(entry => entry.filename.endsWith(".md"))!;
    const text = await markdown.getData(new TextWriter());
    expect(text).toMatch(/\.ai\)/);
    expect(text).toMatch(/\.png\)/);
  } finally { await archive.close(); }
});
test("accepts an online image reference without reading its bytes through browser fetch", async ({ page }) => {
  await page.route("https://media.example.test/moon.png", route => route.fulfill({ contentType: "image/png", body: png }));
  const block = await insertImage(page);
  await block.getByRole("textbox", { name: "图片网址", exact: true }).fill("https://media.example.test/moon.png");
  await block.getByRole("button", { name: "使用链接", exact: true }).click();
  await expect(block.getByRole("img")).toBeVisible();
  await expect(block.getByRole("img")).toHaveAttribute("src", "https://media.example.test/moon.png");
});
test("accepts pasted images in the note while leaving text input paste behavior alone", async ({ page }) => {
  await pasteImage(page, ".research-note-page");
  await expect(page.locator(".research-media-block")).toHaveCount(1);
  await expect(page.locator(".research-media-block").getByRole("img")).toBeVisible();
  await pasteImage(page, 'textarea[aria-label="图片图注"]');
  await expect(page.locator(".research-media-block")).toHaveCount(1);
});
test("accepts image paste from the media controls and keeps replacement local to that block", async ({ page }) => {
  const block = await insertImage(page);
  await pasteImage(page, ".research-media-file");
  await expect(block.getByRole("img")).toBeVisible();
  const original = await page.evaluate(() => JSON.parse(localStorage.getItem("mewiki:research-notebook")!).notes[0].blocks.at(-1).source.assetId);
  await pasteImage(page, ".research-media-open", Buffer.concat([png, Buffer.from([1])]));
  await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem("mewiki:research-notebook")!).notes[0].blocks.at(-1).source.assetId)).not.toBe(original);
  await expect(block.getByRole("img")).toBeVisible();
  await expect(page.locator(".research-media-block")).toHaveCount(1);
});
test("inserts multiple selected images in order while sharing identical originals", async ({ page }) => {
  const block = await insertImage(page);
  await block.getByLabel("选择图片文件", { exact: true }).setInputFiles([
    { name: "first.png", mimeType: "image/png", buffer: png },
    { name: "second.png", mimeType: "image/png", buffer: png },
    { name: "third.png", mimeType: "image/png", buffer: png },
  ]);
  await expect(page.locator(".research-media-block")).toHaveCount(3);
  await expect(page.locator(".research-media-block img").nth(0)).toHaveAttribute("alt", "first.png");
  await expect(page.locator(".research-media-block img").nth(1)).toHaveAttribute("alt", "second.png");
  await expect(page.locator(".research-media-block img").nth(2)).toHaveAttribute("alt", "third.png");
  expect(await page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => { const request = indexedDB.open("mewiki-research-media", 1); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    return await new Promise<number>(resolve => { const request = database.transaction("assets").objectStore("assets").count(); request.onsuccess = () => { const count = request.result; database.close(); resolve(count); }; });
  })).toBe(1);
});
test("does not attach a delayed upload to a note selected after import started", async ({ page }) => {
  await migrate(page, path.join(root, "资料库"));
  const block = await insertImage(page);
  let release!: () => void;
  let reached!: () => void;
  let finished!: () => void;
  const ready = new Promise<void>(resolve => { reached = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const done = new Promise<void>(resolve => { finished = resolve; });
  await page.route("**/api/research-library/media/uploads/*/complete", async route => {
    try {
      const response = await route.fetch();
      reached();
      await gate;
      await route.fulfill({ response }).catch(() => {});
    } finally { finished(); }
  });
  await block.getByLabel("选择图片文件", { exact: true }).setInputFiles({ name: "delayed.png", mimeType: "image/png", buffer: png });
  await ready;
  try {
    await page.getByRole("button", { name: "新建笔记", exact: true }).click();
    await page.getByLabel("笔记标题", { exact: true }).fill("导入期间切换的笔记");
  } finally { release(); }
  await done;
  await expect(page.locator(".research-media-block")).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("mewiki:research-notebook")!).notes.find((note: { id: string }) => note.id === "media-note").blocks.some((item: { source?: unknown }) => item.source))).toBe(false);
});
test("exports browser originals through a temporary file and restores them into an independent local library", async ({ page, browser }) => {
  const block = await insertImage(page);
  await block.getByLabel("选择图片文件", { exact: true }).setInputFiles({ name: "portable.png", mimeType: "image/png", buffer: png });
  await expect(block.getByRole("img")).toBeVisible();
  const dialog = await storage(page);
  const downloading = page.waitForEvent("download");
  await openSettingsSection(page, "backup");
  await dialog.getByRole("button", { name: "导出含附件备份", exact: true }).click();
  const download = await downloading;
  const backup = (await download.path())!;
  expect(await page.evaluate(async () => {
    const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle("mewiki-research-exports");
    for await (const name of (directory as FileSystemDirectoryHandle & { keys(): AsyncIterable<string> }).keys()) if (name.startsWith("archive-")) return true;
    return false;
  })).toBe(true);
  const clean = await browser.newContext();
  try {
    const target = await clean.newPage();
    await target.goto(page.url());
    await migrate(target, path.join(root, "独立资料库"));
    const restore = await storage(target);
    await openSettingsSection(target, "backup");
    await restore.getByLabel("选择完整资料库备份").setInputFiles(backup);
    await expect(restore.getByLabel("恢复预览")).toBeVisible();
    await restore.getByRole("button", { name: "确认恢复此版本", exact: true }).click();
    await expect(restore.getByText("已恢复资料库，原版本已保留。", { exact: true })).toBeVisible();
    await closeSettingsPage(target);
    await expect(target.locator(".research-media-block").getByRole("img")).toBeVisible();
  } finally { await clean.close(); }
});

test("exports browser originals through a temporary file and restores that ZIP into a local library", async ({ page }) => {
  const block = await insertImage(page);
  await block.getByLabel("选择图片文件", { exact: true }).setInputFiles({ name: "wrong-extension.jpeg", mimeType: "image/png", buffer: png });
  await expect(block.getByRole("img")).toBeVisible();
  await block.getByRole("textbox", { name: "图片图注", exact: true }).fill("浏览器附件备份");
  const dialog = await storage(page);
  const pending = page.waitForEvent("download");
  await openSettingsSection(page, "backup");
  await dialog.getByRole("button", { name: "导出含附件备份", exact: true }).click();
  const download = await pending;
  expect(await download.failure()).toBeNull();
  expect(await page.evaluate(async () => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("mewiki-research-exports");
    const names: string[] = [];
    for await (const name of folder.keys()) names.push(name);
    return names.some(name => /^archive-[a-f0-9-]+\.zip$/.test(name));
  })).toBe(true);
  const directory = path.join(root, "browser-restore");
  await openSettingsSection(page, "storage");
  await dialog.getByRole("textbox", { name: "本地保存路径", exact: true }).fill(directory);
  await dialog.getByRole("button", { name: "检查路径", exact: true }).click();
  await dialog.getByRole("button", { name: "迁移到此目录", exact: true }).click();
  await expect(dialog.getByText("本地自动保存已启用", { exact: true })).toBeVisible();
  const id = await page.evaluate(() => JSON.parse(localStorage.getItem("mewiki:research-notebook")!).notes[0].blocks[0].source.assetId as string);
  const assetPath = `/api/research-library/media/assets/${id}?${new URLSearchParams({ directory })}`;
  const migratedAsset = await (await page.request.get(assetPath)).json();
  expect(migratedAsset.preview, `preview after browser migration: ${JSON.stringify(migratedAsset)}`).toBeTruthy();
  await openSettingsSection(page, "backup");
  await dialog.getByLabel("选择完整资料库备份").setInputFiles((await download.path())!);
  await expect(dialog.getByLabel("恢复预览")).toBeVisible();
  expect((await (await page.request.get(assetPath)).json()).preview, "preview after ZIP import").toBeTruthy();
  await dialog.getByRole("button", { name: "确认恢复此版本", exact: true }).click();
  await expect(dialog.getByText("已恢复资料库，原版本已保留。", { exact: true })).toBeVisible();
  await closeSettingsPage(page);
  await expect(block.getByRole("img")).toBeVisible();
  await expect(block.getByRole("textbox", { name: "图片图注", exact: true })).toHaveValue("浏览器附件备份");
});

test("keeps reused originals intact and retains empty image blocks when the file picker is cancelled", async ({ page }) => {
  const inserted = await insertImage(page);
  await inserted.getByLabel("选择图片文件", { exact: true }).setInputFiles([
    { name: "shared.png", mimeType: "image/png", buffer: png },
    { name: "shared-copy.png", mimeType: "image/png", buffer: png },
  ]);
  const blocks = page.locator(".research-media-block"), first = blocks.nth(0), second = blocks.nth(1);
  await expect(blocks).toHaveCount(2);
  await expect(first.getByRole("img")).toBeVisible(); await expect(second.getByRole("img")).toBeVisible();
  const oldSrc = await first.getByRole("img").getAttribute("src");
  const sharedSrc = await second.getByRole("img").getAttribute("src");
  const replaceButton = first.getByRole("button", { name: "替换图片", exact: true });
  await replaceButton.focus();
  await replaceButton.click();
  await first.getByLabel("选择图片文件", { exact: true }).setInputFiles({ name: "broken.png", mimeType: "image/png", buffer: Buffer.from("not an image") });
  await expect(first.getByRole("alert")).toContainText("文件内容不是受支持的图片");
  await expect(first.getByRole("img")).toHaveAttribute("src", oldSrc!);
  await first.getByLabel("选择图片文件", { exact: true }).setInputFiles({ name: "new.png", mimeType: "image/png", buffer: Buffer.concat([png, Buffer.from("replacement")]) });
  await expect(first.getByRole("img")).not.toHaveAttribute("src", oldSrc!);
  await expect(second.getByRole("img")).toHaveAttribute("src", sharedSrc!);
  const empty = await insertImage(page);
  await empty.getByLabel("选择图片文件", { exact: true }).dispatchEvent("cancel");
  await expect(blocks).toHaveCount(3);
  await page.reload();
  await expect(blocks).toHaveCount(3);
  await expect(blocks.locator("img")).toHaveCount(2);
  await expect(second.getByRole("img")).toBeVisible();
});

test("picks or drags library images into an existing image block and drags them into note content", async ({ page }) => {
  await page.getByRole("tab", { name: "图片库", exact: true }).click();
  const library = page.getByRole("complementary", { name: "图片库", exact: true });
  await library.getByLabel("导入图片文件").setInputFiles({ name: "moon.png", mimeType: "image/png", buffer: png });
  const thumbnail = library.getByRole("button", { name: "预览图片 moon.png", exact: true });
  await expect(thumbnail).toBeVisible();

  const first = await insertImage(page);
  await first.getByRole("button", { name: "从图片库选择", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "从图片库选择", exact: true });
  await picker.getByRole("searchbox", { name: "搜索图片" }).fill("moon");
  await picker.getByRole("button", { name: "moon.png", exact: true }).click();
  await expect(first.getByRole("img", { name: "moon.png" })).toBeVisible();

  const empty = await insertImage(page);
  await thumbnail.dragTo(empty.locator(".research-media-importer"));
  const images = page.locator(".research-note-page .research-media-block");
  await expect(images).toHaveCount(2);
  await expect(empty.getByRole("img", { name: "moon.png" })).toBeVisible();

  await thumbnail.dragTo(page.locator(".research-note-insert-tail"));
  await expect(images).toHaveCount(3);
  const sources = await page.evaluate(() => JSON.parse(localStorage.getItem("mewiki:research-notebook")!).notes[0].blocks.map(block => block.source?.assetId));
  expect(sources).toHaveLength(3);
  expect(sources[0]).toMatch(/^[a-f0-9]{64}$/);
  expect(new Set(sources).size).toBe(1);
});

test("routes image paste from media controls and body editors while leaving formula paste alone", async ({ page }) => {
  const block = await insertImage(page);
  await block.getByLabel("选择图片文件", { exact: true }).setInputFiles({ name: "start.png", mimeType: "image/png", buffer: png });
  await expect(block.getByRole("img")).toBeVisible();
  expect(await pasteImage(page, '.research-media-open')).toBe(true);
  await expect(page.locator(".research-media-block")).toHaveCount(1);
  await page.getByRole("button", { name: "在笔记末尾插入", exact: true }).click();
  await page.getByRole("dialog", { name: "插入笔记内容" }).getByRole("button", { name: "段落", exact: true }).click();
  const paragraph = page.getByRole("textbox", { name: "笔记段落", exact: true });
  await paragraph.click();
  expect(await pasteImage(page, '.research-text-source [contenteditable="true"]')).toBe(true);
  await expect(page.locator(".research-media-block")).toHaveCount(2);
  await page.getByRole("button", { name: "在笔记末尾插入", exact: true }).click();
  await page.getByRole("dialog", { name: "插入笔记内容" }).getByRole("button", { name: "公式", exact: true }).click();
  const formula = page.locator(".research-formula-composer");
  await expect(formula).toBeVisible();
  expect(await pasteImage(page, ".research-formula-composer")).toBe(false);
  await expect(page.locator(".research-media-block")).toHaveCount(2);
});

test("pastes into an empty nested tab, accepts file drop, and renders the image in reading mode", async ({ page }) => {
  await page.getByRole("button", { name: "在笔记末尾插入", exact: true }).click();
  await page.getByRole("dialog", { name: "插入笔记内容" }).getByRole("button", { name: "标签页", exact: true }).click();
  const tabs = page.getByRole("group", { name: "标签页", exact: true });
  await tabs.getByRole("button", { name: "添加标签", exact: true }).click();
  expect(await pasteImage(page, ".research-example-body")).toBe(true);
  await expect(tabs.locator(".research-media-block img")).toHaveCount(1);
  const body = tabs.locator(".research-example-body");
  await body.evaluate((element, bytes) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], "dropped.png", { type: "image/png" }));
    element.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
  }, [...png]);
  await expect(tabs.locator(".research-media-block img")).toHaveCount(2);
  await page.getByRole("button", { name: "切换为只读模式", exact: true }).click();
  await expect(tabs.locator(".research-media-block img")).toHaveCount(2);
  await expect(tabs.getByRole("textbox", { name: "图片图注", exact: true })).toHaveCount(0);
  await page.reload();
  await expect(tabs.locator(".research-media-block img")).toHaveCount(2);
});

async function storedMediaIds(page:Page) {
  await page.keyboard.press("Control+s");
  await expect(page.getByTestId("research-library-save-status")).toHaveAttribute("data-save-status","saved");
  const response=await page.request.get("/api/research-library");
  expect(response.ok()).toBe(true);
  const {file}=await response.json();
  return file.notebook.notes.find((note:{id:string})=>note.id==="media-note").blocks
    .map((block:{source?:{assetId?:string}})=>block.source?.assetId);
}

test("pauses a remote download, resumes it, and keeps the saved image available offline", async ({ page }) => {
  await connect(page);
  await closeSettingsPage(page);
  const local = await insertImage(page);
  await local.getByLabel("选择图片文件", { exact: true }).setInputFiles({ name: "offline.png", mimeType: "image/png", buffer: png });
  await expect(local.getByRole("img")).toBeVisible();
  const [assetId] = await storedMediaIds(page);
  const directory = path.join(root, "资料库");
  const metadata = await page.request.get(`/api/research-library/media/assets/${assetId}?${new URLSearchParams({ directory })}`);
  const asset: unknown = await metadata.json();
  let attempts = 0, paused = false;
  await page.route("**/api/research-library/media/remote", async route => {
    attempts++;
    await route.fulfill({ json: { id: "remote-ui-test", status: attempts === 1 ? "downloading" : "complete", bytes: png.length, total: png.length, ...(attempts > 1 ? { asset } : {}) } });
  });
  await page.route("**/api/research-library/media/remote/remote-ui-test?**", route => route.fulfill({ json: { id: "remote-ui-test", status: "downloading", bytes: 32, total: png.length } }));
  await page.route("**/api/research-library/media/remote/remote-ui-test/pause", route => { paused = true; return route.fulfill({ json: { id: "remote-ui-test", status: "paused", bytes: 32 } }); });
  await page.route("https://media.example.test/remote.png", route => route.fulfill({ contentType: "image/png", body: png }));
  const remote = await insertImage(page);
  await remote.getByRole("textbox", { name: "图片网址", exact: true }).fill("https://media.example.test/remote.png");
  await remote.getByRole("button", { name: "使用链接", exact: true }).click();
  await remote.getByRole("button", { name: "下载并保存图片", exact: true }).click();
  await expect(remote.getByRole("progressbar")).toBeVisible();
  await remote.getByRole("button", { name: "暂停图片导入", exact: true }).click();
  await expect.poll(() => paused).toBe(true);
  await expect(remote).toHaveAttribute("data-media-source", "url");
  await expect(remote.getByRole("alert")).toContainText("暂停");
  await remote.getByRole("button", { name: "下载并保存图片", exact: true }).click();
  await expect(remote).toHaveAttribute("data-media-source", "asset");
  await page.unroute("https://media.example.test/remote.png");
  await page.route("https://media.example.test/remote.png", route => route.abort());
  await page.reload();
  await expect(page.locator(".research-media-block img")).toHaveCount(2);
  await expect(page.locator(".research-media-block img").last()).toBeVisible();
});

test("reassociates a missing original and refreshes all blocks sharing it without reloading", async ({ page }) => {
  await migrate(page, path.join(root, "资料库"));
  const initial = await insertImage(page);
  await initial.getByLabel("选择图片文件", { exact: true }).setInputFiles([
    { name: "recover.png", mimeType: "image/png", buffer: png },
    { name: "shared.png", mimeType: "image/png", buffer: png },
  ]);
  await expect(page.locator(".research-media-block img")).toHaveCount(2);
  const [id] = await storedMediaIds(page);
  expect(id).toMatch(/^[a-f0-9]{64}$/);
  await rm(path.join(root, "资料库", "assets", id + ".png"));
  await rm(path.join(root, "资料库", "assets", id + ".preview.webp"), { force: true });
  await page.reload();
  const first = page.locator(".research-media-block").first();
  await expect(first.getByRole("button", { name: "重新关联", exact: true })).toBeVisible();
  await first.getByRole("button", { name: "重新关联", exact: true }).click();
  await first.getByLabel("选择图片文件", { exact: true }).setInputFiles({ name: "recover.png", mimeType: "image/png", buffer: png });
  await expect(page.locator(".research-media-block img")).toHaveCount(2);
  await expect.poll(async () => page.locator(".research-media-block img").evaluateAll(images => images.every(image => (image as HTMLImageElement).naturalWidth > 0))).toBe(true);
  expect(await storedMediaIds(page)).toEqual([id, id]);
});
