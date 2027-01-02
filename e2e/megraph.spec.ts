import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { parseGraph } from "megraph/core";
import { createNotebookFixture } from "../src/domain/testUtils/notebook.ts";
import { defaultCalloutAppearance } from "../src/domain/researchCallout.ts";
import { createResearchNote } from "../src/domain/researchNotebook.ts";
import { runNotebookAction } from "./helpers/researchNotebook.ts";

const button = (root: Page | Locator, name: string) => root.getByRole("button", { name, exact: true });
const sample = path.resolve("src/components/sampling.megraph");

test.beforeEach(async ({ page }) => {
  const settings = path.resolve(process.env.MEWIKI_RESEARCH_SETTINGS || ".mewiki/media-e2e-settings.json");
  await rm(settings, { force: true });
  const note = { ...createResearchNote("白板验收"), id: "board-note", library: "research" as const };
  const source = { ...createResearchNote("采样推导"), id: "sample-source", library: "research" as const };
  source.blocks = [
    { type: "callout", id: "theorem", title: "定理", text: "", appearance: { ...defaultCalloutAppearance }, blocks: [
      { type: "paragraph", id: "condition", text: "采纳包龄等于两段等待时间之和。" },
      { type: "formula", id: "equation", tex: "a_n-s=(t_k-s)+(a_n-t_k)", caption: "包龄分解",
        derivationReferences: [{ sourceNoteId: "sample-source", title: "时序关系", blockIds: ["basis"] }] },
    ] },
    { type: "dataset", id: "table", title: "采样记录", columns: ["时刻", "取值"], rows: [["采纳", "17"]] },
    { type: "paragraph", id: "basis", text: "已知 s ≤ tₖ ≤ aₙ。" },
    { type: "paragraph", id: "unrelated", text: "未选中的其他内容" },
  ];
  const state = { ...createNotebookFixture(), notes: [note, source], activeNoteId: note.id, view: "notes" as const };
  await page.addInitScript(seed => {
    if (localStorage.getItem("megraph-seeded")) return;
    localStorage.setItem("mewiki:research-notebook", JSON.stringify(seed));
    localStorage.setItem("megraph-seeded", "1");
  }, state);
  await page.goto("/?page=research-notebook");
  // This desktop fixture exposes the edit toggle directly. A slow initial load can
  // outlive the shared overflow-menu fallback even when its click already landed.
  const panel = page.getByTestId("research-notebook");
  await button(panel, "切换为编辑模式").click();
  await expect(panel.getByLabel("笔记标题", { exact: true })).toBeEditable();
});

async function insert(page: Page, name = "MeGraph 白板") {
  await button(page, "在笔记末尾插入").click();
  await button(page.getByRole("dialog", { name: "插入笔记内容" }), name).click();
  return page.locator(".research-diagram-block").last();
}

async function download(page: Page, block: Locator, name: string) {
  const wait = page.waitForEvent("download");
  await button(block, name).click();
  const file = await wait;
  return readFile((await file.path())!, "utf8");
}

