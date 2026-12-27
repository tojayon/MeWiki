import { expect, test, type Locator, type Page } from "@playwright/test";
import { defaultCalloutAppearance } from "../src/domain/researchCallout.ts";
import { createResearchNote } from "../src/domain/researchNotebook.ts";
import { createNotebookFixture } from "../src/domain/testUtils/notebook.ts";
import { enableNotebookEditing, openNotebookMoreMenu, runNotebookAction } from "./helpers/researchNotebook.ts";
import { confirmDeletion } from "./helpers/deleteConfirmation.ts";

async function openFixture(page: Page, { withNestedFormula = false, withTabs = false } = {}) {
  const note = {
    ...createResearchNote("提示块内的控制理论"),
    id: "callout-nesting",
    library: "research" as const,
    blocks: [
      { id: "theorem", type: "callout" as const, title: "定理", text: "旧版提示块正文。", appearance: defaultCalloutAppearance,
        ...(withNestedFormula ? { blocks: [
          { id: "nested", type: "formula" as const, tex: "b=2" },
          { id: "nested-after", type: "paragraph" as const, text: "嵌套公式之后。" },
        ] } : {}),
      },
      { id: "standalone", type: "formula" as const, tex: "a=1" },
      { id: "after", type: "paragraph" as const, text: "提示块以后的正文。" },
      ...(withTabs ? [{
        id: "tabs", type: "examples" as const, title: "方案", tabs: [
          { id: "first-tab", title: "方案甲", blocks: [{ id: "tab-formula", type: "formula" as const, tex: "c=3" }] },
          { id: "second-tab", title: "方案乙", blocks: [] },
        ],
      }] : []),
    ],
  };
  const state = { ...createNotebookFixture(), notes: [note], view: "notes" as const, activeNoteId: note.id, open: true };
  await page.route(/\/api\/research-library\/catalog(?:\?|$)/, route => route.fulfill({ json: {
    libraries: [{ id: "default", name: "测试资料库", directory: null }], contextDefaults: {},
  } }));
  await page.route(/\/api\/research-library(?:\?|$)/, route => route.fulfill({ json: { directory: null, file: null } }));
  await page.addInitScript(snapshot => {
    if (!localStorage.getItem("mewiki:research-notebook")) localStorage.setItem("mewiki:research-notebook", JSON.stringify(snapshot));
    localStorage.setItem("mewiki:locale", "zh-CN");
    localStorage.setItem("mewiki:research-notebook-mode", "edit");
    localStorage.setItem("mewiki:research-notebook-sidebar-collapsed", "true");
    localStorage.setItem("mewiki:research-notebook-outline-collapsed", "true");
  }, state);
  await page.goto("/?page=research-notebook");
  const panel = page.getByTestId("research-notebook");
  await enableNotebookEditing(panel);
  return panel;
}

test("aligns nested callout content with the original body in reading mode", async ({ page }, info) => {
  const panel = await openFixture(page, { withNestedFormula: true });
  const body = panel.locator('[data-block-id="theorem"] > .research-callout > .research-callout-body');
  const original = body.locator(":scope > .research-markdown");
  const paragraph = body.locator('[data-block-id="nested-after"] > .research-markdown');
  const formula = body.locator('[data-formula-id="nested"]');
  const bounds = async (element: Locator) => element.evaluate(node => {
    const { left, right } = node.getBoundingClientRect();
    return { left, right };
  });
  const editBounds = await bounds(paragraph);
  await runNotebookAction(panel, "切换为只读模式");
  await expect(body.getByRole("button", { name: "在提示块中插入" })).toHaveCount(0);
  await body.screenshot({ path: info.outputPath("callout-alignment.png") });
  for (const width of [1440, 420]) {
    await page.setViewportSize({ width, height: 960 });
    const text = await bounds(original);
    expect(await bounds(paragraph)).toEqual(text);
    const math = await bounds(formula);
    expect((math.left + math.right) / 2).toBeCloseTo((text.left + text.right) / 2, 0);
  }
  await page.setViewportSize({ width: 1440, height: 960 });
  await enableNotebookEditing(panel);
  await expect(body.getByRole("button", { name: "在提示块中插入" })).toBeVisible();
  expect(await bounds(paragraph)).toEqual(editBounds);
});

test("undoes complete block deletions in order and saves the original ids and positions", async ({ page }) => {
  const panel = await openFixture(page, { withNestedFormula: true });
  const callout = panel.locator('[data-block-id="theorem"]');
  const nested = callout.locator('[data-formula-id="nested"]');
  const standalone = panel.locator('[data-formula-id="standalone"]');
  const after = panel.locator('[data-block-id="after"]');
  const remove = (block: Locator) =>
    block.locator(":scope > .research-remove-block");

  await remove(nested).click();
  await expect(nested).toHaveCount(0);
  await remove(standalone).click();
  await expect(standalone).toHaveCount(0);

  // Text fields keep their own undo and independently save later edits.
  const title = panel.getByLabel("笔记标题", { exact: true });
  await title.press("End");
  await title.press("1");
  await title.press("Control+z");
  await expect(title).toHaveValue("提示块内的控制理论");
  await expect(standalone).toHaveCount(0);
  await title.fill("删除后改写的标题");
  await panel.getByRole("region", { name: "研究笔记编辑器" }).focus();
  await page.keyboard.press("Control+z");
  await expect(standalone.locator("annotation")).toHaveText("a=1");
  await runNotebookAction(panel, "撤销删除内容块");
  await expect(nested.locator("annotation")).toHaveText("b=2");

  await remove(after).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "取消", exact: true }).click();
  await expect(after).toBeVisible();
  await remove(callout).click();
  await confirmDeletion(page);
  await expect(callout).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect(nested.locator("annotation")).toHaveText("b=2");

  await page.reload();
  await expect(title).toHaveValue("删除后改写的标题");
  await expect(panel.locator('[data-block-id="theorem"] ~ [data-block-id="standalone"] ~ [data-block-id="after"]')).toBeVisible();
  await expect(callout.locator('[data-block-id="nested"] ~ [data-block-id="nested-after"]')).toBeVisible();
});

