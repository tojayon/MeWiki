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

test("keeps aligned steps straight and saves independent styles and snapped port positions", async ({ page }) => {
  const note = { ...createResearchNote("流程外观验收"), blocks: [{
    id: "flow", type: "flow" as const, title: "采样流程",
    steps: [{ id: "a", title: "采样", text: "读取数据" }, { id: "b", title: "转发", text: "转发数据" }],
    layout: [{ direction: "rows" as const }, { stepId: "a" }, { stepId: "b" }],
    edges: [{ id: "forward", source: "a", sourcePort: "bottom" as const, target: "b", targetPort: "top" as const, label: "状态包" }],
  }] };
  const initial = { ...createNotebookFixture(), notes: [note], view: "notes" as const, activeNoteId: note.id };
  await page.addInitScript(state => {
    if (localStorage.getItem("styled-flow-seeded")) return;
    localStorage.setItem("mewiki:research-notebook", JSON.stringify(state));
    localStorage.setItem("styled-flow-seeded", "1");
  }, initial);
  await page.goto("/");
  const notebook = page.getByTestId("research-notebook");
  await enableNotebookEditing(notebook);
  const block = page.locator(".research-flow-block");
  const title = block.getByRole("textbox", { name: "流程名称" });
  await expect(title).toHaveCSS("text-align", "center");
  const wire = block.locator(".research-flow-wire");
  const path = async () => (await wire.getAttribute("d"))!;
  await expect.poll(async () => (await path()).match(/L/g)?.length).toBe(1);

  const first = block.locator('[data-flow-step="a"]');
  const second = block.locator('[data-flow-step="b"]');
  const frame = (step: Locator) => step.locator(".research-callout");
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("mewiki:research-notebook")!).notes.find((note: { title: string }) => note.title === "流程外观验收").blocks[0]);
  const dragToQuarter = async (card: Locator, side: "top" | "bottom") => {
    const button = card.locator('[data-flow-port="' + side + '"]');
    const start = (await button.boundingBox())!;
    const target = (await frame(card).boundingBox())!;
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x + target.width * 0.25 + 4, start.y + start.height / 2, { steps: 10 });
    await page.mouse.up();
  };
  await dragToQuarter(first, "bottom");
  await expect.poll(async () => (await saved()).steps[0].ports?.bottom).toBe(0.25);
  await expect.poll(async () => (await path()).match(/L/g)?.length).toBe(3);
  await dragToQuarter(second, "top");
  await expect.poll(async () => (await saved()).steps[1].ports?.top).toBe(0.25);
  await expect.poll(async () => (await path()).match(/L/g)?.length).toBe(1);

  const setBackground = async (panel: Locator, color: string) => {
    const input = panel.getByRole("textbox", { name: "内容背景色 HEX" });
    await input.fill(color);
    await input.press("Enter");
  };
  await first.getByRole("button", { name: "步骤外观" }).click();
  const cardSettings = page.getByRole("dialog", { name: "步骤外观" });
  await setBackground(cardSettings, "#eef9f3");
  await cardSettings.getByRole("checkbox", { name: "显示边框" }).uncheck();
  await cardSettings.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(frame(first)).toHaveCSS("background-color", "rgb(238, 249, 243)");
  await expect(frame(first).locator(".research-callout-border")).toHaveCount(0);
  await expect(frame(second).locator(".research-callout-border")).toHaveCount(1);

  await block.getByRole("button", { name: "流程外观" }).click();
  const flowSettings = page.getByRole("dialog", { name: "流程外观" });
  await setBackground(flowSettings, "#f2ecff");
  await flowSettings.getByRole("checkbox", { name: "显示边框" }).check();
  await flowSettings.getByRole("button", { name: "点划线" }).click();
  const borderWidth = flowSettings.getByRole("spinbutton", { name: "边框粗细" });
  await borderWidth.fill("3");
  await borderWidth.press("Enter");
  await flowSettings.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(block).toHaveCSS("background-color", "rgb(242, 236, 255)");
  await expect(block.locator(":scope > .research-callout-border rect")).toHaveAttribute("stroke-dasharray", "21 9 3 9");

  await runNotebookAction(notebook, "切换为只读模式");
  await page.reload();
  await expect(block).toHaveCSS("background-color", "rgb(242, 236, 255)");
  await expect(frame(first)).toHaveCSS("background-color", "rgb(238, 249, 243)");
  await expect.poll(async () => (await path()).match(/L/g)?.length).toBe(1);
  await expect(block.getByText("采样流程", { exact: true })).toHaveCSS("text-align", "center");
});
