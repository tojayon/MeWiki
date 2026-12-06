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

test("resizes each Callout border inside its own slot and scrolls the saved body", async ({ page }) => {
  const note = { ...createResearchNote("卡片缩放"), blocks: [{
    id: "flow-resize", type: "flow", title: "边框缩放",
    steps: [{ id: "a", title: "采样", text: Array.from({ length: 12 }, (_, index) => "采样段落 " + (index + 1)).join("\n\n") },
      { id: "b", title: "复核", text: "相邻正文" }],
    layout: [{ direction: "rows" }, { stepId: "a" }, { stepId: "b" }],
    edges: [{ id: "forward", source: "a", sourcePort: "bottom", target: "b", targetPort: "top", label: "送交复核" }],
  }] };
  await page.addInitScript(state => {
    if (localStorage.getItem("resize-flow-seeded")) return;
    localStorage.setItem("mewiki:research-notebook", JSON.stringify(state));
    localStorage.setItem("resize-flow-seeded", "1");
  }, { ...createNotebookFixture(), notes: [note], view: "notes" as const, activeNoteId: note.id });
  await page.goto("/");
  const notebook = page.getByTestId("research-notebook");
  await enableNotebookEditing(notebook);
  const flow = page.locator(".research-flow-block");
  const card = flow.locator('[data-flow-step="a"]');
  const frame = card.locator(".research-callout").first();
  const border = frame.locator(":scope > .research-callout-border rect");
  // Chromium 134 can retain the first viewport size for calc() on an SVG rect.
  await expect(border).toHaveAttribute("width", "100%");
  await expect(border).toHaveAttribute("height", "100%");
  const neighbor = flow.locator('[data-flow-step="b"] > .research-callout');
  const wire = flow.locator(".research-flow-wire");
  const divider = flow.getByRole("separator", { name: "调整上下分块大小" });
  const grab = async (side: string) => {
    const edge = card.locator(`[data-flow-resize="${side}"]`);
    await expect(edge).toHaveCount(1, { timeout: 3000 });
    const box = (await edge.boundingBox())!;
    const horizontal = side === "top" || side === "bottom";
    const x = box.x + box.width * (horizontal ? 0.7 : 0.5);
    const y = box.y + box.height * (horizontal ? 0.5 : 0.25);
    await page.mouse.move(x, y);
    await page.mouse.down();
    return { x, y };
  };

  const initial = (await frame.boundingBox())!;
  const neighborBefore = await neighbor.boundingBox();
  const dividerBefore = await divider.boundingBox();
  const pathBefore = await wire.getAttribute("d");
  for (const [side, dx, dy] of [["left", 40, 0], ["right", -60, 0], ["top", 0, 30], ["bottom", 0, -170]] as const) {
    const before = (await frame.boundingBox())!;
    const { x, y } = await grab(side);
    await page.mouse.move(x + dx, y + dy, { steps: 8 });
    const preview = (await frame.boundingBox())!;
    expect(preview.x).toBeCloseTo(before.x + (side === "left" ? dx : 0), 0);
    expect(preview.y).toBeCloseTo(before.y + (side === "top" ? dy : 0), 0);
    expect(preview.width).toBeCloseTo(before.width - Math.abs(dx), 0);
    expect(preview.height).toBeCloseTo(before.height - Math.abs(dy), 0);
    const insets = await border.evaluate(element => {
      const outline = element.getBoundingClientRect();
      const card = element.closest(".research-callout")!.getBoundingClientRect();
      return [outline.left - card.left, outline.top - card.top, card.right - outline.right, card.bottom - outline.bottom];
    });
    const halfStroke = Number(await border.getAttribute("stroke-width")) / 2;
    for (const inset of insets) expect(inset).toBeCloseTo(halfStroke, 0);
    if (side === "bottom") await expect.poll(() => wire.getAttribute("d")).not.toEqual(pathBefore);
    await page.mouse.up();
  }
  const resized = (await frame.boundingBox())!;
  expect(resized.height).toBeLessThan(initial.height);
  expect(await neighbor.boundingBox()).toEqual(neighborBefore);
  expect(await divider.boundingBox()).toEqual(dividerBefore);
  const heading = frame.locator(".research-callout-label");
  const headingBefore = await heading.boundingBox();
  const scroll = frame.locator(".research-flow-body-scroll");
  await scroll.hover();
  await page.mouse.wheel(0, 80);
  await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  expect(await heading.boundingBox()).toEqual(headingBefore);

  await runNotebookAction(notebook, "切换为只读模式");
  const reading = (await frame.boundingBox())!;
  const readingRegion = (await card.boundingBox())!;
  expect(reading.width / readingRegion.width).toBeCloseTo(resized.width / initial.width, 2);
  await page.reload();
  await expect(frame).toBeVisible();
  const reloaded = (await frame.boundingBox())!;
  expect(reloaded.width).toBeCloseTo(reading.width, 0);
  expect(reloaded.height).toBeCloseTo(reading.height, 0);
  expect(reloaded.x).toBeCloseTo(reading.x, 0);
  await expect(scroll.getByText("采样段落 12", { exact: true })).toHaveCount(1);
  await expect(card.locator("[data-flow-resize]")).toHaveCount(0);
  await expect.poll(() => wire.getAttribute("d")).not.toEqual(pathBefore);

  await enableNotebookEditing(notebook);
  const left = card.locator('[data-flow-resize="left"]');
  await left.press("Home");
  expect((await frame.boundingBox())!.x).toBeCloseTo((await card.boundingBox())!.x, 0);
  const bottom = card.locator('[data-flow-resize="bottom"]');
  await bottom.press("Home");
  const beforeCancel = await frame.boundingBox();
  const { x, y } = await grab("bottom");
  await page.mouse.move(x, y - 80, { steps: 4 });
  expect((await frame.boundingBox())!.height).toBeLessThan(beforeCancel!.height);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect(await frame.boundingBox()).toEqual(beforeCancel);
});

