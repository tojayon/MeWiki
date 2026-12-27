import { expect, test, type Page } from "@playwright/test";
import { createNotebookFixture } from "../src/domain/testUtils/notebook.ts";
import { createResearchNote } from "../src/domain/researchNotebook.ts";
import { createSymbolEntry } from "../src/domain/researchDictionary.ts";
import { expectEditorSource, pasteEditorMarkdown } from "./helpers/referenceEditor.ts";
import { runNotebookAction } from "./helpers/researchNotebook.ts";

const source = "前文 [旧术语名](mewiki-term:visual-term) 与 [$x_i$](mewiki-symbol:visual-symbol?x2=i)，参见 [旧笔记名](#research-note/visual-target)，[文献第 3 页](webbench-asset:" + "a".repeat(64) + "#page=3) 后文";
async function openReferences(page: Page, text = source, activate = true, ambiguousSymbol = false) {
  const state = createNotebookFixture();
  state.terms = [
    { id: "visual-term", name: "均方误差", englishName: "Mean squared error", englishAbbreviation: "MSE", aliases: ["平方误差均值"], meaning: "误差平方的均值。" },
    { id: "visual-other", name: "绝对误差", aliases: [], meaning: "误差的绝对值。" },
  ];
  state.symbols = [createSymbolEntry({ name: "观测值", notation: "x_{[x2]}", meaning: "一次观测的数值。", category: "custom", slots: [{ key: "x2", label: "下标", defaultValue: "n", description: "样本编号" }] }, "visual-symbol")];
  if (ambiguousSymbol) state.symbols.push(createSymbolEntry({ name: "样本均值", notation: "x_{[x2]}", meaning: "一组观测的均值。", category: "custom", slots: [{ key: "x2", label: "下标", defaultValue: "m", description: "组编号" }] }, "visual-other-symbol"));
  state.notes = [{ ...createResearchNote("渲染引用编辑"), id: "visual-owner", blocks: [{ id: "visual-body", type: "paragraph", text }, { id: "visual-table", type: "paragraph", text: "| 名称 |\n| --- |\n| 待填写 |" }] }, { ...createResearchNote("当前来源笔记"), id: "visual-target", blocks: [] }];
  state.activeNoteId = "visual-owner"; state.view = "notes"; state.open = true;
  await page.addInitScript(value => {
    if (!localStorage.getItem("mewiki:research-notebook")) localStorage.setItem("mewiki:research-notebook", JSON.stringify(value));
    localStorage.setItem("mewiki:locale", "zh-CN"); localStorage.setItem("mewiki:research-notebook-mode", "edit");
    localStorage.setItem("mewiki:research-notebook-outline-collapsed", "true"); localStorage.setItem("mewiki:research-notebook-sidebar-collapsed", "true");
  }, state);
  await page.route(/\/api\/research-library\/catalog(?:\?|$)/, route => route.fulfill({ json: { libraries: [{ id: "default", name: "默认资料库", directory: null }], contextDefaults: {} } }));
  await page.route(/\/api\/research-library(?:\?|$)/, route => route.fulfill({ json: { directory: null, file: null } }));
  await page.goto("/");
  const block = page.locator('[data-block-id="visual-body"]');
  if (activate) await block.getByRole("textbox", { name: "笔记段落", exact: true }).click();
  return { block, editor: block.locator('[contenteditable="true"]') };
}

test("saves the current browser note with the keyboard shortcut", async ({ page }) => {
  const { block, editor } = await openReferences(page, "原始正文");
  await editor.fill("浏览器保存正文");
  await editor.press("Meta+s");
  await expect(page.getByTestId("research-note-save-feedback")).toHaveText("浏览器中已保存");
  await expect(editor).toHaveCount(0);
  await page.reload();
  await expect(block).toContainText("浏览器保存正文");
});

