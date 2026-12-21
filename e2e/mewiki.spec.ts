import { expect, test } from "@playwright/test";
import { rm } from "node:fs/promises";
import { readdirSync } from "node:fs";
import path from "node:path";
import { enableNotebookEditing, runNotebookAction } from "./helpers/researchNotebook.ts";

const settings = path.resolve(process.env.MEWIKI_RESEARCH_SETTINGS || ".mewiki/media-e2e-settings.json");
const manualPageCount = readdirSync(new URL("../docs/wiki/", import.meta.url)).filter(file => file.endsWith(".md")).length;
test.beforeEach(async () => { await rm(settings, { force: true }); });

test("opens MeWiki with complete manuals and follows a built-in page link without old services", async ({ page }, info) => {
  const errors: string[] = [], requests: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => requests.push(request.url()));
  await page.goto("/");
  await expect(page).toHaveTitle("觅维");
  const panel = page.getByTestId("research-notebook");
  await expect(panel).toBeVisible();
  await expect(panel.getByLabel("笔记标题", { exact: true })).toHaveValue("MeWiki 使用手册");
  await expect(panel.getByLabel("笔记标题", { exact: true })).toHaveAttribute("readonly");
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("mewiki:research-notebook")!).notes.filter((note: { tags?: string[] }) => note.tags?.includes("MeWiki/使用手册")).length)).toBe(manualPageCount);
  await panel.getByRole("link", { name: "快速开始", exact: true }).first().click();
  await expect(page.locator(".research-reading-rail")).toContainText("安装与启动");
  expect(requests.some(url => /8766|replay|three|ephemeris/i.test(url))).toBe(false);
  const origin = new URL(page.url()).origin;
  expect(requests.filter(url => !url.startsWith(origin) && !url.startsWith("blob:") && !url.startsWith("data:"))).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("cislunar:research-notebook"))).toBeNull();
  expect(errors).toEqual([]);
  await page.screenshot({ path: info.outputPath("mewiki-manual.png"), fullPage: true });
});

test("keeps an edited manual and missing example across reload, then restores help explicitly", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("笔记标题", { exact: true })).toHaveValue("MeWiki 使用手册");
  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem("mewiki:research-notebook")!);
    state.notes = state.notes.filter((note: { id: string }) => !["mewiki-manual-index", "mewiki-example-content"].includes(note.id));
    state.activeNoteId = "mewiki-manual-01-getting-started";
    localStorage.setItem("mewiki:research-notebook", JSON.stringify(state));
  });
  await page.reload();
  const panel = page.getByTestId("research-notebook");
  await enableNotebookEditing(panel);
  await panel.getByLabel("笔记标题", { exact: true }).fill("我的快速开始");
  await panel.getByLabel("笔记标题", { exact: true }).press("Tab");
  await page.reload();
  await expect(panel.getByLabel("笔记标题", { exact: true })).toHaveValue("我的快速开始");
  await runNotebookAction(panel, "使用手册");
  await expect(panel.getByRole("tab", { name: "使用手册", exact: true })).toHaveCount(0);
  await runNotebookAction(panel, "使用手册");
  await expect(panel.getByLabel("笔记标题", { exact: true })).toHaveValue("我的快速开始");
  await panel.locator("#research-manual-sidebar").getByRole("button", { name: "MeWiki 使用手册", exact: true }).click();
  await expect(panel.getByLabel("笔记标题", { exact: true })).toHaveValue("MeWiki 使用手册");
  const result = await page.evaluate(() => JSON.parse(localStorage.getItem("mewiki:research-notebook")!));
  expect(result.notes.filter((note: { tags?: string[] }) => note.tags?.includes("MeWiki/使用手册"))).toHaveLength(manualPageCount);
  expect(result.notes.find((note: { id: string }) => note.id === "mewiki-manual-01-getting-started").title).toBe("我的快速开始");
  expect(result.notes.some((note: { id: string }) => note.id === "mewiki-example-content")).toBe(false);
  await page.keyboard.press("Escape");
  await expect(panel).toBeVisible();
});