test("expands one card beyond its partition without resizing its neighbors", async ({ page }) => {
  const note = { ...createResearchNote("独立拓展流程卡片"), blocks: [{
    id: "expand-card", type: "flow", title: "拓展验收", groupHeight: 420,
    steps: [{ id: "a", title: "采样", text: "" }, { id: "b", title: "转发", text: "" }, { id: "c", title: "接收", text: "" }],
    layout: [{ direction: "rows" }, { direction: "columns" }, { stepId: "a" }, { stepId: "b" }, { stepId: "c" }],
    edges: [{ id: "a-to-b", source: "a", sourcePort: "right", target: "b", targetPort: "left", label: "" }],
  }] };
  await page.addInitScript(state => {
    if (localStorage.getItem("expanded-card-seeded")) return;
    localStorage.setItem("mewiki:research-notebook", JSON.stringify(state));
    localStorage.setItem("expanded-card-seeded", "1");
  }, { ...createNotebookFixture(), notes: [note], view: "notes" as const, activeNoteId: note.id });
  await page.goto("/");
  const notebook = page.getByTestId("research-notebook");
  await enableNotebookEditing(notebook);
  const flow = page.locator(".research-flow-block");
  const cards = flow.locator("[data-flow-step] > .research-callout");
  const boxes = async () => Promise.all([0, 1, 2].map(async index => (await cards.nth(index).boundingBox())!));
  const drag = async (name: string, dx: number, dy: number) => {
    const edge = flow.getByRole("separator", { name });
    await edge.scrollIntoViewIfNeeded();
    const box = (await edge.boundingBox())!;
    const x = box.x + box.width * (dx ? 0.5 : 0.25), y = box.y + box.height * (dy ? 0.5 : 0.25);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 12 });
    await page.mouse.up();
  };
  const [a, b, c] = await boxes();
  const right = "采样 · 调整右边框", bottom = "采样 · 调整下边框";
  await drag(right, 48, 0);
  await expect.poll(async () => (await boxes())[0].width).toBeCloseTo(a.width + 48, 0);
  let [, neighbor, below] = await boxes();
  expect(neighbor.x - b.x).toBeCloseTo(48, 0);
  expect(neighbor.width).toBeCloseTo(b.width, 0);
  expect(below.width).toBeCloseTo(c.width, 0);
  await drag(bottom, 0, 56);
  await expect.poll(async () => (await boxes())[0].height).toBeCloseTo(a.height + 56, 0);
  [, neighbor, below] = await boxes();
  expect(neighbor.height).toBeCloseTo(b.height, 0);
  expect(below.height).toBeCloseTo(c.height, 0);
  expect(below.y - c.y).toBeCloseTo(56, 0);
  await expect(flow.locator(".research-flow-wire")).toHaveCount(1);
  await page.reload();
  await expect.poll(async () => (await boxes())[0].height).toBeCloseTo(a.height + 56, 0);
  expect((await boxes())[0].width).toBeCloseTo(a.width + 48, 0);
  await flow.getByRole("separator", { name: right }).press("Home");
  await expect.poll(async () => (await boxes())[0].width).toBeCloseTo(a.width, 0);
  await flow.getByRole("separator", { name: bottom }).press("Home");
  await expect.poll(async () => (await boxes())[0].height).toBeCloseTo(a.height, 0);

  const left = flow.getByRole("separator", { name: "转发 · 调整左边框" });
  await left.press("Shift+ArrowLeft");
  await expect.poll(async () => (await boxes())[1].width).toBeCloseTo(b.width + 24, 0);
  expect((await boxes())[0].width).toBeCloseTo(a.width, 0);
  const top = flow.getByRole("separator", { name: "接收 · 调整上边框" });
  await top.press("Shift+ArrowUp");
  await expect.poll(async () => (await boxes())[2].height).toBeCloseTo(c.height + 24, 0);
  const last = await boxes();
  expect(last[0].height).toBeCloseTo(a.height, 0);
  expect(last[1].height).toBeCloseTo(b.height, 0);
  await runNotebookAction(notebook, "切换为只读模式");
  await page.reload();
  await expect.poll(async () => (await boxes())[2].height).toBeCloseTo(c.height + 24, 0);
});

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
  const group = block.locator(".research-flow-group");
  const areas = block.locator(".research-flow-region");
  const splitColumns = block.getByRole("button", { name: "竖切，左右放置" });
  const splitRows = block.getByRole("button", { name: "横切，上下放置" });
  await expect(splitColumns).toBeDisabled();
  await expect(cards.nth(0).getByRole("button", { name: "竖切，左右放置" })).toHaveCount(0);
  const startHeight = (await group.boundingBox())!.height;
  const selectArea = async (index: number) => areas.nth(index).getByRole("button", { name: /^选择流程分区/ })
    .click({ position: { x: 12, y: 8 } });
  await selectArea(0);
  await splitColumns.click();
  await selectArea(1);
  await splitRows.click();
  await expect(cards).toHaveCount(3);
  expect((await group.boundingBox())!.height).toBeCloseTo(startHeight, 0);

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
  const sample = "TR｜月面 → 中继：状态包";
  await label.fill(sample);
  await expect.poll(async () => (await firstLink.boundingBox())!.width).toBeGreaterThan(100);
  const autoHeight = (await firstLink.boundingBox())!.height;
  const width = editor.getByRole("spinbutton", { name: "标签宽度" });
  await expect(width).toHaveValue("");
  await width.fill("48");
  await width.press("Enter");
  await expect(firstLink).toHaveCSS("width", "48px");
  await expect.poll(async () => (await firstLink.boundingBox())!.height).toBeGreaterThan(autoHeight);
  await firstLink.click();
  await width.fill("190");
  await width.press("Enter");
  await expect(firstLink).toHaveCSS("width", "190px");
  await expect.poll(async () => (await firstLink.boundingBox())!.height).toBe(autoHeight);
  await firstLink.click();
  await expect(width).toHaveValue("190");
  await width.fill("");
  await block.getByRole("textbox", { name: "流程名称" }).click();
  await expect.poll(async () => (await firstLink.boundingBox())!.width).toBeLessThan(190);
  await firstLink.click();
  await width.fill("190");
  await label.fill("需要补充");
  await block.getByRole("textbox", { name: "流程名称" }).click();
  await expect(editor).toBeHidden();

  const dragDivider = async (divider: Locator, dx: number, dy: number) => {
    await divider.scrollIntoViewIfNeeded();
    const position = await divider.evaluate((node, vertical) => {
      const bounds = node.getBoundingClientRect();
      for (const fraction of [0.25, 0.75, 0.5, 0.15, 0.85]) {
        const x = bounds.x + bounds.width * (vertical ? 0.5 : fraction);
        const y = bounds.y + bounds.height * (vertical ? fraction : 0.5);
        if (document.elementFromPoint(x, y) === node) return { x, y };
      }
      return null;
    }, dx !== 0);
    expect(position).not.toBeNull();
    await page.mouse.move(position!.x, position!.y);
    await page.mouse.down();
    await page.mouse.move(position!.x + dx, position!.y + dy, { steps: 12 });
    await page.mouse.up();
  };
  const columns = block.getByRole("separator", { name: "调整左右分块大小" });
  const rows = block.getByRole("separator", { name: "调整上下分块大小" });
  await expect(columns).toBeVisible({ timeout: 3000 });
  const [oldLeft, oldTop] = await layout();
  await dragDivider(columns, 65, 0);
  await expect.poll(async () => (await layout())[0]!.width).toBeGreaterThan(oldLeft!.width + 40);
  await dragDivider(rows, 0, 45);
  await expect.poll(async () => (await layout())[1]!.height).toBeGreaterThan(oldTop!.height + 20);
  const ratio = [await columns.getAttribute("aria-valuenow"), await rows.getAttribute("aria-valuenow")];
  const groupHeight = (await group.boundingBox())!.height;
  const areaShares = async () => Promise.all([0, 1, 2].map(async index =>
    (await areas.nth(index).boundingBox())!.height / (await group.boundingBox())!.height));
  const originalShares = await areaShares();
  const groupResize = block.getByRole("separator", { name: "调整流程组高度" });
  await dragDivider(groupResize, 0, 96);
  await expect.poll(async () => (await group.boundingBox())!.height).toBeCloseTo(groupHeight + 96, 0);
  await groupResize.press("ArrowUp");
  await expect.poll(async () => (await group.boundingBox())!.height).toBeCloseTo(groupHeight + 84, 0);
  const resizedHeight = (await group.boundingBox())!.height;
  (await areaShares()).forEach((share, index) => expect(share).toBeCloseTo(originalShares[index], 2));
  await joinPorts(page, cards.nth(0).getByRole("button", { name: "交换步骤位置" }), cards.nth(1).locator(".research-callout"));
  await expect(cards.nth(0).getByRole("textbox", { name: "步骤名称" })).toHaveValue("复核");
  await expect(cards.nth(1).getByRole("textbox", { name: "步骤名称" })).toHaveValue("整理");
  await page.reload();
  await expect(columns).toHaveAttribute("aria-valuenow", ratio[0]!);
  await expect(rows).toHaveAttribute("aria-valuenow", ratio[1]!);
  expect((await group.boundingBox())!.height).toBeCloseTo(resizedHeight, 0);
  await expect(cards.nth(0).getByRole("textbox", { name: "步骤名称" })).toHaveValue("复核");
  await columns.press("ArrowLeft");
  await expect.poll(async () => Number(await columns.getAttribute("aria-valuenow"))).toBeLessThan(Number(ratio[0]));
  await columns.press("ArrowRight");
  await expect(columns).toHaveAttribute("aria-valuenow", ratio[0]!);

  await runNotebookAction(notebook, "切换为只读模式");
  await page.reload();
  await expect(block.getByText("复核路径", { exact: true })).toBeVisible();
  await expect(cards.nth(1).getByText("正文段落 8", { exact: true })).toBeVisible();
  await expect(block.getByText("需要补充", { exact: true })).toBeVisible();
  await expect(block.getByText("需要补充", { exact: true })).toHaveCSS("width", "190px");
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

  await expect.poll(async () => {
    const frame = (await block.boundingBox())!;
    const label = (await block.getByText("需要补充", { exact: true }).boundingBox())!;
    return label.x >= frame.x && label.x + label.width <= frame.x + frame.width;
  }).toBe(true);

  await page.setViewportSize({ width: 1440, height: 960 });
  await enableNotebookEditing(notebook);
  await cards.nth(2).getByRole("button", { name: "删除步骤" }).click();
  await expect(cards).toHaveCount(2);
  await expect(block.locator(".research-flow-wire")).toHaveCount(0);
});