test("reopens a rendered inline formula and edits its scripts without touching adjacent text", async ({ page }) => {
  const { block, editor } = await openReferences(page, "起点 $q$，另一个 $q$ 结束。", false);
  await block.locator(".research-inline-formula").nth(1).click();
  const dialog = page.getByRole("dialog", { name: "编辑行内公式", exact: true });
  const tex = dialog.getByRole("textbox", { name: "LaTeX 源码" });
  await expect(tex).toHaveValue("q");
  await tex.fill("q_{");
  await expect(dialog.getByRole("button", { name: "应用公式修改", exact: true })).toBeDisabled();
  await tex.fill("q_{i+1}^{2}");
  await tex.press("Enter");
  await expectEditorSource(editor, "起点 $q$，另一个 $q_{i+1}^{2}$ 结束。");
  await editor.press("Control+z");
  await expectEditorSource(editor, "起点 $q$，另一个 $q$ 结束。");
  await editor.locator('[data-math-source="$q$"]').last().press("F2");
  await tex.fill("q_{k}^3");
  await dialog.getByRole("button", { name: "应用公式修改", exact: true }).click();
  await editor.press("Escape");
  await page.reload();
  await expect(block.locator("annotation").last()).toHaveText("q_{k}^3");
});

test("opens the formula editor from a matched inline variable's details", async ({ page }) => {
  const { block, editor } = await openReferences(page, "设 $x_n$ 为观测量。", false);
  await block.getByRole("button", { name: /查看符号.*观测值/ }).click();
  await page.getByRole("dialog", { name: "符号含义与推导来源", exact: true }).getByRole("button", { name: "编辑行内公式", exact: true }).click();
  const tex = page.getByRole("textbox", { name: "LaTeX 源码" });
  await expect(tex).toHaveValue("x_n");
  await tex.fill("x_n^2");
  await tex.press("Enter");
  await expectEditorSource(editor, "设 $x_n^2$ 为观测量。");
});

test("edits only the selected dictionary symbol inside a repeated inline formula", async ({ page }) => {
  const original = "起点 $$ x_i + x_j $$，另一个 **$$ x_i + x_j $$** 结束。";
  const updated = "起点 $$ x_i + x_j $$，另一个 **$$ x_i + x^{2}_{k+1} $$** 结束。";
  const { block, editor } = await openReferences(page, original, false);
  const details = page.getByRole("dialog", { name: "符号含义与推导来源", exact: true });
  const reference = page.getByRole("dialog", { name: "编辑引用", exact: true });
  const editSymbol = details.getByRole("button", { name: "编辑此处引用", exact: true });
  const subscript = reference.getByRole("textbox", { name: "本次引用：右下角标 x2", exact: true });
  const superscript = reference.getByRole("textbox", { name: "本次引用：右上角标 x1", exact: true });
  const apply = reference.getByRole("button", { name: "应用引用修改", exact: true });
  await block.getByRole("button", { name: /查看符号.*观测值/ }).nth(3).click();
  await editSymbol.click();
  await expect(subscript).toHaveValue("j");
  await expect(superscript).toBeEmpty();
  await subscript.fill("{");
  await expect(apply).toBeDisabled();
  await subscript.press("Escape");
  await expect(reference).toBeHidden();
  await expectEditorSource(editor, original);

  await editor.getByRole("button", { name: /查看符号.*观测值/ }).nth(3).click();
  await editSymbol.click();
  await subscript.fill("k+1");
  await superscript.fill("2");
  await apply.click();
  await expectEditorSource(editor, updated);
  await editor.press("Control+z");
  await expectEditorSource(editor, original);
  await editor.press("Control+Shift+z");
  await editor.press("Escape");
  await page.reload();
  await expect(block.locator("strong annotation")).toHaveText("x_i + x^{2}_{k+1}");
});

