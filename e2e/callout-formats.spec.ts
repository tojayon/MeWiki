import { expect, test } from "@playwright/test";
import { defaultCalloutAppearance } from "../src/domain/researchCallout.ts";
import { createResearchNote } from "../src/domain/researchNotebook.ts";
import { createNotebookFixture } from "../src/domain/testUtils/notebook.ts";

test("shows edge actions for the clicked block without revealing them on hover", async ({ page }) => {
  const note = { ...createResearchNote("边缘操作显示"), id: "edge-actions-note", library: "research" as const, blocks: [
    { id: "edge-paragraph", type: "paragraph" as const, text: "点击此行。" },
    { id: "edge-quote", type: "markdown" as const, kind: "quote" as const, text: "> 引用操作" },
    { id: "edge-table", type: "markdown" as const, kind: "table" as const, text: "| A | B |\n| --- | --- |\n| 1 | 2 |" },
    { id: "edge-callout", type: "callout" as const, title: "提示", text: "", appearance: defaultCalloutAppearance },
    { id: "edge-callout-nested", type: "callout" as const, title: "嵌套提示", text: "", appearance: defaultCalloutAppearance,
      blocks: [{ id: "edge-nested-formula", type: "formula" as const, tex: "z=3" }] },
    { id: "edge-formula", type: "formula" as const, tex: "x=1" },
  ] };
  const state = { ...createNotebookFixture(), notes: [note], view: "notes" as const, activeNoteId: note.id, open: true };
  await page.route(/\/api\/research-library\/catalog(?:\?|$)/, route => route.fulfill({ json: {
    libraries: [{ id: "default", name: "默认资料库", directory: null }], contextDefaults: {},
  } }));
  await page.route(/\/api\/research-library(?:\?|$)/, route => route.fulfill({ json: { directory: null, file: null } }));
  await page.addInitScript(snapshot => {
    localStorage.setItem("mewiki:research-notebook", JSON.stringify(snapshot));
    localStorage.setItem("mewiki:locale", "zh-CN");
    localStorage.setItem("mewiki:research-notebook-mode", "edit");
    localStorage.setItem("mewiki:research-notebook-sidebar-collapsed", "true");
    localStorage.setItem("mewiki:research-notebook-outline-collapsed", "true");
  }, state);
  await page.goto("/?page=research-notebook");
  const panel = page.getByTestId("research-notebook");
  const paragraph = panel.locator('[data-block-id="edge-paragraph"]');
  const quote = panel.locator('[data-block-id="edge-quote"]');
  const table = panel.locator('[data-block-id="edge-table"]');
  const callout = panel.locator('[data-block-id="edge-callout"]');
  const nestedCallout = panel.locator('[data-block-id="edge-callout-nested"]');
  const nestedFormula = nestedCallout.locator('[data-block-id="edge-nested-formula"]');
  const formula = panel.locator('[data-block-id="edge-formula"]');
  const edgeActions = [
    paragraph.locator(".research-block-insert-trigger"),
    paragraph.locator(".research-remove-block"),
    quote.getByRole("button", { name: "编辑 Markdown 源码", exact: true }),
    table.getByRole("button", { name: "表格操作", exact: true }),
    table.getByRole("button", { name: "编辑表格源码", exact: true }),
    callout.locator(".research-callout-settings-button"),
    callout.locator(":scope > .research-remove-block"),
    callout.locator(".research-note-insert-tail .research-block-insert-trigger"),
    formula.locator(".research-formula-copy-button"),
    formula.locator(".research-formula-edit-button"),
    formula.locator(".research-formula-settings-button"),
    formula.locator(":scope > .research-remove-block"),
  ];
  await callout.hover();
  await expect.poll(() => Promise.all(edgeActions.map(action => action.evaluate(element => getComputedStyle(element).opacity)))).toEqual(
    Array(edgeActions.length).fill("0"),
  );

  await paragraph.getByText("点击此行。", { exact: true }).click();
  await expect.poll(() => Promise.all(edgeActions.map(action => action.evaluate(element => getComputedStyle(element).opacity)))).toEqual([
    "1", "1", "0", "0", "0", "0", "0", "0", "0", "0", "0", "0",
  ]);
  await formula.hover();
  await expect.poll(() => Promise.all(edgeActions.map(action => action.evaluate(element => getComputedStyle(element).opacity)))).toEqual([
    "1", "1", "0", "0", "0", "0", "0", "0", "0", "0", "0", "0",
  ]);
  await quote.getByText("引用操作", { exact: true }).hover();
  await expect(quote.getByRole("button", { name: "编辑 Markdown 源码", exact: true })).toHaveCSS("opacity", "0");
  await quote.getByText("引用操作", { exact: true }).click();
  await expect(quote.getByRole("button", { name: "编辑 Markdown 源码", exact: true })).toHaveCSS("opacity", "1");
  await table.locator("td").first().click();
  await expect(table.getByRole("button", { name: "表格操作", exact: true })).toHaveCSS("opacity", "1");
  await expect(table.getByRole("button", { name: "编辑表格源码", exact: true })).toHaveCSS("opacity", "1");
  await expect(quote.getByRole("button", { name: "编辑 Markdown 源码", exact: true })).toHaveCSS("opacity", "0");
  await callout.locator(".research-callout-label").click();
  await expect(callout.locator(".research-callout-settings-button")).toHaveCSS("opacity", "1");
  await expect(callout.locator(":scope > .research-remove-block")).toHaveCSS("opacity", "1");
  await expect(callout.locator(".research-note-insert-tail .research-block-insert-trigger")).toHaveCSS("opacity", "1");
  await expect(table.getByRole("button", { name: "表格操作", exact: true })).toHaveCSS("opacity", "0");
  await nestedCallout.locator(".research-callout-label").hover();
  await expect(nestedCallout.locator(".research-callout-settings-button")).toHaveCSS("opacity", "0");
  await expect(nestedFormula.locator(".research-formula-edit-button")).toHaveCSS("opacity", "0");
  await nestedFormula.getByLabel("公式预览", { exact: true }).click();
  await expect(nestedFormula.locator(".research-formula-edit-button")).toHaveCSS("opacity", "1");
  await expect(nestedFormula.locator(".research-formula-settings-button")).toHaveCSS("opacity", "1");
  await expect(nestedFormula.locator(":scope > .research-remove-block")).toHaveCSS("opacity", "1");
  await expect(nestedCallout.locator(".research-callout-settings-button")).toHaveCSS("opacity", "0");
  await expect(nestedCallout.locator(":scope > .research-remove-block")).toHaveCSS("opacity", "0");
  await formula.getByLabel("公式预览", { exact: true }).click();
  await expect.poll(() => Promise.all(edgeActions.map(action => action.evaluate(element => getComputedStyle(element).opacity)))).toEqual([
    "0", "0", "0", "0", "0", "0", "0", "0", "1", "1", "1", "1",
  ]);
});