test("locks flow geometry across reload and keeps content editable", async ({ page }) => {
  const note = { ...createResearchNote("锁定流程布局"), blocks: [{
    id: "locked-layout", type: "flow", title: "处理流程", groupHeight: 380,
    steps: [{ id: "a", title: "准备", text: "确认材料" }, { id: "b", title: "执行", text: "" }],
    layout: [{ direction: "rows" }, { stepId: "a" }, { stepId: "b" }],
    edges: [{ id: "next", source: "a", sourcePort: "bottom", target: "b", targetPort: "top", label: "完成准备" }],
  }] };
  const initial = { ...createNotebookFixture(), notes: [note], view: "notes" as const, activeNoteId: note.id };
  await page.addInitScript(state => {
    if (localStorage.getItem("flow-lock-seeded")) return;
    localStorage.setItem("mewiki:research-notebook", JSON.stringify(state));
    localStorage.setItem("flow-lock-seeded", "1");
  }, initial);
  await page.goto("/");
  const notebook = page.getByTestId("research-notebook");
  await enableNotebookEditing(notebook);
  const flow = page.locator(".research-flow-block");
  const lock = flow.getByRole("button", { name: "锁定布局", exact: true });
  const groupResize = flow.getByRole("separator", { name: "调整流程组高度" });
  const label = flow.getByRole("button", { name: /^编辑连线/ });
  await expect(groupResize).toBeVisible();
  await lock.click();
  await expect(lock).toHaveAttribute("aria-pressed", "true");
  await expect(flow.getByRole("button", { name: "自动布局" })).toBeDisabled();
  await expect(flow.getByRole("button", { name: "横切，上下放置" })).toBeDisabled();
  await expect(flow.getByRole("separator")).toHaveCount(0);
  await expect(flow.getByRole("button", { name: "交换步骤位置" })).toHaveCount(0);
  await expect(flow.getByRole("button", { name: "删除步骤" })).toHaveCount(0);
  await expect(flow.locator("[data-drag-axis], [data-flow-port]")).toHaveCount(0);
  const before = await label.boundingBox();
  await label.press("ArrowRight");
  expect((await label.boundingBox())!.x).toBeCloseTo(before!.x);

  await flow.getByRole("textbox", { name: "步骤名称" }).first().fill("准备材料");
  await label.click();
  const editor = flow.getByRole("dialog", { name: "编辑连线" });
  await expect(editor.getByRole("button", { name: "删除连线" })).toHaveCount(0);
  await editor.getByRole("textbox", { name: "连线文字" }).fill("材料齐全");
  await editor.getByRole("textbox", { name: "连线文字" }).press("Enter");
  await expect(label).toHaveText("材料齐全");

  await page.reload();
  await expect(lock).toHaveAttribute("aria-pressed", "true");
  await expect(groupResize).toHaveCount(0);
  await expect(flow.getByRole("textbox", { name: "步骤名称" }).first()).toHaveValue("准备材料");
  await expect(label).toHaveText("材料齐全");
  await lock.click();
  await expect(lock).toHaveAttribute("aria-pressed", "false");
  await expect(groupResize).toBeVisible();
  await expect(flow.getByRole("button", { name: "自动布局" })).toBeEnabled();
  await expect(flow.locator("[data-drag-axis]")).not.toHaveCount(0);
});