test("MeGraph loads a sampling graph, edits native cards, exports and reopens read-only", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const block = await insert(page);
  await button(block, "绘制或导入白板").click();
  const dialog = page.getByRole("dialog", { name: "MeGraph 白板" });
  await button(dialog, "载入采样流程图").click();
  const nodes = dialog.locator(".react-flow__node");
  await expect(nodes).toHaveCount(5);
  await expect(dialog.locator(".react-flow__edge")).toHaveCount(5);
  await button(dialog, "自动排列").click();
  await page.screenshot({ path: info.outputPath("sampling.png") });
  await button(dialog, "插入觅维公式卡片").click();
  await expect(nodes).toHaveCount(6);
  await dialog.getByLabel("白板公式源码").fill("t_{k} - s");
  await expect(dialog.locator(".research-graph-formula .katex")).toBeVisible();
  await dialog.getByLabel("白板名称").fill("采样验收");
  await button(dialog, "保存到笔记").click();
  await expect(dialog).toHaveCount(0);
  const preview = block.locator(".research-diagram-preview svg");
  await expect(preview).toContainText("采纳包龄");
  await expect(preview).toContainText("觅维公式");
  const value = parseGraph(await download(page, block, "下载 .megraph"));
  expect(value.title).toBe("采样验收");
  expect(value.nodes[5].y).toBeGreaterThan(value.nodes[2].y + 100);
  expect(value.nodes[5].extension?.payload).toEqual({ tex: "t_{k} - s" });
  expect(value.nodes[5].extension?.summary).toBe("$t_{k} - s$");
  await expect(preview.locator("[data-formula] path").first()).toBeVisible();
  expect(value.nodes.slice(0, 5).map(n => n.label)).toEqual(["采样 s", "调度 tₖ", "采纳 aₙ", "评价 t", "下次采纳"]);
  expect(value.edges.map(e => e.label)).toEqual(["调度时包龄", "剩余等待时间", "已保持时长", "", "采纳包龄"]);
  expect(value.edges[4].dashed).toBe(true);
  const svg = await download(page, block, "导出绘图 SVG");
  expect(svg).toContain("采纳包龄");
  expect(svg).toContain('data-formula="true"');
  expect(svg).not.toMatch(/foreignObject|<image|<script|payload|mewiki.formula.v1|\$/);
  await runNotebookAction(page.getByTestId("research-notebook"), "切换为只读模式");
  await page.reload();
  await expect(preview).toContainText("采纳包龄");
  await page.screenshot({ path: info.outputPath("note.png") });
  await expect(button(block, "编辑白板")).toHaveCount(0);
  await button(block, "查看白板预览").click();
  await expect(dialog.locator(".research-graph-formula .katex")).toBeVisible();
  await expect(dialog.getByLabel("白板公式源码")).toHaveCount(0);
  await expect(button(dialog, "保存到笔记")).toHaveCount(0);
  await button(dialog, "关闭白板").click();
  expect(errors).toEqual([]);
});

test("MeGraph validates imports, cancels drafts and preserves dormant Mermaid and drawing modes", async ({ page }) => {
  const block = await insert(page, "绘图与流程图");
  const source = block.getByLabel("流程图源码", { exact: true });
  const switchTo = async (name: string) => {
    await button(block, "绘图类型").click();
    await block.getByRole("menuitemradio", { name, exact: true }).click();
  };
  await source.fill("flowchart LR\nA[原稿] --> B[未变]");
  await switchTo("MeGraph 白板");
  await button(block, "编辑白板").click();
  const dialog = page.getByRole("dialog", { name: "MeGraph 白板" });
  const file = dialog.locator('input[type="file"]');
  await file.setInputFiles({ name: "bad.megraph", mimeType: "application/json", buffer: Buffer.from("{") });
  await expect(dialog.getByRole("alert")).toContainText("无法读取白板");
  await file.setInputFiles(sample);
  await expect(dialog.locator(".react-flow__node")).toHaveCount(5);
  await button(dialog, "取消编辑").click();
  await button(dialog, "放弃修改").click();
  await expect(button(block, "绘制或导入白板")).toBeVisible();
  await button(block, "编辑白板").click();
  await file.setInputFiles(sample);
  await expect(dialog.locator(".react-flow__node")).toHaveCount(5);
  await dialog.getByLabel("白板名称").press("Control+s");
  await expect(block.locator(".research-diagram-preview")).toContainText("已保持时长");
  await switchTo("草图");
  await expect(block.locator(".research-drawing-surface")).toBeVisible();
  await switchTo("流程图");
  await expect(source).toHaveValue("flowchart LR\nA[原稿] --> B[未变]");
  await switchTo("MeGraph 白板");
  await expect(block.locator(".research-diagram-preview")).toContainText("已保持时长");
  await button(block, "编辑白板").click();
  await button(dialog, "载入采样流程图").click();
  await expect(dialog.getByRole("alert")).toContainText("替换当前草稿");
  await button(dialog, "取消").click();
  await button(dialog, "取消编辑").click();
  await expect(dialog).toHaveCount(0);
});

