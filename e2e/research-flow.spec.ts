import { expect, test, type Locator, type Page } from "@playwright/test";
import { createResearchNote } from "../src/domain/researchNotebook.ts";
import { createNotebookFixture } from "../src/domain/testUtils/notebook.ts";
import { enableNotebookEditing, runNotebookAction } from "./helpers/researchNotebook.ts";

async function joinPorts(page: Page, source: Locator, target: Locator) {
  const from = (await source.boundingBox())!;
  const to = (await target.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 14 });
  await page.mouse.up();
}

test("splits Callouts in the note and preserves nested layout and labeled connections", async ({ page }) => {
  const note = createResearchNote("流程块验收");
  const initial = { ...createNotebookFixture(), notes: [note], view: "notes" as const, activeNoteId: note.id };
  await page.addInitScript(state => {
    if (!localStorage.getItem("flow-seeded")) {
      localStorage.setItem("mewiki:research-notebook", JSON.stringify(state));
      localStorage.setItem("flow-seeded", "1");
    }
  }, initial);
  await page.goto("/");
  const notebook = page.getByTestId("research-notebook");
  await enableNotebookEditing(notebook);
  await notebook.getByRole("button", { name: "在笔记末尾插入", exact: true }).last().click();
  await page.getByRole("button", { name: "流程块", exact: true }).click();

  const block = page.locator(".research-flow-block");
  const cards = block.locator("[data-flow-step]");
  await expect(cards).toHaveCount(1);
  await expect(block.locator(".react-flow, dialog")).toHaveCount(0);
  await block.getByRole("textbox", { name: "流程名称" }).fill("复核路径");
  await cards.nth(0).getByRole("button", { name: "竖切，左右放置" }).click();
  await cards.nth(1).getByRole("button", { name: "横切，上下放置" }).click();
  await expect(cards).toHaveCount(3);

  for (const [index, name] of ["整理", "复核", "补充"].entries()) {
    await expect(cards.nth(index).locator(".research-callout")).toBeVisible();
    await cards.nth(index).getByRole("textbox", { name: "步骤名称" }).fill(name);
  }
  const title = cards.nth(0).getByRole("textbox", { name: "步骤名称" });
  const badge = cards.nth(0).locator(".research-callout-label");
  const shortBadge = (await badge.boundingBox())!.width;
  expect(shortBadge).toBeLessThan(90);
  await title.fill("状态采样与周期性发送");
  expect((await badge.boundingBox())!.width).toBeGreaterThan(shortBadge + 40);
  await title.fill("整理");
  expect((await badge.boundingBox())!.width).toBeCloseTo(shortBadge);

  const firstBody = cards.nth(0).getByRole("textbox", { name: "步骤正文" });
  await firstBody.click();
  await cards.nth(0).getByRole("button", { name: "编辑 Markdown 源码" }).click();
  await cards.nth(0).getByRole("textbox", { name: "步骤正文" }).fill(Array.from({ length: 8 }, (_, index) => "正文段落 " + (index + 1)).join("\n\n"));
  await block.getByRole("textbox", { name: "流程名称" }).click();
  await expect(cards.nth(0).getByText("正文段落 8", { exact: true })).toBeInViewport();

  const layout = async () => Promise.all([0, 1, 2].map(index => cards.nth(index).boundingBox()));
  const [first, second, third] = await layout();
  expect(first!.x + first!.width).toBeLessThan(second!.x);
  expect(second!.x).toBeCloseTo(third!.x, 0);
  expect(second!.y + second!.height).toBeLessThan(third!.y);

  await joinPorts(page, cards.nth(1).locator('[data-flow-port="bottom"]'), cards.nth(2).locator('[data-flow-port="top"]'));
  const editor = block.getByRole("dialog", { name: "编辑连线", exact: true });
  const label = editor.getByRole("textbox", { name: "连线文字" });
  await expect(editor).toBeVisible();
  await expect(label).toBeFocused();
  const firstLink = block.getByRole("button", { name: "编辑连线 · 复核 → 补充" });
  const popoverBox = (await editor.boundingBox())!;
  const linkBox = (await firstLink.boundingBox())!;
  expect(Math.abs(popoverBox.y - linkBox.y)).toBeLessThan(60);
  expect((await cards.nth(0).boundingBox())!.y).toBeCloseTo(first!.y);
  await label.fill("需要补充");
  await label.press("Enter");
  await expect(editor).toBeHidden();
  await expect(firstLink).toBeFocused();
  await cards.nth(2).getByRole("button", { name: "补充 · 左侧连接点" }).press("Enter");
  await cards.nth(0).getByRole("button", { name: "整理 · 右侧连接点" }).press("Enter");
  await label.fill("补充完毕");
  await label.press("Escape");
  await expect(editor).toBeHidden();
  await expect(block.locator(".research-flow-wire")).toHaveCount(2);
  await firstLink.click();
  await expect(label).toHaveValue("需要补充");
  await block.getByRole("textbox", { name: "流程名称" }).click();
  await expect(editor).toBeHidden();

  await cards.nth(0).getByRole("button", { name: "交换步骤位置" }).click();
  await cards.nth(1).getByRole("button", { name: "交换步骤位置" }).click();
  await expect(cards.nth(0).getByRole("textbox", { name: "步骤名称" })).toHaveValue("复核");
  await expect(cards.nth(1).getByRole("textbox", { name: "步骤名称" })).toHaveValue("整理");

  await runNotebookAction(notebook, "切换为只读模式");
  await page.reload();
  await expect(block.getByText("复核路径", { exact: true })).toBeVisible();
  await expect(cards.nth(1).getByText("正文段落 8", { exact: true })).toBeVisible();
  await expect(block.getByText("需要补充", { exact: true })).toBeVisible();
  await expect(block.getByText("补充完毕", { exact: true })).toBeVisible();
  await expect(block.locator(".research-flow-wire")).toHaveCount(2);
  await expect(block.getByRole("button", { name: "横切，上下放置" })).toHaveCount(0);
  await block.screenshot({ path: test.info().outputPath("flow-inline.png") });

  await page.setViewportSize({ width: 420, height: 860 });
  const collapseOutline = notebook.getByRole("button", { name: "收起文章大纲" });
  if (await collapseOutline.isVisible()) await collapseOutline.click();
  await expect.poll(async () => {
    const [a, b] = await layout();
    return a!.y + a!.height < b!.y;
  }).toBe(true);
  await expect(block.locator(".research-flow-wire")).toHaveCount(2);

  await page.setViewportSize({ width: 1440, height: 960 });
  await enableNotebookEditing(notebook);
  await cards.nth(2).getByRole("button", { name: "删除步骤" }).click();
  await expect(cards).toHaveCount(2);
  await expect(block.locator(".research-flow-wire")).toHaveCount(0);
});