test("fits step bodies once and leaves the new layout editable and saved", async ({ page }) => {
  const paragraphs = Array.from({ length: 16 }, (_, index) => "复核记录 " + (index + 1) + "，信息核对后保留完整说明。").join("\n\n");
  const note = { ...createResearchNote("自动布局验收"), blocks: [{
    id: "auto-layout", type: "flow", title: "复核流程", groupHeight: 360,
    steps: [
      { id: "a", title: "收集", text: "保留来源。" },
      { id: "b", title: "复核", text: paragraphs, bounds: { left: 0.08, right: 0.06, top: 0.1, bottom: 0.2, regionHeight: 120 } },
      { id: "c", title: "完成", text: "记录结论。" },
    ],
    layout: [{ direction: "columns", ratio: 0.4 }, { stepId: "a" },
      { direction: "rows", ratio: 0.65 }, { stepId: "b" }, { stepId: "c" }],
    edges: [{ id: "next", source: "b", sourcePort: "bottom", target: "c", targetPort: "top", label: "" }],
  }] };
  const initial = { ...createNotebookFixture(), notes: [note], view: "notes" as const, activeNoteId: note.id };
  await page.addInitScript(state => {
    if (localStorage.getItem("auto-layout-flow-seeded")) return;
    localStorage.setItem("mewiki:research-notebook", JSON.stringify(state));
    localStorage.setItem("auto-layout-flow-seeded", "1");
  }, initial);
  await page.goto("/");
  const notebook = page.getByTestId("research-notebook");
  await enableNotebookEditing(notebook);
  const flow = page.locator(".research-flow-block");
  const arrange = flow.getByRole("button", { name: "自动布局", exact: true });
  const group = flow.getByRole("group", { name: "流程组" });
  const upper = flow.locator('[data-flow-step="b"]');
  const body = upper.locator(".research-flow-body-scroll");
  const overflowing = () => body.evaluate(element => element.scrollHeight > element.clientHeight + 1);
  const shares = async () => {
    const regions = flow.locator(".research-flow-region");
    const [a, b, c] = await Promise.all([0, 1, 2].map(index => regions.nth(index).boundingBox()));
    return [a!.width / (a!.width + b!.width), b!.height / (b!.height + c!.height)];
  };
  const manualHeight = (await group.boundingBox())!.height;
  await expect.poll(overflowing).toBe(true);
  await arrange.click();
  await expect.poll(overflowing).toBe(false);
  expect((await group.boundingBox())!.height).toBeGreaterThan(manualHeight);
  const allocated = await shares();
  expect(allocated[0]).toBeCloseTo(0.5, 2);
  expect(allocated[1]).toBeGreaterThan(0.8);
  const shortFrame = flow.locator('[data-flow-step="a"] > .research-callout');
  expect((await shortFrame.boundingBox())!.height).toBeLessThan((await group.boundingBox())!.height / 2);
  const regions = await flow.locator(".research-flow-region").all();
  const [left, top, bottom] = await Promise.all(regions.map(region => region.boundingBox()));
  expect(left!.x).toBeLessThan(top!.x);
  expect(top!.x).toBeCloseTo(bottom!.x, 0);
  expect(top!.y + top!.height).toBeCloseTo(bottom!.y, 0);
  const resizeGroup = flow.getByRole("separator", { name: "调整流程组高度" });
  const divider = flow.getByRole("separator", { name: "调整上下分块大小" });
  await expect(resizeGroup).toBeVisible();
  await expect(upper.getByRole("separator", { name: "复核 · 调整下边框" })).toBeVisible();
  await expect(arrange).not.toHaveAttribute("aria-pressed");

  const fittedHeight = (await group.boundingBox())!.height;
  await divider.press("ArrowUp");
  await expect.poll(async () => (await shares())[1]).toBeLessThan(allocated[1] - 0.03);
  await resizeGroup.press("ArrowDown");
  await expect.poll(async () => (await group.boundingBox())!.height).toBeCloseTo(fittedHeight + 12, 0);
  const adjusted = await shares();

  await page.reload();
  await expect(resizeGroup).toBeVisible();
  await expect.poll(async () => (await shares())[1]).toBeCloseTo(adjusted[1], 2);
  expect((await group.boundingBox())!.height).toBeCloseTo(fittedHeight + 12, 0);
  await arrange.click();
  await expect.poll(overflowing).toBe(false);
  await expect.poll(async () => (await shares())[1]).toBeCloseTo(allocated[1], 2);
  await runNotebookAction(notebook, "切换为只读模式");
  await page.reload();
  await expect.poll(overflowing).toBe(false);
  await expect(flow.locator(".research-flow-wire")).toHaveCount(1);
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

test("moves a wire away from its cards and positions its label independently", async ({ page }) => {
  const note = { ...createResearchNote("手动调整连线"), blocks: [{
    id: "flow-wire-position", type: "flow", title: "采样链路",
    steps: [{ id: "a", title: "采样", text: "采集状态" }, { id: "b", title: "转发", text: "发送状态" }],
    layout: [{ direction: "columns" }, { stepId: "a" }, { stepId: "b" }],
    edges: [{ id: "sampling", source: "a", sourcePort: "top", target: "b", targetPort: "top", label: "状态演进采样" }],
  }] };
  const initial = { ...createNotebookFixture(), notes: [note], view: "notes" as const, activeNoteId: note.id };
  await page.addInitScript(state => {
    if (localStorage.getItem("wire-position-seeded")) return;
    localStorage.setItem("mewiki:research-notebook", JSON.stringify(state));
    localStorage.setItem("wire-position-seeded", "1");
  }, initial);
  await page.goto("/");
  const notebook = page.getByTestId("research-notebook");
  await enableNotebookEditing(notebook);
  const flow = page.locator(".research-flow-block");
  const path = flow.locator(".research-flow-wire");
  const span = flow.locator('line[data-drag-axis="horizontal"]');
  const labelButton = flow.getByRole("button", { name: "编辑连线 · 采样 → 转发" });
  const panel = flow.getByRole("dialog", { name: "编辑连线" });
  await expect(path).toHaveAttribute("d", /^M/);
  const original = await path.getAttribute("d");
  const coordinates = (data: string) => data.match(/-?[\d.]+/g)!.map(Number);
  const drag = async (x: number, y: number, dx: number, dy: number) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 10 });
    await page.mouse.up();
  };
  const segment = await span.boundingBox();
  await drag(segment!.x + segment!.width / 4, segment!.y, 0, -42);
  await expect(path).not.toHaveAttribute("d", original!);
  const shifted = await path.getAttribute("d");
  const shiftedPoints = coordinates(shifted!);
  const originalPoints = coordinates(original!);
  expect(shiftedPoints.slice(0, 2)).toEqual(originalPoints.slice(0, 2));
  expect(shiftedPoints.slice(-2)).toEqual(originalPoints.slice(-2));
  expect(shiftedPoints[3]).toBeCloseTo(originalPoints[3] - 42, 1);
  await expect(panel).toBeHidden();

  const before = (await labelButton.boundingBox())!;
  await drag(before.x + before.width / 2, before.y + before.height / 2, 54, 15);
  await expect(path).toHaveAttribute("d", shifted!);
  await expect(panel).toBeHidden();
  const after = (await labelButton.boundingBox())!;
  expect(after.x - before.x).toBeCloseTo(54, 0);
  expect(after.y - before.y).toBeCloseTo(15, 0);

  await runNotebookAction(notebook, "切换为只读模式");
  await page.reload();
  await expect(path).toHaveAttribute("d", /^M/);
  await expect(flow.locator("line[data-drag-axis]")).toHaveCount(0);
  const readingLabel = flow.locator(".research-flow-edge-label");
  await expect(readingLabel).toHaveText("状态演进采样");
  const readingPath = coordinates((await path.getAttribute("d"))!);
  expect(readingPath[1] - readingPath[3]).toBeCloseTo(54, 1);
  const readingArea = (await flow.locator(".research-flow-layout").boundingBox())!;
  const savedLabel = (await readingLabel.boundingBox())!;
  expect(savedLabel.x + savedLabel.width / 2 - readingArea.x - (readingPath[2] + readingPath[4]) / 2).toBeCloseTo(54, 0);
  expect(savedLabel.y + savedLabel.height / 2 - readingArea.y - readingPath[3]).toBeCloseTo(15, 0);

  await enableNotebookEditing(notebook);
  const leg = (await flow.locator('line[data-drag-axis="vertical"]').first().boundingBox())!;
  await drag(leg.x, leg.y + leg.height / 2, -8, 0);
  await expect(flow.locator("line[data-drag-axis]")).toHaveCount(5);
  const shortBend = span.last();
  const bend = (await shortBend.boundingBox())!;
  expect(Math.abs(Number(await shortBend.getAttribute("x2")) - Number(await shortBend.getAttribute("x1")))).toBeCloseTo(8, 1);
  const beforeShortMove = coordinates((await path.getAttribute("d"))!);
  await drag(bend.x + bend.width / 2, bend.y + bend.height / 2, 0, -9);
  const checkOffsets = async () => {
    const points = coordinates((await path.getAttribute("d"))!);
    expect(points[0] - points[4]).toBeCloseTo(8, 1);
    expect(points[1] - points[7]).toBeCloseTo(54, 1);
    expect(points[3]).toBeCloseTo(beforeShortMove[3] - 9, 1);
  };
  await checkOffsets();
  await page.reload();
  await expect(flow.locator("line[data-drag-axis]")).toHaveCount(5);
  await checkOffsets();
  await labelButton.click();
  await panel.getByRole("button", { name: "恢复自动走线和标签位置" }).click();
  await expect.poll(async () => {
    const points = coordinates((await path.getAttribute("d"))!);
    return points[1] - points[3];
  }).toBe(12);
  await expect(panel.getByRole("button", { name: "恢复自动走线和标签位置" })).toHaveCount(0);
});

