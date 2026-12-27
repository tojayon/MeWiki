import { expect, test, type Locator, type Page } from "@playwright/test";
import { createNotebookFixture } from "../src/domain/testUtils/notebook.ts";
import { createResearchNote, type ResearchNotebookBlock } from "../src/domain/researchNotebook.ts";
import { createResearchDecoration } from "../src/domain/researchDecoration.ts";

async function openNote(page: Page, extra: ResearchNotebookBlock[] = []) {
  const state = createNotebookFixture();
  const title = "山地气象站观测记录";
  state.notes = [
    { ...createResearchNote(title), id: "observation", blocks: [
      { id: "intro", type: "heading", level: 2, text: "一、清晨观测" },
      { id: "before", type: "paragraph", text: "山谷里有薄雾，山脊上方天空晴朗。详见[观测方法](#research-note/method)。" },
      ...extra,
      { id: "after", type: "heading", level: 2, text: "二、午后观测" },
      { id: "last", type: "paragraph", text: "午后云层增厚，山谷中能见度逐渐提高。" },
    ] },
    { ...createResearchNote("观测方法"), id: "method", blocks: [
      { id: "method-one", type: "paragraph", text: "固定位置观测。" },
      createResearchDecoration("method-break", "pageBreak"),
      { id: "method-two", type: "paragraph", text: "每小时记录一次。" },
    ] },
  ];
  state.activeNoteId = "observation";
  state.view = "notes";
  state.open = true;
  await page.addInitScript(state => {
    if (localStorage.getItem("mewiki:research-notebook")) return;
    localStorage.setItem("mewiki:research-notebook", JSON.stringify(state));
    localStorage.setItem("mewiki:research-notebook-mode", "read");
  }, state);
  await page.route(/\/api\/research-library(?:\?|$)/, route => route.fulfill({ json: { directory: null, file: null } }));
  await page.goto("/?page=research-notebook");
  const panel = page.getByTestId("research-notebook");
  await expect(panel.getByLabel("笔记标题", { exact: true })).toHaveValue(title);
  const header = panel.getByRole("toolbar", { name: "笔记管理", exact: true });
  const primary = panel.locator('[data-reading-pane-id="primary"]');
  return { panel, header, primary, sheets: primary.locator(".research-note-sheet") };
}

async function insertBelow(panel: Locator, row: Locator, kind: string) {
  await row.hover();
  await row.getByRole("button", { name: "内容块操作", exact: true }).click();
  await panel.getByRole("button", { name: "下方插入", exact: true }).click();
  await panel.getByRole("button", { name: kind, exact: true }).click();
}

test("decoration blocks resize, persist, paginate and merge on deletion", async ({ page }, info) => {
  await page.setViewportSize({ width: 1760, height: 960 });
  const { panel, header, primary, sheets } = await openNote(page);
  const words = primary.getByTestId("research-note-word-count");
  const count = await words.innerText();
  await expect(sheets).toHaveCount(0);
  await header.getByRole("button", { name: "切换为编辑模式" }).click();
  await insertBelow(panel, primary.locator('[data-block-id="intro"]'), "空白块");
  const input = primary.getByRole("spinbutton", { name: "空白块高度（像素）" });
  const spacer = primary.locator('[data-decoration-kind="spacer"]');
  await expect(input).toHaveValue("48");
  await input.fill("80");
  await input.press("Enter");
  await expect(spacer).toHaveCSS("height", "80px");
  const grip = primary.getByRole("slider", { name: "拖动调整空白块高度" });
  const rect = (await grip.boundingBox())!;
  await page.mouse.move(rect.x + 12, rect.y + 10);
  await page.mouse.down();
  await page.mouse.move(rect.x + 12, rect.y + 34, { steps: 4 });
  await page.mouse.up();
  await expect(input).toHaveValue("104");
  await page.screenshot({ path: info.outputPath("spacer.png") });
  await insertBelow(panel, primary.locator('[data-block-id="before"]'), "分页符");
  await expect(sheets).toHaveCount(2);
  await expect(sheets.first()).toContainText("清晨观测");
  await expect(sheets.last()).toContainText("午后观测");
  await expect(sheets.first().locator(".research-sheet-number")).toHaveText("1 / 2");
  await expect(words).toHaveText(count);
  const boundary = primary.locator(".research-sheet-boundary");
  await boundary.evaluate(element => element.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: info.outputPath("break.png") });
  await header.getByRole("button", { name: "切换为只读模式" }).click();
  await expect(grip).toHaveCount(0);
  await expect(input).toHaveCount(0);
  await expect(boundary).toHaveText("");
  await expect(spacer).toHaveCSS("height", "104px");
  await page.reload();
  await expect(sheets).toHaveCount(2);
  await expect(spacer).toHaveCSS("height", "104px");
  await header.getByRole("button", { name: "切换为编辑模式" }).click();
  await boundary.getByRole("separator", { name: "分页符" }).click();
  const remove = boundary.getByRole("button", { name: "删除笔记内容块" });
  await expect(remove).toHaveCSS("opacity", "1");
  await remove.click();
  await page.getByRole("alertdialog").getByRole("button", { name: "确认删除", exact: true }).click();
  await expect(sheets).toHaveCount(0);
  await expect(primary.locator('[data-block-id="after"]')).toHaveCount(1);
  await header.getByRole("button", { name: "撤销删除内容块" }).click();
  await expect(sheets).toHaveCount(2);
  await expect(words).toHaveText(count);
});