test("opens the chosen dictionary entry for an ambiguous inline symbol and respects reading mode", async ({ page }) => {
  const { block, editor } = await openReferences(page, "值为 $x_i+x_n$。", false, true);
  const ambiguous = block.getByRole("button", { name: "查看符号的多个含义", exact: true });
  const chooser = page.getByRole("dialog", { name: "选择符号含义", exact: true });
  const details = page.getByRole("dialog", { name: "符号含义与推导来源", exact: true });
  await ambiguous.click();
  await chooser.getByRole("option", { name: "样本均值", exact: true }).click();
  await details.getByRole("button", { name: "编辑此处引用", exact: true }).click();
  const reference = page.getByRole("dialog", { name: "编辑引用", exact: true });
  await expect(reference.getByText("样本均值", { exact: true })).toBeVisible();
  await expect(reference.getByRole("textbox", { name: "本次引用：右下角标 x2", exact: true })).toHaveValue("i");
  await reference.getByRole("button", { name: "取消", exact: true }).click();
  await expectEditorSource(editor, "值为 $x_i+x_n$。");
  await runNotebookAction(page.getByTestId("research-notebook"), "切换为只读模式");
  await ambiguous.click();
  await chooser.getByRole("option", { name: "样本均值", exact: true }).click();
  await expect(details).toBeVisible();
  await expect(details.getByRole("button", { name: "编辑此处引用", exact: true })).toHaveCount(0);
});

test("opens the inserted symbol settings and can edit full TeX for this occurrence", async ({ page }) => {
  const { block, editor } = await openReferences(page, "设");
  await editor.press("Control+End");
  await page.keyboard.insertText(" ￥");
  const picker = page.getByRole("dialog", { name: "插入词典符号", exact: true });
  await picker.getByRole("option", { name: "观测值", exact: true }).first().click();
  await editor.press("Escape");

  await block.locator(".research-dictionary-symbol-reference").dblclick();
  const details = page.getByRole("dialog", { name: "符号含义与推导来源", exact: true });
  await details.getByRole("button", { name: "编辑此处引用", exact: true }).click();
  const reference = page.getByRole("dialog", { name: "编辑引用", exact: true });
  await reference.getByRole("textbox", { name: "本次引用：右下角标 x2", exact: true }).fill("j");
  await reference.getByRole("button", { name: "应用引用修改", exact: true }).click();
  await expect(editor.locator('[data-reference-kind="symbol"] annotation')).toHaveText("x_{j}");
  await editor.locator('[data-reference-kind="symbol"]').press("F2");
  await reference.getByRole("button", { name: "转为行内公式", exact: true }).click();
  const tex = page.getByRole("textbox", { name: "LaTeX 源码" });
  await expect(tex).toHaveValue("x_{j}");
  await tex.fill("x_{j}^{2}");
  await tex.press("Enter");
  await expectEditorSource(editor, "设 $x_{j}^{2}$");
});

const endingReferences = [
  ["note", "[来源笔记](#research-note/visual-target)"],
  ["file", `[示例文件](webbench-asset:${"a".repeat(64)})`],
  ["term", "[术语](mewiki-term:visual-term)"],
  ["symbol", "[$x_i$](mewiki-symbol:visual-symbol?x2=i)"],
] as const;
for (const width of [1440, 390]) for (const [kind, reference] of endingReferences) {
  test(`keeps a trailing ${kind} reference on the text line at ${width}px and deletes only that reference`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 960 });
    const prefix = "参见 ", text = prefix + reference;
    const { block, editor } = await openReferences(page, text, false);
    const rendered = block.getByRole("textbox", { name: "笔记段落", exact: true });
    const before = (await rendered.boundingBox())!;
    await rendered.click({ position: { x: 4, y: 4 } });
    await editor.press("Control+End");
    const after = (await editor.boundingBox())!;
    await page.screenshot({ path: info.outputPath("trailing-reference.png") });
    expect(after.height).toBeLessThanOrEqual(before.height + 2);
    await expectEditorSource(editor, text);
    await editor.locator(`[data-reference-kind="${kind}"]`).press("F2");
    if (kind === "note") {
      const preview = page.getByTestId("research-note-group-preview");
      await expect(preview).toBeVisible();
      const bounds = (await preview.boundingBox())!;
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
      await preview.getByRole("button", { name: "编辑引用内容", exact: true }).click();
    }
    await page.getByRole("dialog", { name: "编辑引用", exact: true }).getByRole("button", { name: "删除此引用", exact: true }).click();
    await expectEditorSource(editor, prefix);
    await expect(block).toHaveCount(1);
    await editor.press("Control+z");
    await expectEditorSource(editor, text);
    await editor.press("Escape");
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("mewiki:research-notebook")!).notes.map((note: { id: string }) => note.id))).toContain("visual-target");
  });
}