test("merges an aligned wire segment and removes a dogleg without moving its ports", async ({ page }) => {
  const note = { ...createResearchNote("简化连线"), blocks: [{
    id: "flow-straighten", type: "flow", title: "状态链路",
    steps: [{ id: "a", title: "采样", text: "" }, { id: "b", title: "转发", text: "" }],
    layout: [{ direction: "rows" }, { stepId: "a" }, { stepId: "b" }],
    edges: [{ id: "sampling", source: "a", sourcePort: "bottom", target: "b", targetPort: "top", label: "状态包", labelWidth: 150 }],
  }] };
  const initial = { ...createNotebookFixture(), notes: [note], view: "notes" as const, activeNoteId: note.id };
  await page.addInitScript(state => {
    if (localStorage.getItem("wire-straightening-seeded")) return;
    localStorage.setItem("mewiki:research-notebook", JSON.stringify(state));
    localStorage.setItem("wire-straightening-seeded", "1");
  }, initial);
  await page.goto("/");
  const notebook = page.getByTestId("research-notebook");
  await enableNotebookEditing(notebook);
  const flow = page.locator(".research-flow-block");
  const wire = flow.locator(".research-flow-wire");
  const segments = flow.locator("line[data-drag-axis]");
  const vertical = flow.locator('line[data-drag-axis="vertical"]').first();
  const label = flow.getByRole("button", { name: "编辑连线 · 采样 → 转发" });
  const dragRight = async (target: Locator, dx: number) => {
    const box = (await target.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y, { steps: 10 });
    await page.mouse.up();
  };

  await expect(segments).toHaveCount(1);
  const original = (await wire.getAttribute("d"))!;
  await dragRight(label, 110);
  await dragRight(vertical, 32);
  await expect(segments).toHaveCount(5);
  await dragRight(vertical, -28);
  await expect(wire).toHaveAttribute("d", original);
  await expect(segments).toHaveCount(1);

  await dragRight(vertical, 32);
  await expect(segments).toHaveCount(5);
  await label.click();
  await flow.getByRole("button", { name: "消除多余折线" }).click();
  await expect(wire).toHaveAttribute("d", original);
  await expect(label).toHaveText("状态包");
  await expect(label).toHaveCSS("width", "150px");

  await page.reload();
  await expect(segments).toHaveCount(1);
  await expect(wire).toHaveAttribute("d", original);
});