test("paper view preserves empty pages, narrow widths and local layout choice", async ({ page }, info) => {
  await page.setViewportSize({ width: 1760, height: 960 });
  const { header, panel, primary, sheets } = await openNote(page, [
    createResearchDecoration("one", "pageBreak"), createResearchDecoration("two", "pageBreak"),
  ]);
  await expect(sheets).toHaveCount(3);
  await expect(sheets.nth(1)).toHaveText("2 / 3");
  const sheet = (await sheets.first().boundingBox())!;
  expect(sheet.width).toBeCloseTo(794, 0);
  expect(sheet.height / sheet.width).toBeCloseTo(Math.SQRT2, 2);
  const before = await page.evaluate(() => localStorage.getItem("mewiki:research-notebook"));
  const choose = async (label: string) => {
    await header.getByRole("button", { name: "笔记宽度", exact: true }).click();
    const dialog = panel.getByRole("dialog", { name: "笔记宽度" });
    if (label === "连续视图") await page.screenshot({ path: info.outputPath("layout.png") });
    await dialog.getByRole("button", { name: label, exact: true }).click();
  };
  await choose("连续视图");
  await expect(sheets).toHaveCount(0);
  await expect(primary.getByRole("separator", { name: "分页符" })).toHaveCount(2);
  expect(await page.evaluate(() => localStorage.getItem("mewiki:research-notebook"))).toBe(before);
  await page.reload();
  await expect(primary.getByRole("separator", { name: "分页符" })).toHaveCount(2);
  await choose("纸张视图");
  await expect(sheets).toHaveCount(3);
  await panel.getByRole("button", { name: "收起笔记左侧面板", exact: true }).click();
  await panel.getByRole("button", { name: "收起文章大纲", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  const scroll = primary.locator(".research-note-scroll");
  await expect(sheets.first()).toBeInViewport();
  await expect.poll(() => scroll.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("narrow.png") });
});

test("paper view in a split pane is independent from the main note", async ({ page }, info) => {
  const { panel, primary, sheets } = await openNote(page);
  await primary.getByRole("link", { name: "观测方法", exact: true }).click();
  const pane = panel.locator('[data-reading-note-id="method"]');
  await expect(pane.locator(".research-note-sheet")).toHaveCount(2);
  await expect(sheets).toHaveCount(0);
  const view = pane.getByRole("button", { name: "纸张视图" });
  await expect(view).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: info.outputPath("split.png") });
  await view.click();
  await expect(pane.locator(".research-note-sheet")).toHaveCount(0);
  await expect(pane.getByRole("separator", { name: "分页符" })).toHaveCount(1);
  await expect(sheets).toHaveCount(0);
});

test("paper view keeps the current passage visible when changing layouts and allows long pages", async ({ page }) => {
  await page.setViewportSize({ width: 1760, height: 960 });
  const { header, primary, sheets } = await openNote(page, [
    createResearchDecoration("chapter", "pageBreak"),
    createResearchDecoration("gap-one", "spacer", 1000),
    { id: "middle", type: "paragraph", text: "持续观测。" },
    createResearchDecoration("gap-two", "spacer", 1000),
  ]);
  const middle = primary.locator('[data-block-id="middle"]');
  const toggle = async (name: string) => {
    await header.getByRole("button", { name: "笔记宽度", exact: true }).click();
    await page.getByRole("dialog", { name: "笔记宽度" }).getByRole("button", { name, exact: true }).click();
  };
  expect((await sheets.last().boundingBox())!.height).toBeGreaterThan(2000);
  await middle.evaluate(element => element.scrollIntoView({ block: "center" }));
  await toggle("连续视图");
  await expect(middle).toBeInViewport();
  await toggle("纸张视图");
  await expect(middle).toBeInViewport();
});

test("decoration blocks support moving the page boundary between paragraphs", async ({ page }) => {
  await page.setViewportSize({ width: 1760, height: 960 });
  const { header, primary, sheets } = await openNote(page, [
    createResearchDecoration("break", "pageBreak"),
  ]);
  await header.getByRole("button", { name: "切换为编辑模式" }).click();
  const boundary = primary.locator(".research-sheet-boundary");
  await boundary.evaluate(element => element.scrollIntoView({ block: "center" }));
  await boundary.hover();
  const handle = (await boundary.getByRole("button", { name: "内容块操作" }).boundingBox())!;
  const last = (await primary.locator('[data-block-id="last"]').boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(last.x + 40, last.y + 3, { steps: 10 });
  await page.mouse.up();
  await expect(sheets.first()).toContainText("午后观测");
  await expect(sheets.last()).toContainText("午后云层增厚");
});