for (const width of [1440, 390]) test("reuses saved Callout formats at " + width + "px", async ({ page }) => {
  await page.setViewportSize({ width, height: 960 });
  const note = { ...createResearchNote("定理格式检查"), id: "format-note", library: "research" as const, blocks: [
    { id: "source-callout", type: "callout" as const, title: "定理", text: "**假设**\n\n**结论**", appearance: {
      ...defaultCalloutAppearance, labelBackground: "#712856", backgroundColor: "#fff4ee", borderStyle: "dashed" as const, borderWidth: 2,
    } },
  ] };
  const state = { ...createNotebookFixture(), notes: [note], view: "notes" as const, activeNoteId: note.id, open: true };
  await page.route(/\/api\/research-library\/catalog(?:\?|$)/, route => route.fulfill({ json: {
    libraries: [{ id: "default", name: "默认资料库", directory: null }, { id: "other", name: "独立资料库", directory: null }],
    contextDefaults: {},
  } }));
  await page.route(/\/api\/research-library(?:\?|$)/, route => route.fulfill({ json: { directory: null, file: null } }));
  await page.addInitScript(snapshot => {
    if (!localStorage.getItem("mewiki:research-notebook")) localStorage.setItem("mewiki:research-notebook", JSON.stringify(snapshot));
    if (!localStorage.getItem("mewiki:library:other:notebook")) localStorage.setItem("mewiki:library:other:notebook", JSON.stringify(snapshot));
    localStorage.setItem("mewiki:locale", "zh-CN");
    localStorage.setItem("mewiki:research-notebook-mode", "edit");
    localStorage.setItem("mewiki:research-notebook-sidebar-collapsed", "true");
    localStorage.setItem("mewiki:research-notebook-outline-collapsed", "true");
  }, state);
  await page.goto("/?page=research-notebook");
  const panel = page.getByTestId("research-notebook");
  const source = panel.locator('[data-block-id="source-callout"]');
  const settings = panel.getByRole("dialog", { name: "Callout 设置", exact: true });
  const savedFormats = settings.getByRole("combobox", { name: "应用收藏格式", exact: true });
  const subtitle = source.locator(".research-callout-subtitle");
  await expect(subtitle).toHaveCount(0);
  await source.hover();
  await source.getByRole("button", { name: "Callout 设置", exact: true }).click();
  await expect(savedFormats).toHaveCount(0);
  await settings.getByRole("textbox", { name: "副标题", exact: true }).fill("连续时间 CARE");
  await expect(subtitle).toHaveText("连续时间 CARE");
  await settings.getByRole("textbox", { name: "副标题背景色 HEX", exact: true }).fill("#f1e4cb");
  await settings.getByRole("textbox", { name: "副标题文字色 HEX", exact: true }).fill("#57380d");
  await settings.getByRole("button", { name: "关闭 Callout 设置", exact: true }).click();
  await expect(subtitle).toHaveCSS("background-color", "rgb(241, 228, 203)");
  await expect(subtitle).toHaveCSS("color", "rgb(87, 56, 13)");
  const [titleBox, subtitleBox] = await Promise.all([source.locator(".research-callout-label").first().boundingBox(), subtitle.boundingBox()]);
  expect(subtitleBox!.x).toBeGreaterThanOrEqual(titleBox!.x + titleBox!.width);
  expect(Math.abs(subtitleBox!.y - titleBox!.y)).toBeLessThan(1);
  const saveFormat = async (name: string, includeText = false, update = false) => {
    await source.hover();
    await source.getByRole("button", { name: "Callout 设置", exact: true }).click();
    await settings.getByRole("button", { name: "收藏格式", exact: true }).click();
    const title = settings.getByRole("textbox", { name: "收藏名称", exact: true });
    await title.fill(name);
    const keep = settings.getByRole("checkbox", { name: "保留正文", exact: true });
    await expect(keep).not.toBeChecked();
    if (includeText) await keep.check();
    await settings.getByRole("button", { name: update ? "更新收藏格式" : "保存收藏格式", exact: true }).click();
    await expect(settings).toBeHidden();
  };
  await saveFormat("定理外观");
  await saveFormat("定理提纲", true);
  await page.reload();

  const picker = panel.getByRole("dialog", { name: "插入笔记内容", exact: true });
  const tail = panel.getByRole("button", { name: "在笔记末尾插入", exact: true });
  const choose = async (name: string, fromTail = true) => {
    if (fromTail) await tail.click();
    const search = picker.getByRole("textbox", { name: "搜索插入内容", exact: true });
    await search.fill(name);
    await search.press("ArrowDown");
    await expect(picker.getByRole("group", { name: "收藏格式", exact: true }).getByRole("button", { name, exact: true })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(picker).toBeHidden();
  };
  const blocks = () => page.evaluate(() => JSON.parse(localStorage.getItem("mewiki:research-notebook")!).notes.find((item: { id: string }) => item.id === "format-note").blocks);
  await choose("定理外观");
  await expect.poll(async () => (await blocks()).length).toBe(2);
  const blank = (await blocks())[1];
  expect(blank).toMatchObject({ title: "定理", text: "", appearance: note.blocks[0].appearance });
  expect(blank.subtitle).toEqual({ text: "连续时间 CARE", backgroundColor: "#f1e4cb", color: "#57380d" });
  await expect(panel.locator(".research-callout-subtitle").filter({ hasText: "连续时间 CARE" })).toHaveCount(2);
  expect(blank.id).not.toBe(note.blocks[0].id);
  const blankCallout = panel.locator(`[data-block-id="${blank.id}"]`);
  const insertChild = blankCallout.getByRole("button", { name: "在提示块中插入", exact: true });
  await expect(blankCallout.getByRole("textbox", { name: "Callout 正文", exact: true })).toHaveCount(0);
  await expect(insertChild).toBeFocused();
  await insertChild.click();
  await picker.getByRole("button", { name: "公式", exact: true }).click();
  await expect(blankCallout.locator("[data-formula-id]")).toHaveCount(1);
  await expect(blankCallout.getByRole("textbox", { name: "Callout 正文", exact: true })).toHaveCount(0);
  const blankWithFormula = (await blocks())[1];

  await source.getByRole("button", { name: "内容块操作", exact: true }).click();
  await panel.getByRole("button", { name: "下方插入", exact: true }).click();
  await choose("定理提纲", false);
  await expect.poll(async () => (await blocks()).length).toBe(3);
  const outline = (await blocks())[1];
  expect(outline).toMatchObject({ title: "定理", text: "**假设**\n\n**结论**", appearance: note.blocks[0].appearance });
  expect(new Set((await blocks()).map((block: { id: string }) => block.id)).size).toBe(3);

  await source.hover();
  await source.getByRole("button", { name: "Callout 设置", exact: true }).click();
  await settings.getByRole("textbox", { name: "标签背景色 HEX", exact: true }).fill("#145a57");
  await settings.getByRole("button", { name: "关闭 Callout 设置", exact: true }).click();
  await saveFormat("定理外观", false, true);
  await choose("定理外观");
  await expect.poll(async () => (await blocks()).length).toBe(4);
  const [changed, retainedOutline, retainedBlank, updated] = await blocks();
  expect(changed.appearance.labelBackground).toBe("#145a57");
  expect(retainedOutline).toEqual(outline);
  expect(retainedBlank).toEqual(blankWithFormula);
  expect(updated.appearance.labelBackground).toBe("#145a57");

  await blankCallout.getByRole("button", { name: "Callout 设置", exact: true }).click();
  const labelInput = settings.getByRole("textbox", { name: "标签文字", exact: true });
  const subtitleInput = settings.getByRole("textbox", { name: "副标题", exact: true });
  await labelInput.fill("临时标题");
  await subtitleInput.fill("临时副标题");
  await savedFormats.selectOption({ label: "定理外观" });
  await expect(blankCallout.locator(".research-callout-label").first()).toHaveCSS("background-color", "rgb(20, 90, 87)");
  await savedFormats.selectOption({ label: "定理提纲" });
  await expect(labelInput).toHaveValue("定理");
  await expect(subtitleInput).toHaveValue("连续时间 CARE");
  await expect.poll(async () => (await blocks())[2]).toEqual(blankWithFormula);
  await settings.getByRole("button", { name: "关闭 Callout 设置", exact: true }).click();

  await tail.click();
  await picker.getByRole("button", { name: "移除收藏格式“定理提纲”", exact: true }).click();
  await expect(picker.getByRole("button", { name: "定理提纲", exact: true })).toHaveCount(0);
  await expect(picker.getByRole("button", { name: "定理外观", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await source.hover();
  await source.getByRole("button", { name: "Callout 设置", exact: true }).click();
  if (width === 390) {
    await subtitleInput.fill("连续时间代数 Riccati 方程".repeat(12));
    const frame = (await source.locator(".research-callout").boundingBox())!;
    const title = (await source.locator(".research-callout-label").first().boundingBox())!;
    const wrapped = (await subtitle.boundingBox())!;
    expect(wrapped.y).toBeGreaterThan(title.y);
    expect(wrapped.x + wrapped.width).toBeLessThanOrEqual(frame.x + frame.width);
  }
  await subtitleInput.fill("");
  await expect(subtitle).toHaveCount(0);
  await page.reload();
  await expect(subtitle).toHaveCount(0);
  await expect(panel.locator(".research-callout-subtitle").first()).toHaveText("连续时间 CARE");
  await page.reload();
  expect((await blocks())[1]).toEqual(outline);
  await expect(blankCallout.locator("[data-formula-id]")).toHaveCount(1);
  await expect(blankCallout.getByRole("textbox", { name: "Callout 正文", exact: true })).toHaveCount(0);
  const outlineCallout = panel.locator(`[data-block-id="${outline.id}"]`);
  await outlineCallout.getByRole("button", { name: "Callout 设置", exact: true }).click();
  await savedFormats.selectOption({ label: "定理外观" });
  await expect.poll(async () => (await blocks())[1]).toEqual({ ...outline, appearance: updated.appearance });
  await settings.getByRole("button", { name: "关闭 Callout 设置", exact: true }).click();
  await outlineCallout.getByRole("button", { name: "在提示块中插入", exact: true }).click();
  await picker.getByRole("button", { name: "公式", exact: true }).click();
  const outlineFormula = outlineCallout.locator("[data-formula-id]");
  const outlineFormulaId = await outlineFormula.getAttribute("data-formula-id");
  await outlineCallout.getByText("假设", { exact: true }).click();
  const outlineBody = outlineCallout.getByRole("textbox", { name: "Callout 正文", exact: true });
  await outlineBody.press("Control+a");
  await outlineBody.press("Backspace");
  await outlineBody.press("Escape");
  await expect(outlineBody).toHaveCount(0);
  await expect.poll(async () => (await blocks())[1].text).toBe("");
  await expect(outlineFormula).toHaveAttribute("data-formula-id", outlineFormulaId!);
  await expect(outlineCallout.getByRole("button", { name: "在提示块中插入", exact: true })).toBeVisible();
  await tail.click();
  await expect(picker.getByRole("button", { name: "定理提纲", exact: true })).toHaveCount(0);
  await expect(picker.getByRole("button", { name: "定理外观", exact: true })).toBeVisible();

  await page.goto("/?page=research-notebook&library=other");
  await expect(source).toBeVisible();
  await source.getByRole("button", { name: "Callout 设置", exact: true }).click();
  await expect(savedFormats).toHaveCount(0);
  await settings.getByRole("button", { name: "关闭 Callout 设置", exact: true }).click();
  await tail.click();
  await expect(picker.getByRole("group", { name: "收藏格式", exact: true })).toHaveCount(0);
  await expect(picker.getByRole("button", { name: "Callout 提示框", exact: true })).toBeVisible();
});