test("drags either endpoint onto a different port while preserving the connection", async ({ page }) => {
  const note = { ...createResearchNote("连线换接"), blocks: [{
    id: "flow-reconnect", type: "flow", title: "换接验收",
    steps: [{ id: "a", title: "采样", text: "" }, { id: "b", title: "转发", text: "" }, { id: "c", title: "接收", text: "" }],
    layout: [{ direction: "rows" }, { stepId: "a" }, { direction: "rows" }, { stepId: "b" }, { stepId: "c" }],
    edges: [
      { id: "forward", source: "a", sourcePort: "bottom", target: "b", targetPort: "top", label: "状态包" },
      { id: "other", source: "a", sourcePort: "bottom", target: "c", targetPort: "right", label: "已有连线" },
    ],
  }] };
  const initial = { ...createNotebookFixture(), notes: [note], view: "notes" as const, activeNoteId: note.id };
  await page.addInitScript(state => {
    if (localStorage.getItem("reconnect-flow-seeded")) return;
    localStorage.setItem("mewiki:research-notebook", JSON.stringify(state));
    localStorage.setItem("reconnect-flow-seeded", "1");
  }, initial);
  await page.goto("/");
  const notebook = page.getByTestId("research-notebook");
  await enableNotebookEditing(notebook);
  const flow = page.locator(".research-flow-block");
  const port = (step: string, side: string) => flow.locator('[data-flow-step="' + step + '"] [data-flow-port="' + side + '"]');
  const edges = () => page.evaluate(noteId => JSON.parse(localStorage.getItem("mewiki:research-notebook")!).notes.find((note: { id: string }) => note.id === noteId).blocks[0].edges, note.id);
  const initialEdges = await edges();
  await flow.getByRole("button", { name: "编辑连线 · 采样 → 转发" }).click();
  const target = flow.getByRole("button", { name: "更换连线终点" });
  const source = flow.getByRole("button", { name: "更换连线起点" });
  await expect(target).toBeVisible({ timeout: 3000 });
  await joinPorts(page, target, port("c", "right"));
  expect(await edges()).toEqual(initialEdges);
  await joinPorts(page, target, port("c", "top"));
  await expect.poll(edges).toEqual([{ ...initialEdges[0], target: "c" }, initialEdges[1]]);
  await joinPorts(page, source, port("c", "left"));
  expect(await edges()).toEqual([{ ...initialEdges[0], target: "c" }, initialEdges[1]]);
  await joinPorts(page, source, port("b", "bottom"));
  await expect.poll(edges).toEqual([{ ...initialEdges[0], source: "b", target: "c" }, initialEdges[1]]);
  await expect(flow.getByRole("button", { name: "编辑连线 · 转发 → 接收" })).toHaveText("状态包");

  await target.press("Enter");
  await port("c", "left").press("Enter");
  await expect.poll(edges).toEqual([{ ...initialEdges[0], source: "b", target: "c", targetPort: "left" }, initialEdges[1]]);
  await runNotebookAction(notebook, "切换为只读模式");
  await page.reload();
  await expect(flow.getByText("状态包", { exact: true })).toBeVisible();
  await expect(flow.getByRole("button", { name: "更换连线终点" })).toHaveCount(0);
  expect(await edges()).toEqual([{ ...initialEdges[0], source: "b", target: "c", targetPort: "left" }, initialEdges[1]]);
});