test("shows generic sample content and keeps panel switches accessible in a narrow workspace", async ({ page }, info) => {
  await page.goto("/");
  await expect(page.getByLabel("笔记标题", { exact: true })).toHaveValue("MeWiki 使用手册");
  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem("mewiki:research-notebook")!);
    state.activeNoteId = "mewiki-example-content";
    localStorage.setItem("mewiki:research-notebook", JSON.stringify(state));
  });
  await page.reload();
  await page.getByRole("tab", { name: "内容块与引用示例", exact: true }).click();
  await expect(page.locator(".research-diagram-preview svg")).toBeVisible();
  await expect(page.getByLabel("数据图表", { exact: true })).toBeVisible();
  await expect(page.locator(".research-reading-rail")).toContainText("开始整理自己的知识");
  await page.setViewportSize({ width: 720, height: 900 });
  const header = page.getByRole("toolbar", { name: "笔记管理", exact: true });
  await expect(header.locator(".research-notebook-sidebar-toggle, .research-outline-toggle")).toHaveCount(0);
  await expect(page.locator(".research-sidebar-footer .research-notebook-sidebar-toggle")).toBeVisible();
  await expect(page.locator("#research-note-outline > footer .research-outline-toggle")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("mewiki-examples.png"), fullPage: true });
});

test("opens a built-in theory map and returns from the local map through a manual chapter", async ({ page }) => {
  await page.goto("/");
  const panel = page.getByTestId("research-notebook");
  await expect(panel.getByLabel("笔记标题", { exact: true })).toHaveValue("MeWiki 使用手册");
  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem("mewiki:research-notebook")!);
    state.terms = [...(state.terms ?? []), { id: "canvas-test-term", name: "画布样例术语", englishName: "Canvas example", meaning: "用于验证术语卡片的虚构说明。", aliases: [] }];
    localStorage.setItem("mewiki:research-notebook", JSON.stringify(state));
  });
  await page.reload();
  await panel.getByRole("tab", { name: "理论地图", exact: true }).click();
  await panel.getByRole("button", { name: "打开地图 全局地图", exact: true }).click();
  await expect(panel.getByRole("toolbar", { name: "地图文档管理", exact: true })).toBeVisible();
  await expect(panel.locator(".react-flow__node").first()).toBeVisible();
  await panel.getByRole("button", { name: "切换为编辑模式", exact: true }).click();
  const insertButton = panel.getByRole("button", { name: "插入到画布", exact: true });
  await insertButton.click();
  await expect(panel.getByRole("group", { name: "插入画布内容", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel.getByRole("group", { name: "插入画布内容", exact: true })).toHaveCount(0);
  await expect(insertButton).toBeFocused();
  const chooseCard = async (label: string) => {
    await insertButton.click();
    await panel.getByRole("group", { name: "插入画布内容", exact: true }).getByRole("button", { name: label, exact: true }).click();
  };
  await chooseCard("添加整篇笔记卡片");
  const wholeNoteDialog = panel.getByRole("dialog", { name: "添加整篇笔记卡片", exact: true });
  const noteSearch = wholeNoteDialog.getByRole("searchbox", { name: "搜索笔记", exact: true });
  await expect(noteSearch).toBeFocused();
  await noteSearch.fill("MeWiki 使用手册");
  await noteSearch.press("Enter");
  await expect(panel.locator(".theory-board-card.is-note")).toContainText("MeWiki 使用手册");
  await chooseCard("添加笔记行卡片");
  const linePicker = page.getByRole("dialog", { name: "选择笔记内容", exact: true });
  await linePicker.getByLabel("搜索来源笔记", { exact: true }).fill("快速开始");
  await linePicker.getByRole("option", { name: "快速开始", exact: true }).click();
  await linePicker.getByRole("checkbox", { name: "选择内容 2", exact: true }).check();
  await linePicker.getByRole("checkbox", { name: "选择内容 1", exact: true }).check();
  await linePicker.getByRole("button", { name: "添加到画布", exact: true }).click();
  const lineCard = panel.locator(".theory-board-card.is-line");
  await expect(lineCard).toHaveCount(1);
  await expect(lineCard.locator(".theory-board-line-item")).toHaveCount(2);
  await expect(lineCard.locator(".theory-board-line-item").first()).toContainText("直接在线使用");
  const actionBar = panel.getByRole("toolbar", { name: "卡片操作", exact: true });
  const openSource = actionBar.getByRole("button", { name: "打开来源：快速开始", exact: true });
  await expect(lineCard.locator(":scope > header")).toHaveCount(0);
  await expect(actionBar).toHaveCount(0);
  await chooseCard("添加符号卡片");
  const symbolDialog = panel.getByRole("dialog", { name: "添加符号卡片", exact: true });
  await symbolDialog.getByRole("searchbox").fill("输入变量");
  await symbolDialog.getByRole("option", { name: "输入变量", exact: true }).click();
  const symbolCard = panel.getByRole("article", { name: "符号卡片", exact: true });
  await expect(symbolCard.locator(".katex")).toHaveCount(1);
  await expect(symbolCard).toContainText("线性关系中的输入");
  await chooseCard("添加术语卡片");
  const termDialog = panel.getByRole("dialog", { name: "添加术语卡片", exact: true });
  await termDialog.getByRole("searchbox").fill("Canvas example");
  await termDialog.getByRole("option", { name: "画布样例术语", exact: true }).click();
  const termCard = panel.getByRole("article", { name: "术语卡片", exact: true });
  await expect(termCard).toContainText("用于验证术语卡片的虚构说明。");
  await page.reload();
  await panel.getByRole("tab", { name: "理论地图", exact: true }).click();
  await panel.getByRole("button", { name: "打开地图 全局地图", exact: true }).click();
  await expect(panel.locator(".theory-board-card.is-note")).toContainText("MeWiki 使用手册");
  await expect(lineCard.locator(".theory-board-line-item")).toHaveCount(2);
  await expect(symbolCard).toContainText("输入变量");
  await expect(termCard).toContainText("画布样例术语");
  await lineCard.click({ position: { x: 10, y: 10 } });
  await expect(openSource).toBeVisible();
  const cardBounds = (await lineCard.boundingBox())!;
  const barBounds = (await actionBar.boundingBox())!;
  expect(barBounds.y + barBounds.height).toBeLessThan(cardBounds.y);
  expect(barBounds.x + barBounds.width).toBeCloseTo(cardBounds.x + cardBounds.width, 0);
  await openSource.click();
  await expect(panel.getByLabel("笔记标题", { exact: true })).toHaveValue("快速开始");
  await panel.getByRole("tab", { name: "使用手册", exact: true }).click();
  await panel.locator("#research-manual-sidebar").getByRole("button", { name: "MeWiki 使用手册", exact: true }).click();
  await panel.getByRole("button", { name: "更多笔记功能", exact: true }).click();
  const menu = panel.getByRole("menu", { name: "更多笔记功能", exact: true });
  await menu.getByRole("menuitem", { name: "本篇推导图", exact: true }).click();
  await expect(panel.getByRole("toolbar", { name: "理论地图工具", exact: true })).toBeVisible();
  await panel.locator("#research-manual-sidebar").getByRole("button", { name: "MeWiki 使用手册", exact: true }).click();
  await expect(panel.getByRole("toolbar", { name: "理论地图工具", exact: true })).not.toBeVisible();
  await expect(panel.getByRole("link", { name: "快速开始", exact: true }).first()).toBeVisible();
});