test("MeGraph creates, moves and edits a node with the mouse and keeps undo local", async ({ page }) => {
  const block = await insert(page);
  await button(block, "编辑白板").click();
  const dialog = page.getByRole("dialog", { name: "MeGraph 白板" });
  await button(dialog, "矩形").click();
  await dialog.locator(".react-flow__pane").click({ position: { x: 350, y: 360 } });
  const editor = dialog.getByLabel("编辑内容");
  await editor.fill("初始节点");
  await editor.press("Enter");
  const node = dialog.locator(".react-flow__node").first();
  await expect(node).toContainText("初始节点");
  const bounds = (await node.boundingBox())!;
  await page.mouse.move(bounds.x + 28, bounds.y + 22);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 125, bounds.y + 85, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => (await node.boundingBox())!.x).toBeGreaterThan(bounds.x + 60);
  await node.dblclick();
  await editor.fill("改名节点");
  await editor.press("Enter");
  await button(dialog, "撤销").click();
  await expect(node).toContainText("初始节点");
  await button(dialog, "重做").click();
  await expect(node).toContainText("改名节点");
  await button(dialog, "保存到笔记").click();
  await expect(block.locator(".research-diagram-preview")).toContainText("改名节点");
  await button(block, "编辑白板").click();
  await button(dialog, "更多图形").click();
  await button(dialog, "Markdown 卡片").click();
  await dialog.locator(".react-flow__pane").click({ position: { x: 320, y: 305 } });
  const markdown = dialog.getByLabel("Markdown 正文");
  await markdown.fill("## 研究假设\n**采样** $s$");
  await markdown.press("Control+s");
  await expect(markdown).toHaveValue("## 研究假设\n**采样** $s$");
  await markdown.press("Control+Enter");
  await expect(markdown).toHaveCount(0);
  await node.dblclick();
  await editor.fill("快捷键保存");
  await editor.press("Control+s");
  await expect(dialog).toHaveCount(0);
  const saved = parseGraph(await download(page, block, "下载 .megraph"));
  expect(saved.nodes[0].label).toBe("快捷键保存");
  expect(saved.nodes[1].label).toContain("**采样** $s$");
});

async function selectGraphBlocks(page: Page, link = false) {
  const board = page.getByRole("dialog", { name: "MeGraph 白板" });
  await button(board, "引用笔记内容").click();
  const picker = page.getByTestId("graph-reference-picker");
  await picker.getByLabel("搜索来源笔记").fill("采样推导");
  await picker.locator(".research-note-item").filter({ hasText: "采样推导" }).first().click();
  if (link) await picker.getByLabel("仅链接").check();
  for (const id of ["theorem", "table"]) await picker.locator('[data-selection-block-id="' + id + '"] input[type=checkbox]').first().check();
  await picker.getByLabel("搜索来源笔记").press("Control+s");
  await expect(picker).toBeVisible();
  await button(picker, link ? "插入链接" : "插入引用").click();
  await expect(picker).toHaveCount(0);
  return board;
}