test("shrinks the group past the proportional minimum of a short row", async ({ page }) => {
  const note = { ...createResearchNote("紧凑流程验收"), blocks: [{
    id: "compact-flow", type: "flow", title: "紧凑流程", groupHeight: 720,
    steps: ["a", "b", "c", "d"].map(id => ({ id, title: id, text: "一行正文" })),
    layout: [{ direction: "rows", ratio: 0.15 }, { stepId: "a" },
      { direction: "rows", ratio: 0.18 }, { stepId: "b" },
      { direction: "rows", ratio: 0.22 }, { stepId: "c" }, { stepId: "d" }],
    edges: [],
  }] };
  await page.addInitScript(state => {
    if (!localStorage.getItem("mewiki:research-notebook")) {
      localStorage.setItem("mewiki:research-notebook", JSON.stringify(state));
    }
  }, { ...createNotebookFixture(), notes: [note], view: "notes" as const, activeNoteId: note.id });
  await page.goto("/");
  await enableNotebookEditing(page.getByTestId("research-notebook"));
  const group = page.getByRole("group", { name: "流程组" });
  const resize = group.getByRole("separator", { name: "调整流程组高度" });
  await resize.scrollIntoViewIfNeeded();
  const box = (await resize.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 310, { steps: 12 });
  await page.mouse.up();
  await expect(resize).toHaveAttribute("aria-valuenow", "432");
  const regions = group.locator(".research-flow-region");
  for (const region of await regions.all()) {
    expect((await region.boundingBox())!.height).toBeCloseTo(108, 0);
  }
  await page.reload();
  await expect.poll(async () => (await group.boundingBox())?.height).toBeCloseTo(432, 0);
});