test("restores a paragraph deleted by clearing its text from the narrow notebook menu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 960 });
  const panel = await openFixture(page);
  const paragraph = panel.locator('[data-block-id="after"]');
  await paragraph.getByText("提示块以后的正文。", { exact: true }).click();
  const editor = paragraph.locator("[contenteditable=true]");
  await editor.press("Control+a");
  await editor.press("Backspace");
  await editor.press("Control+Enter");
  await confirmDeletion(page);
  await expect(paragraph).toHaveCount(0);
  await runNotebookAction(panel, "撤销删除内容块");
  await expect(paragraph).toContainText("提示块以后的正文。");
  const menu = await openNotebookMoreMenu(panel);
  await expect(menu.getByRole("menuitem", { name: "撤销删除内容块", exact: true })).toHaveCount(0);
});

test("an unavailable tab does not prevent undoing an earlier block deletion", async ({ page }) => {
  const panel = await openFixture(page, { withTabs: true });
  const standalone = panel.locator('[data-formula-id="standalone"]');
  const tabFormula = panel.locator('[data-formula-id="tab-formula"]');
  await standalone.locator(":scope > .research-remove-block").click();
  await tabFormula.locator(":scope > .research-remove-block").click();
  await panel.getByRole("button", { name: "标签页设置", exact: true }).click();
  await panel.getByRole("button", { name: "删除当前标签", exact: true }).click();
  await confirmDeletion(page);
  await expect(panel.getByRole("tab", { name: "方案甲", exact: true })).toHaveCount(0);
  await runNotebookAction(panel, "撤销删除内容块");
  await expect(panel.getByRole("alert")).toContainText("无法恢复这次删除");
  await page.keyboard.press("Control+z");
  await expect(standalone.locator("annotation")).toHaveText("a=1");
  await expect(tabFormula).toHaveCount(0);
});

for (const width of [1440, 390]) test("inserts, edits and reloads a formula inside an existing Callout at " + width + "px", async ({ page, context }) => {
  await page.setViewportSize({ width, height: 960 });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const panel = await openFixture(page);
  const callout = panel.locator('[data-block-id="theorem"]');
  const insert = callout.getByRole("button", { name: "在提示块中插入", exact: true });
  await expect(insert).toBeVisible();
  if (width === 1440) {
    await callout.getByText("旧版提示块正文。", { exact: true }).click();
    await callout.getByRole("textbox", { name: "Callout 正文", exact: true }).press("Control+Enter");
  } else await insert.click();
  await panel.getByRole("dialog", { name: "插入笔记内容", exact: true }).getByRole("button", { name: "公式", exact: true }).click();
  const formula = callout.locator("[data-formula-id]");
  await expect(formula).toHaveCount(1);
  const formulaId = await formula.getAttribute("data-formula-id");
  await formula.hover();
  await formula.getByRole("button", { name: "编辑公式", exact: true }).click();
  const tex = "p=1";
  await page.evaluate(value => navigator.clipboard.writeText(value), tex);
  await formula.getByRole("textbox", { name: "公式光标编辑器", exact: true }).press("Control+v");
  await expect(formula.locator("annotation")).toHaveText(tex);
  await expect(callout.getByText("旧版提示块正文。", { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const notebook = JSON.parse(localStorage.getItem("mewiki:research-notebook")!);
    const note = notebook.notes.find((item: { id: string }) => item.id === "callout-nesting");
    return { root: note.blocks.map((item: { id: string }) => item.id), nested: note.blocks[0].blocks?.[0] };
  })).toMatchObject({ root: ["theorem", "standalone", "after"], nested: { id: formulaId, type: "formula", tex } });
  await page.reload();
  await expect(formula).toHaveAttribute("data-formula-id", formulaId!);
  await expect(formula.locator("annotation")).toHaveText(tex);
  if (width === 1440) {
    await callout.locator(":scope > .research-block-insert > button").click();
    await expect(panel.getByRole("button", { name: "更改类型", exact: true })).toBeDisabled();
    await page.keyboard.press("Escape");
  }
  await runNotebookAction(panel, "切换为只读模式");
  await expect(insert).toHaveCount(0);
  await expect(formula.locator("annotation")).toHaveText(tex);
  await expect(callout.getByText("旧版提示块正文。", { exact: true })).toBeVisible();
});

test("moves a formula into and back out of a Callout", async ({ page }) => {
  const panel = await openFixture(page);
  const callout = panel.locator('[data-block-id="theorem"]');
  const formula = panel.locator('[data-formula-id="standalone"]');
  const after = panel.locator('[data-block-id="after"]');
  const handle = formula.locator(":scope > .research-block-insert > [data-research-drag-handle]");
  const target = callout.locator(".research-callout-body");
  async function dragTo(box: { x: number; y: number; width: number; height: number }) {
    await formula.hover();
    const handleBox = (await handle.boundingBox())!;
    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + Math.min(8, box.height / 2), { steps: 18 });
    await page.mouse.up();
  }
  await dragTo((await target.boundingBox())!);
  await expect(callout.locator('[data-formula-id="standalone"]')).toBeVisible();
  await expect(formula.locator("annotation")).toHaveText("a=1");
  await dragTo((await after.boundingBox())!);
  await expect(callout.locator('[data-formula-id="standalone"]')).toHaveCount(0);
  await expect(formula.locator("annotation")).toHaveText("a=1");
});