test("原生笔记卡片保留定理、公式、表格和推导依据，核对后按需更新", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const block = await insert(page);
  await button(block, "编辑白板").click();
  const board = await selectGraphBlocks(page);
  const card = board.locator(".research-graph-reference");
  await expect(card).toContainText("两段等待时间");
  await expect(card.locator(".katex").first()).toBeVisible();
  await expect(card).toContainText("17");
  await button(card, "核对来源").click();
  const reader = page.getByTestId("graph-reference-reader");
  await expect(reader).toContainText("固定版与当前原文一致");
  await reader.locator(".reference-basis > summary").click();
  await expect(reader).toContainText("已知 s");
  await expect(button(reader, "更新引用")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(reader).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("note-reference.png") });
  await button(board, "保存到笔记").click();
  const raw = await download(page, block, "下载 .megraph");
  expect(raw).not.toContain("未选中的其他内容");
  const first = parseGraph(raw);
  expect(first.nodes[0].extension?.payload).toMatchObject({ kind: "content", selection: { noteId: "sample-source", blockIds: ["theorem", "table"] } });
  const svg = await download(page, block, "导出绘图 SVG");
  expect(svg).not.toMatch(/未选中的其他内容|sample-source|digest|payload|foreignObject/);
  await page.evaluate(() => {
    const key = "mewiki:research-notebook";
    const data = JSON.parse(localStorage.getItem(key)!);
    const source = data.notes.find((note: { id: string }) => note.id === "sample-source");
    source.blocks[0].blocks[0].text = "采纳包龄按新口径计算。";
    localStorage.setItem(key, JSON.stringify(data));
  });
  await page.reload();
  const panel = page.getByTestId("research-notebook");
  await expect(block.locator(".research-diagram-preview")).toBeVisible();
  if (!await button(block, "编辑白板").count()) await button(panel, "切换为编辑模式").click();
  await button(block, "编辑白板").click();
  await expect(card).toContainText("两段等待时间");
  await button(card, "核对来源").click();
  await expect(reader).toContainText("新口径");
  await expect(reader).toContainText("两段等待时间");
  await page.screenshot({ path: info.outputPath("reference-compare.png") });
  await button(reader, "更新引用").click();
  await expect(card).toContainText("新口径");
  await button(board, "撤销").click();
  await expect(card).toContainText("两段等待时间");
  await button(board, "重做").click();
  await expect(card).toContainText("新口径");
  await button(card, "打开原文").click();
  const original = page.getByTestId("graph-reference-source");
  await expect(original).toContainText("新口径");
  await expect(original).not.toContainText("未选中的其他内容");
  await button(original, "查看整篇笔记").click();
  await expect(original).toContainText("未选中的其他内容");
  await button(original, "返回引用位置").click();
  await expect(original).not.toContainText("未选中的其他内容");
  await page.keyboard.press("Escape");
  await expect(original).toHaveCount(0);
  await button(board, "保存到笔记").click();
  const saved = parseGraph(await download(page, block, "下载 .megraph"));
  expect({ ...saved.nodes[0], extension: first.nodes[0].extension }).toEqual(first.nodes[0]);
  await runNotebookAction(panel, "切换为只读模式");
  await button(block, "查看白板预览").click();
  await expect(card).toContainText("新口径");
  await expect(button(card, "重新选取")).toHaveCount(0);
  await button(card, "展开阅读").click();
  await expect(reader).toContainText("新口径");
  await expect(button(reader, "更新引用")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("仅链接一次插入多块，不复制正文，一步撤销和重做", async ({ page }) => {
  const block = await insert(page);
  await button(block, "编辑白板").click();
  const board = await selectGraphBlocks(page, true);
  const cards = board.locator(".research-graph-reference");
  await expect(cards).toHaveCount(2);
  await button(board, "撤销").click();
  await expect(cards).toHaveCount(0);
  await button(board, "重做").click();
  await expect(cards).toHaveCount(2);
  const raw = await download(page, board, "下载 .megraph");
  expect(raw).not.toMatch(/两段等待时间|已知 s|包龄分解|digest/);
  expect(parseGraph(raw).nodes.map(n => n.extension?.payload)).toEqual(["theorem", "table"].map(id => ({
    kind: "link", address: { libraryId: "default", noteId: "sample-source", blockIds: [id] },
  })));
});


test("来源丢失时保留已校验的固定版，损坏或跨库的引用不能直接访问原文", async ({ page }) => {
  const block = await insert(page);
  await button(block, "编辑白板").click();
  const board = await selectGraphBlocks(page);
  const card = board.locator(".research-graph-reference");
  await expect(card).toContainText("两段等待时间");
  const raw = await download(page, board, "下载 .megraph");
  const data = JSON.parse(raw);
  const old = data.nodes[0];
  old.extension.payload.selection.content += " ";
  await board.locator('input[type="file"]').setInputFiles({ name: "modified.megraph", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) });
  await button(board, "替换草稿").click();
  await expect(card.getByRole("alert")).toContainText("已停止展示");
  await expect(button(card, "打开原文")).toBeDisabled();
  await expect(card.locator(".katex")).toHaveCount(0);
  old.extension.payload = { kind: "link", address: { libraryId: "another", noteId: "sample-source", blockIds: ["table"] } };
  await board.locator('input[type="file"]').setInputFiles({ name: "another.megraph", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) });
  await button(board, "替换草稿").click();
  await expect(card).toContainText("其他资料库");
  await expect(button(card, "打开原文")).toBeDisabled();
  await button(card, "重新选取").click();
  await expect(page.getByTestId("graph-reference-picker")).toContainText("先选择来源笔记");
  await page.keyboard.press("Escape");
  await board.locator('input[type="file"]').setInputFiles({ name: "original.megraph", mimeType: "application/json", buffer: Buffer.from(raw) });
  await button(board, "替换草稿").click();
  await button(board, "保存到笔记").click();
  await page.evaluate(() => {
    const key = "mewiki:research-notebook";
    const state = JSON.parse(localStorage.getItem(key)!);
    state.notes = state.notes.filter((n: {id:string}) => n.id !== "sample-source");
    localStorage.setItem(key, JSON.stringify(state));
  });
  await page.reload();
  await expect(block.locator(".research-diagram-preview")).toBeVisible();
  if (!await button(block, "编辑白板").count()) await button(page.getByTestId("research-notebook"), "切换为编辑模式").click();
  await button(block, "编辑白板").click();
  await expect(card).toContainText("两段等待时间");
  await button(card, "核对来源").click();
  const reader = page.getByTestId("graph-reference-reader");
  await expect(reader.getByRole("alert")).toContainText(/移除|删除/);
  await expect(reader).toContainText("两段等待时间");
  await expect(button(reader, "更新引用")).toHaveCount(0);
});