test("renders sourced references during editing and saves surrounding text without rewriting links", async ({ page }, info) => {
  const { editor, block } = await openReferences(page);
  await expect(editor).toBeVisible();
  await expect(editor.locator('[data-reference-kind="term"]')).toHaveText("均方误差");
  await expect(editor.locator('[data-reference-kind="symbol"] .katex')).toBeVisible();
  await expect(editor.locator('[data-reference-kind="note"]')).toContainText("当前来源笔记");
  await expect(editor.locator('[data-reference-kind="file"]')).toContainText("文献第 3 页");
  await expect(editor).not.toContainText("mewiki-");
  await editor.press("Control+End"); await editor.pressSequentially("新增");
  await page.screenshot({ path: info.outputPath("rendered-references.png") });
  await editor.press("Escape");
  await expect(editor).toHaveCount(0);
  await expect(block.locator('[contenteditable="true"]')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("mewiki:research-notebook")!).notes[0].blocks[0].text)).toBe(source + "新增");
});

test("preserves natural wrapping without an extra row after a paragraph-ending reference", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 960 });
  const text = "这是一段用于核对引用排版的示例文字，内容较长时会根据窗口宽度自然折行。".repeat(3) + "参见 [来源](#research-note/visual-target)";
  const { block, editor } = await openReferences(page, text, false);
  const rendered = block.getByRole("textbox", { name: "笔记段落", exact: true });
  const before = (await rendered.boundingBox())!;
  expect(before.height).toBeGreaterThan(60);
  await rendered.click({ position: { x: 4, y: 4 } });
  await editor.press("Control+End");
  expect((await editor.boundingBox())!.height).toBeLessThanOrEqual(before.height + 2);
  await expectEditorSource(editor, text);
  await page.screenshot({ path: info.outputPath("wrapped-reference-phone.png") });
});

test("double-clicks a rendered table reference and edits only the chosen occurrence", async ({ page }) => {
  const text = "| 名称 |\n| --- |\n| [甲](#research-note/visual-target?label=1) 和 [乙](#research-note/visual-target?label=1) |";
  const { block } = await openReferences(page, text, false);
  await block.getByRole("link", { name: "乙", exact: true }).dblclick();
  const preview = page.getByTestId("research-note-group-preview");
  await expect(preview).toContainText("这篇笔记暂无内容。");
  const change = page.getByRole("dialog", { name: "编辑引用", exact: true });
  await expect(change).toHaveCount(0);
  await preview.getByRole("button", { name: "编辑引用内容", exact: true }).click();
  const label = change.getByRole("textbox", { name: "显示文字" });
  await expect(label).toHaveValue("乙");
  await label.fill("第二处");
  await change.getByRole("button", { name: "应用引用修改" }).click();
  const editor = block.getByRole("textbox", { name: "单元格内容", exact: true });
  await expectEditorSource(editor, "[甲](#research-note/visual-target?label=1) 和 [第二处](#research-note/visual-target?label=1)");
});