test("saves individual card borders, paints another card and resizes from the top and left", async ({ page }) => {
  await page.goto("/");
  const panel = page.getByTestId("research-notebook");
  await expect(panel.getByLabel("笔记标题", { exact: true })).toHaveValue("MeWiki 使用手册");
  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem("mewiki:research-notebook")!);
    const stamp = "2026-01-01T00:00:00.000Z";
    const doc = {
      id: "style-board", title: "样式测试", kind: "topic", noteIds: [],
      annotations: [], relations: [], createdAt: stamp, updatedAt: stamp,
      cards: [
        { id: "input", type: "symbol", symbolId: "example-x" },
        { id: "output", type: "symbol", symbolId: "example-y" },
      ],
      view: { expandedNoteIds: [], showAllBlocks: false, layout: {
        positions: { "map-card:input": { x: 115, y: 120 }, "map-card:output": { x: 480, y: 140 } },
        viewport: { x: 0, y: 0, zoom: 1 },
      } },
    };
    state.theoryMaps = {
      version: 1, activeMapId: doc.id, deletedMapIds: [], noteViews: {}, noteViewOpen: false,
      documents: [...(state.theoryMaps?.documents ?? []).filter((item: { id: string }) => item.id !== doc.id), doc],
    };
    state.view = "maps";
    localStorage.setItem("mewiki:research-notebook", JSON.stringify(state));
  });
  await page.reload();

  await page.getByRole("tab", { name: "样式测试", exact: true }).click();
  const source = panel.getByTestId("rf__node-map-card:input");
  const target = panel.getByTestId("rf__node-map-card:output");
  const cardAppearance = (node: typeof source) => node.locator("article").evaluate(element => ({
    leftStyle: getComputedStyle(element).borderLeftStyle,
    leftWidth: getComputedStyle(element).borderLeftWidth,
    leftColor: getComputedStyle(element).borderLeftColor,
    rightStyle: getComputedStyle(element).borderRightStyle,
    fill: getComputedStyle(element).backgroundColor,
  }));
  const geometry = (node: typeof source) => node.evaluate(element => ({
    width: element.clientWidth, height: element.clientHeight, transform: element.style.transform,
  }));
  await expect(source).toBeVisible();
  const edit = panel.getByRole("button", { name: "切换为编辑模式", exact: true });
  if (await edit.count()) await edit.click();
  const actions = panel.getByRole("toolbar", { name: "卡片操作", exact: true });
  await expect(actions).toHaveCount(0);
  const select = (node: typeof source) => node.locator("article").click({ position: { x: 10, y: 10 } });
  await select(source);
  await actions.getByRole("button", { name: "卡片样式", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "卡片样式", exact: true });
  await dialog.getByRole("button", { name: "暖色便签", exact: true }).click();
  await dialog.getByLabel("背景颜色", { exact: true }).fill("#dfbd55");
  await dialog.getByRole("slider", { name: "背景透明度", exact: true }).focus();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  const left = dialog.getByRole("group", { name: "左边框", exact: true });
  await left.getByRole("combobox").selectOption("dashed");
  await left.getByRole("spinbutton").fill("5");
  await left.getByLabel("边框颜色", { exact: true }).fill("#2366aa");
  await dialog.getByRole("button", { name: "保存样式", exact: true }).click();
  const painted = await cardAppearance(source);
  expect(painted).toMatchObject({ leftStyle: "dashed", leftWidth: "5px", leftColor: "rgb(35, 102, 170)", rightStyle: "solid" });
  expect(painted.fill).toMatch(/0\.99/);
  const targetBeforePaste = await geometry(target);
  await actions.getByRole("button", { name: "复制样式", exact: true }).click();
  await select(target);
  await actions.getByRole("button", { name: "粘贴样式", exact: true }).click();
  await expect.poll(() => cardAppearance(target)).toEqual(painted);
  expect(await geometry(target)).toEqual(targetBeforePaste);
  await expect(target).toContainText("输出变量");

  await select(source);
  await expect(source.locator(".theory-card-resize-edge")).toHaveCount(4);
  const resize = async (selector: string, dx: number, dy: number) => {
    const handle = (await source.locator(selector).boundingBox())!;
    const x = handle.x + handle.width / 2, y = handle.y + handle.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 6 });
    await page.mouse.up();
  };
  const beforeResize = (await source.boundingBox())!;
  await resize(".theory-card-resize-edge.left", -40, 0);
  await resize(".theory-card-resize-edge.top", 0, -28);
  const resized = (await source.boundingBox())!;
  expect(resized.width).toBeCloseTo(beforeResize.width + 40, 0);
  expect(resized.height).toBeCloseTo(beforeResize.height + 28, 0);
  expect(resized.x + resized.width).toBeCloseTo(beforeResize.x + beforeResize.width, 0);
  expect(resized.y + resized.height).toBeCloseTo(beforeResize.y + beforeResize.height, 0);
  await resize(".theory-card-resize-edge.right", 25, 0);
  await resize(".theory-card-resize-edge.bottom", 0, 22);
  await resize(".theory-card-resize-handle.bottom.right", 18, 14);
  const afterResize = (await source.boundingBox())!;
  expect(afterResize.width).toBeCloseTo(resized.width + 43, 0);
  expect(afterResize.height).toBeCloseTo(resized.height + 36, 0);
  expect(afterResize.x).toBeCloseTo(resized.x, 0);
  expect(afterResize.y).toBeCloseTo(resized.y, 0);
  const savedGeometry = await geometry(source);
  await page.reload();
  await expect(source).toBeVisible();
  expect(await geometry(source)).toEqual(savedGeometry);
  expect(await cardAppearance(source)).toEqual(painted);
  expect(await cardAppearance(target)).toEqual(painted);
});