test("keeps an ending table reference on one row and removes only the selected link", async ({ page }) => {
  const text = "| 名称 |\n| --- |\n| 参见 [来源](#research-note/visual-target) |";
  const { block } = await openReferences(page, text, false);
  await block.locator("td").first().click();
  const editor = block.getByRole("textbox", { name: "单元格内容", exact: true });
  await expect.poll(() => editor.evaluate(element => element.scrollHeight <= element.clientHeight + 1)).toBe(true);
  await editor.locator('[data-reference-kind="note"]').press("F2");
  await page.getByTestId("research-note-group-preview").getByRole("button", { name: "编辑引用内容", exact: true }).click();
  await page.getByRole("dialog", { name: "编辑引用", exact: true }).getByRole("button", { name: "删除此引用", exact: true }).click();
  await expectEditorSource(editor, "参见 ");
  await editor.press("Enter");
  await expect(block.locator("td").first()).toHaveText("参见");
  await expect(block).toHaveCount(1);
});

test("deletes a term atom once and restores it with undo and redo", async ({ page }) => {
  const { editor } = await openReferences(page, "前[术语](mewiki-term:visual-term)后");
  await editor.press("Control+Home"); await editor.press("ArrowRight"); await editor.press("Delete");
  await expect(editor).toHaveText("前后");
  await editor.press("Control+z"); await expect(editor.locator('[data-reference-kind="term"]')).toHaveCount(1);
  await editor.press("Control+y"); await expect(editor.locator('[data-reference-kind="term"]')).toHaveCount(0);
  await editor.press("Control+z"); await editor.press("Control+End"); await editor.press("ArrowLeft"); await editor.press("Backspace");
  await expect(editor).toHaveText("前后");
});

test("edits the selected term reference in a popover while keeping the dictionary intact", async ({ page }) => {
  const { editor } = await openReferences(page);
  await editor.locator('[data-reference-kind="term"]').press("F2");
  const popover = page.getByRole("dialog", { name: "编辑引用", exact: true });
  await expect(popover).toContainText("误差平方的均值。");
  await popover.getByLabel("术语引用形式", { exact: true }).selectOption("full");
  await popover.getByRole("button", { name: "应用引用修改", exact: true }).click();
  await expect(editor.locator('[data-reference-kind="term"]')).toHaveText("均方误差（Mean squared error, MSE）");
  await editor.press("Escape");
  await expect(editor).toHaveCount(0);
  const state = await page.evaluate(() => JSON.parse(localStorage.getItem("mewiki:research-notebook")!));
  expect(state.notes[0].blocks[0].text).toContain("mewiki-term:visual-term?display=full");
  expect(state.terms[0].name).toBe("均方误差");
});

test("replaces only the selected occurrence after explicitly activating paragraph editing", async ({ page }) => {
  const { editor, block } = await openReferences(page, "[一](mewiki-term:visual-term) 与 [二](mewiki-term:visual-term)", false);
  await block.getByRole("textbox", { name: "笔记段落", exact: true }).focus();
  await editor.locator('[data-reference-kind="term"]').nth(1).press("F2");
  const popup = page.getByRole("dialog", { name: "编辑引用", exact: true });
  await expect(popup).toBeVisible();
  await popup.getByRole("button", { name: "更换引用来源", exact: true }).click();
  const choices = page.getByRole("dialog", { name: "更换引用来源", exact: true });
  await choices.getByRole("option", { name: "绝对误差", exact: true }).click();
  await expect(popup).toBeVisible();
  await popup.getByRole("button", { name: "应用引用修改", exact: true }).click();
  await expect(editor.locator('[data-reference-kind="term"]')).toHaveText(["均方误差", "绝对误差"]);
  await expectEditorSource(editor, "[一](mewiki-term:visual-term) 与 [绝对误差](mewiki-term:visual-other)");
  await editor.press("Control+z");
  await expectEditorSource(editor, "[一](mewiki-term:visual-term) 与 [二](mewiki-term:visual-term)");
});