test("connects and reconnects board cards and restores edited flow labels and routes", async ({ page }) => {
  await page.goto("/");
  const panel = page.getByTestId("research-notebook");
  await expect(panel.getByLabel("笔记标题", { exact: true })).toHaveValue("MeWiki 使用手册");
  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem("mewiki:research-notebook")!);
    const stamp = "2026-01-01T00:00:00.000Z";
    const map = {
      id: "wire-board", title: "连线测试", kind: "topic", noteIds: [], annotations: [], relations: [], createdAt: stamp, updatedAt: stamp,
      cards: ["a", "b", "c"].map((id, index) => ({ id, type: "symbol", symbolId: ["example-x", "example-y", "example-a"][index], size: { width: 180, height: 100 } })),
      view: { expandedNoteIds: [], showAllBlocks: false, layout: {
        positions: { "map-card:a": { x: 90, y: 140 }, "map-card:b": { x: 480, y: 140 }, "map-card:c": { x: 480, y: 350 } },
        viewport: { x: 0, y: 0, zoom: 1 },
      } },
    };
    state.theoryMaps = { version: 1, activeMapId: map.id, deletedMapIds: [], noteViews: {}, noteViewOpen: false, documents: [map] };
    state.view = "maps";
    localStorage.setItem("mewiki:research-notebook", JSON.stringify(state));
  });
  await page.reload();
  await page.getByRole("tab", { name: "连线测试", exact: true }).click();
  const a = panel.getByTestId("rf__node-map-card:a");
  const b = panel.getByTestId("rf__node-map-card:b");
  const c = panel.getByTestId("rf__node-map-card:c");
  await expect(a).toBeVisible();
  const edit = panel.getByRole("button", { name: "切换为编辑模式", exact: true });
  if (await edit.count()) await edit.click();
  const drag = async (from: { x: number; y: number; width: number; height: number }, to: typeof from) => {
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 15 });
    await page.mouse.up();
  };
  await a.locator("article").click({ position: { x: 10, y: 10 } });
  await drag((await a.getByRole("button", { name: "右侧连接点", exact: true }).boundingBox())!,
    (await b.locator('[data-handleid="left"]').boundingBox())!);
  const editor = page.getByRole("dialog", { name: "编辑连线", exact: true });
  await expect(editor).toBeVisible();
  await editor.getByRole("textbox", { name: "连线文字", exact: true }).fill("验证连接");
  await editor.getByRole("spinbutton", { name: "标签宽度", exact: false }).fill("120");
  await editor.getByRole("spinbutton", { name: "标签宽度", exact: false }).press("Enter");
  const edge = panel.locator(".react-flow__edge-card");
  await expect(edge).toHaveCount(1);
  const path = edge.locator(".react-flow__edge-path");
  const automatic = await path.getAttribute("d");
  const segment = (await edge.locator(".theory-card-wire-hit").first().boundingBox())!;
  const exposed = { ...segment, width: segment.width * 0.38 };
  const hit = await page.evaluate(({ x, y, width }) => document.elementFromPoint(x + width / 2, y)?.classList.contains("theory-card-wire-hit"), exposed);
  expect(hit).toBe(true);
  await drag(exposed, { ...exposed, y: exposed.y + 26 });
  await expect(path).not.toHaveAttribute("d", automatic!);
  const manual = await path.getAttribute("d");
  await page.reload();
  await expect(path).toHaveAttribute("d", manual!);
  const label = panel.getByRole("button", { name: "编辑连线 · 输入变量 → 输出变量", exact: true });
  await expect(label).toHaveText("验证连接");
  await expect(label).toHaveCSS("width", "120px");
  if (await edit.count()) await edit.click();
  const labelBounds = (await label.boundingBox())!;
  await drag(labelBounds, { ...labelBounds, x: labelBounds.x + 14, y: labelBounds.y + 30 });
  await expect.poll(async () => (await label.boundingBox())!.y).toBeCloseTo(labelBounds.y + 30, 0);
  await expect(path).toHaveAttribute("d", manual!);
  await label.click();
  await page.keyboard.press("Escape");
  await drag((await edge.locator(".react-flow__edgeupdater-target").boundingBox())!,
    (await c.locator('[data-handleid="left"]').boundingBox())!);
  await expect(panel.getByRole("button", { name: "编辑连线 · 输入变量 → 比例系数", exact: true })).toHaveText("验证连接");
  await expect(editor).toBeVisible();
  await editor.getByRole("button", { name: "删除连线", exact: true }).click();
  await expect(edge).toHaveCount(0);
  await b.locator("article").click({ position: { x: 10, y: 10 } });
  await b.getByRole("button", { name: "下方连接点", exact: true }).press("Enter");
  await c.getByRole("button", { name: "上方连接点", exact: true }).press("Enter");
  await expect(edge).toHaveCount(1);
  await expect(panel.getByRole("button", { name: "编辑连线 · 输出变量 → 比例系数", exact: true })).toBeVisible();
});