test("keeps cancellation, symbol bindings and file page edits local to the selected reference", async ({ page }, info) => {
  const { editor } = await openReferences(page);
  await editor.locator('[data-reference-kind="symbol"]').press("F2");
  const popup = page.getByRole("dialog", { name: "编辑引用", exact: true });
  await popup.getByRole("textbox", { name: "本次引用：右下角标 x2", exact: true }).fill("k+1");
  await popup.getByRole("button", { name: "取消", exact: true }).click();
  await expectEditorSource(editor, source);
  await editor.locator('[data-reference-kind="symbol"]').press("F2");
  await popup.getByRole("textbox", { name: "本次引用：右下角标 x2", exact: true }).fill("k+1");
  await popup.getByRole("button", { name: "应用引用修改", exact: true }).click();
  await expect(editor.locator('[data-reference-kind="symbol"] annotation')).toHaveText("x_{k+1}");
  await editor.locator('[data-reference-kind="file"]').press("F2");
  await popup.getByLabel("PDF 页码（可选）", { exact: true }).fill("5");
  await page.screenshot({ path: info.outputPath("file-reference-panel.png") });
  await popup.getByRole("button", { name: "应用引用修改", exact: true }).click();
  await expect(editor.locator('[data-reference-kind="file"]')).toContainText("第 5 页");
  await expect(editor.locator('[data-reference-kind="file"]')).not.toContainText("第 3 页");
  await editor.press("Escape");
  await expect(editor).toHaveCount(0);
  const state = await page.evaluate(() => JSON.parse(localStorage.getItem("mewiki:research-notebook")!));
  expect(state.notes[0].blocks[0].text).toContain("?x2=k%2B1");
  expect(state.notes[0].blocks[0].text).toContain("#page=5");
  expect(state.symbols[0].slots.find((slot: { key: string }) => slot.key === "x2").defaultValue).toBe("n");
});

test("copies readable text and pastes complete references in the same library with undo", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { editor } = await openReferences(page, "前[原文](mewiki-term:visual-term)后");
  await editor.press("Control+a"); await editor.press("Control+c");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("前均方误差后");
  await editor.press("Control+End"); await editor.press("Control+v");
  await expect(editor.locator('[data-reference-kind="term"]')).toHaveCount(2);
  await expectEditorSource(editor, "前[原文](mewiki-term:visual-term)后前[原文](mewiki-term:visual-term)后");
  await editor.press("Control+z"); await expect(editor.locator('[data-reference-kind="term"]')).toHaveCount(1);
});

test("preserves selected text when the clipboard contains only an unsupported payload", async ({ page }) => {
  const { editor } = await openReferences(page, "前[原文](mewiki-term:visual-term)后");
  await editor.press("Control+a");
  await editor.evaluate(element => {
    const clipboardData = new DataTransfer(); clipboardData.setData("text/html", "<img src='invalid'>");
    element.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }));
  });
  await expectEditorSource(editor, "前[原文](mewiki-term:visual-term)后");
});

test("keeps unavailable references whole and lets users repair or remove them on a narrow screen", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const { editor } = await openReferences(page, "前[缺失术语](mewiki-term:missing-id)后");
  await editor.locator('[data-reference-kind="term"]').press("F2");
  const popup = page.getByRole("dialog", { name: "编辑引用", exact: true });
  await expect(popup).toContainText("引用来源已移除");
  const box = await popup.boundingBox(); expect(box!.x).toBeGreaterThanOrEqual(0); expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await page.screenshot({ path: info.outputPath("reference-panel-phone.png") });
  await popup.getByRole("button", { name: "删除此引用", exact: true }).click();
  await expect(editor).toHaveText("前后");
  await editor.press("Control+z"); await expect(editor).toContainText("缺失术语");
});

test("preserves multiline edits, list continuation and a term inserted with #", async ({ page }) => {
  const { editor } = await openReferences(page, "前文");
  await pasteEditorMarkdown(editor, "```text\n#代码中的文字\n```\n\n后文");
  await expectEditorSource(editor, "```text\n#代码中的文字\n```\n\n后文");
  await pasteEditorMarkdown(editor, "- 第一项"); await editor.press("Control+End"); await editor.press("Shift+Enter");
  await expectEditorSource(editor, "- 第一项\n- ");
  await editor.pressSequentially("#");
  const picker = page.getByRole("dialog", { name: "插入术语", exact: true });
  await picker.getByRole("option", { name: "均方误差", exact: true }).click();
  await expect(editor.locator('[data-reference-kind="term"]')).toHaveText("均方误差");
  await editor.press("Control+z"); await expectEditorSource(editor, "- 第一项\n- \\#");
});

test("edits atomic references inside a table cell while preserving the table source", async ({ page }) => {
  const text = "| 名称 | 说明 |\n| --- | --- |\n| [旧](mewiki-term:visual-term) | 正文 |";
  const { block } = await openReferences(page, text, false);
  await block.locator("td").first().click();
  const editor = block.getByRole("textbox", { name: "单元格内容", exact: true });
  await expect(editor.locator('[data-reference-kind="term"]')).toHaveText("均方误差");
  await editor.locator('[data-reference-kind="term"]').press("F2");
  const popup = page.getByRole("dialog", { name: "编辑引用", exact: true });
  await popup.getByLabel("术语引用形式", { exact: true }).selectOption("english-abbreviation");
  await popup.getByRole("button", { name: "应用引用修改", exact: true }).click();
  await editor.press("Enter");
  await expect(block.locator("td").first()).toContainText("MSE");
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("mewiki:research-notebook")!).notes[0].blocks[0].text)).toContain("mewiki-term:visual-term?display=english-abbreviation");
});

test("retains stable sources when a copied multiline paragraph is pasted into table rows", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { editor } = await openReferences(page, "[旧名](mewiki-term:visual-term)\n[另一条](mewiki-term:visual-other)");
  await editor.press("Control+a"); await editor.press("Control+c");
  const table = page.locator('[data-block-id="visual-table"]');
  await table.locator("td").first().click();
  const cell = table.getByRole("textbox", { name: "单元格内容", exact: true });
  await cell.press("Control+v");
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("mewiki:research-notebook")!).notes[0].blocks.find((block: { id: string }) => block.id === "visual-table").text)).toContain("mewiki-term:visual-term");
  await expect(table.locator("td")).toHaveText(["均方误差", "绝对误差"]);
});

test("copies an old reference-style link independently of its definition", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { editor } = await openReferences(page, "前[旧词][term]\n\n[term]: mewiki-term:visual-term?display=full");
  await editor.press("Control+Home"); await editor.press("ArrowRight"); await editor.press("Shift+ArrowRight"); await editor.press("Control+c");
  const table = page.locator('[data-block-id="visual-table"]'); await table.locator("td").click();
  const cell = table.getByRole("textbox", { name: "单元格内容", exact: true });
  await cell.press("Control+a"); await cell.press("Control+v");
  await expect(cell.locator('[data-reference-kind="term"]')).toHaveCount(1);
  await expectEditorSource(cell, "[旧词](mewiki-term:visual-term?display=full)");
});

test("uses readable text for a clipboard reference from another library", async ({ page }) => {
  const { editor } = await openReferences(page, "前文");
  await editor.press("Control+End");
  await editor.evaluate(element => {
    const clipboardData = new DataTransfer(); clipboardData.setData("text/plain", "均方误差");
    clipboardData.setData("application/x-mewiki-references+json", JSON.stringify({ library: "another-library", source: "[旧名](mewiki-term:visual-term)" }));
    element.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }));
  });
  await expectEditorSource(editor, "前文均方误差");
  await expect(editor.locator('[data-reference-kind]')).toHaveCount(0);
});

test("announces the active candidate and edits an atom from the keyboard", async ({ page }) => {
  const { editor } = await openReferences(page, "前[旧名](mewiki-term:visual-term)后");
  await editor.press("Control+Home"); await editor.press("ArrowRight"); await editor.press("F2");
  const popup = page.getByRole("dialog", { name: "编辑引用", exact: true });
  await expect(popup).toBeVisible(); await page.keyboard.press("Escape"); await expect(editor).toBeFocused();
  await editor.fill("#"); await editor.press("ArrowDown");
  const activeId = await editor.getAttribute("aria-activedescendant"); expect(activeId).toBeTruthy();
  await expect(page.locator(`[id="${activeId}"]`)).toHaveAttribute("role", "option");
  await expect(editor).toHaveAttribute("aria-autocomplete", "list");
});

for (const colorScheme of ["light", "dark"] as const) test(`highlights the full active term and symbol candidate in ${colorScheme} mode`, async ({ page }) => {
  await page.emulateMedia({ colorScheme });
  const { editor } = await openReferences(page, "前文", true, true);
  for (const [trigger, label] of [["#", "插入术语"], ["￥", "插入词典符号"]]) {
    await editor.fill(trigger);
    const picker = page.getByRole("dialog", { name: label, exact: true });
    const options = picker.getByRole("listbox").getByRole("option");
    await expect(options).toHaveCount(2);
    const darkBackground = "rgb(1, 53, 124)";
    const first = options.first(), second = options.last();
    await expect(first).toHaveCSS("background-color", darkBackground);
    await expect(second).not.toHaveCSS("background-color", darkBackground);
    await editor.press("ArrowDown");
    await expect(second).toHaveCSS("background-color", darkBackground);
    await expect(second.locator("strong")).toHaveCSS("color", "rgb(255, 255, 255)");
    await expect(second.locator(trigger === "#" ? "svg" : ".research-symbol-entry-formula")).toHaveCSS("color", "rgb(255, 255, 255)");
    await expect(first).not.toHaveCSS("background-color", darkBackground);
    await expect.poll(() => second.evaluate(option => getComputedStyle(option, "::before").content)).toBe("none");
    await expect(editor).toHaveAttribute("aria-activedescendant", (await second.getAttribute("id"))!);
    await editor.press("Enter");
    await expect(picker).toBeHidden();
    await expect(editor.locator(`[data-reference-kind="${trigger === "#" ? "term" : "symbol"}"]`)).toHaveCount(1);
  }
});

test("uses the visible caret when a command arrives before selectionchange", async ({ page }) => {
  const { editor } = await openReferences(page, "前[旧名](mewiki-term:visual-term)后");
  await editor.press("Control+Home");
  await editor.evaluate(element => {
    const text = element.firstChild!.firstChild!;
    // Keep movement and the command in one task, before the browser emits selectionchange.
    document.getSelection()!.collapse(text, 1);
    element.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", code: "F2", keyCode: 113, bubbles: true, cancelable: true }));
  });
  await expect(page.getByRole("dialog", { name: "编辑引用", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await editor.evaluate(element => {
    document.getSelection()!.collapse(element.firstChild!.lastChild!, 0);
    element.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", code: "Backspace", keyCode: 8, bubbles: true, cancelable: true }));
  });
  await expectEditorSource(editor, "前后");
  await editor.press("Control+z");
  await expectEditorSource(editor, "前[旧名](mewiki-term:visual-term)后");
});

test("finishes a rendered reference paragraph with Ctrl+Enter and preserves it after reload", async ({ page }) => {
  const { editor, block } = await openReferences(page, "前[旧名](mewiki-term:visual-term)后");
  await editor.press("Control+End"); await editor.pressSequentially("完成"); await editor.press("Control+Enter");
  await expect(editor).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("mewiki:research-notebook")!).notes[0].blocks[0].text)).toBe("前[旧名](mewiki-term:visual-term)后完成");
  await page.reload(); await expect(block).toContainText("均方误差后完成");
});
