import { expectEditorSource, pasteEditorMarkdown, startEditorComposition, finishEditorComposition } from "./helpers/referenceEditor.ts";
import { expect, test, type Page } from "@playwright/test";
import { createNotebookFixture } from "../src/domain/testUtils/notebook.ts";
import { createResearchNote, type ResearchNotebookBlock } from "../src/domain/researchNotebook.ts";
import { runNotebookAction } from './helpers/researchNotebook.ts';

async function openText(page: Page, empty = false, targetBlocks: ResearchNotebookBlock[] = [], aliases = ["平方误差均值", "误差平方均值"]) {
  const state = createNotebookFixture();
  state.terms = empty ? [] : [{ id: "hash-mse", name: "均方误差", englishName: "Mean squared error", englishAbbreviation: "MSE", aliases, meaning: "误差平方的均值。", tags: ["写作/术语"] }];
  const note = { ...createResearchNote("井号输入测试"), id: "hash-owner", blocks: [{ id: "hash-body", type: "paragraph" as const, text: "前文 后文" }] };
  state.notes = [note, { ...createResearchNote("均方误差笔记"), id: "hash-target", blocks: targetBlocks }];
  state.activeNoteId = note.id; state.view = "notes"; state.open = true;
  await page.addInitScript(value => {
    localStorage.setItem("mewiki:research-notebook", JSON.stringify(value));
    localStorage.setItem("mewiki:locale", "zh-CN");
    localStorage.setItem("mewiki:research-notebook-mode", "edit");
    localStorage.setItem("mewiki:research-notebook-outline-collapsed", "true");
    localStorage.setItem("mewiki:research-notebook-sidebar-collapsed", "true");
  }, state);
  await page.route(/\/api\/research-library\/catalog(?:\?|$)/, route => route.fulfill({ json: { libraries: [{ id: "default", name: "默认资料库", directory: null }], contextDefaults: {} } }));
  await page.route(/\/api\/research-library(?:\?|$)/, route => route.fulfill({ json: { directory: null, file: null } }));
  await page.goto("/");
  const block = page.locator('[data-block-id="hash-body"]');
  await block.getByRole("textbox", { name: "笔记段落", exact: true }).click();
  return block.locator('[contenteditable="true"]');
}

async function editFromDetails(page: Page) {
  const preview = page.getByTestId('research-note-group-preview');
  const edit = page.getByRole('dialog', { name: '编辑引用', exact: true });
  await expect(preview).toBeVisible();
  await expect(edit).toHaveCount(0);
  await preview.getByRole('button', { name: '编辑引用内容', exact: true }).click();
  await expect(preview).toHaveCount(0);
  await expect(edit).toBeVisible();
  return edit;
}

for (const width of [1440, 390]) test(`shows aliases beside one canonical term entry at ${width}px`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 844 });
  const editor = await openText(page);
  await editor.fill("#");
  const picker = page.getByRole("dialog", { name: "插入术语", exact: true });
  const options = picker.getByRole("listbox", { name: "选择要插入的术语", exact: true });
  const term = options.locator(".research-term-item");

  await expect(term).toHaveCount(1);
  await expect(term.locator(".research-term-item-copy > strong")).toHaveText("均方误差");
  const aliases = term.locator("[data-term-aliases]");
  await expect(aliases.locator("[data-term-alias]")).toHaveText(["平方误差均值", "误差平方均值"]);
  await expect(aliases).toHaveCSS("flex-direction", "column");
  await page.screenshot({ path: info.outputPath(`hash-term-alias-layout-${width}.png`) });
  await aliases.locator('[data-term-alias="平方误差均值"]').click();
  await expect(editor.locator('[data-reference-kind="term"]')).toHaveAttribute("data-mewiki-reference", /^\[平方误差均值\]\(mewiki-term:hash-mse\?display=alias&alias=/);
});

test('links to a whole note, a nested flow step and a specific tab with stable targets and type icons', async ({ page }, info) => {
  const editor = await openText(page, false, [{ id: 'example', type: 'examples', title: '试验记录', tabs: [
    { id: 'one', title: '第一组', blocks: [] },
    { id: 'two', title: '第二组', blocks: [{ id: 'review', type: 'flow', title: '复核流程', steps: [{ id: 'verify', title: '核对结果', text: '验证试验结果' }], layout: [{ stepId: 'verify' }], edges: [] }] },
  ] },
  { id: 'the-table', type: 'markdown', kind: 'table', text: '|参数|数值|\n|---|---|\n|样本|1|' },
  { id: 'pasted-table', type: 'paragraph', text: '记录说明\n\n|样本|结果|\n|---|---|\n|1|通过|' },
  { id: 'the-diagram', type: 'diagram', mode: 'drawing', title: '示意草图', code: '', strokes: [] },
  { id: 'the-pdf', type: 'media', kind: 'pdf', alt: '试验报告' },
  { id: 'the-tip', type: 'callout', title: '核对提醒', text: '提醒内容', appearance: {} },
  ]);
  const picker = page.getByRole('dialog', { name: '插入笔记引用', exact: true });
  const selectNote = () => picker.getByRole('option', { name: '均方误差笔记', exact: true }).click();
  await editor.fill('参见 @均方');
  await editor.press('Tab');
  await picker.getByRole('searchbox', { name: '搜索笔记', exact: true }).press('Enter');
  const options = picker.getByRole('listbox', { name: '选择要引用的内容', exact: true });
  await expectEditorSource(editor, '参见 @均方');
  for (const kind of ['note', 'examples', 'tab', 'flow', 'flow-step', 'table', 'diagram', 'pdf', 'callout']) {
    await expect(options.locator(`[data-note-reference-icon="${kind}"]`).first()).toBeVisible();
  }
  await picker.screenshot({ path: info.outputPath('note-atom-picker.png') });
  const search = picker.getByRole('searchbox', { name: '搜索笔记内容', exact: true });
  await expect(search).toBeFocused();
  await search.fill('不存在的流程步骤');
  await search.press('Enter');
  await expect(picker.getByRole('status')).toHaveText('没有匹配的笔记内容');
  await expectEditorSource(editor, '参见 @均方');
  await search.fill('核对结果');
  await search.press('Enter');
  const stepLink = '[核对结果](#research-note/hash-target?atom=flow-step&block=review&child=verify)';
  await expectEditorSource(editor, `参见 ${stepLink}`);
  await expect(editor.locator('[data-note-reference-icon="flow-step"]')).toBeVisible();
  await editor.press('End'); await page.keyboard.insertText(' 和 @均方');
  await selectNote();
  await options.getByRole('option', { name: '引用整篇笔记', exact: true }).click();
  const noteLink = '[均方误差笔记](#research-note/hash-target)';
  await expectEditorSource(editor, `参见 ${stepLink} 和 ${noteLink}`);
  await editor.press('End'); await page.keyboard.insertText('，以及 @均方');
  await selectNote();
  await options.getByRole('option', { name: /第二组.*标签页/ }).click();
  const tabLink = '[第二组](#research-note/hash-target?atom=tab&block=example&child=two)';
  const text = `参见 ${stepLink} 和 ${noteLink}，以及 `;
  await expectEditorSource(editor, text + tabLink);
  await editor.press('F2');
  await expect(page.getByTestId('research-note-group-preview')).toContainText('核对结果');
  const editReference = await editFromDetails(page);
  const target = editReference.getByRole('combobox', { name: '引用内容', exact: true });
  await expect(target.locator('option:checked')).toHaveText('试验记录 · 第二组 · 标签页');
  await target.selectOption('');
  await editReference.getByRole('button', { name: '应用引用修改', exact: true }).click();
  await expectEditorSource(editor, text + noteLink);
  await editor.press('F2');
  await editFromDetails(page);
  await target.selectOption({ label: '试验记录 · 第二组 · 标签页' });
  await editReference.getByRole('button', { name: '应用引用修改', exact: true }).click();
  await expectEditorSource(editor, text + tabLink);
  await editor.press('End'); await page.keyboard.insertText('，以及 @均方');
  await selectNote();
  await search.fill('样本');
  await options.getByRole('option', { name: /样本 · 结果/ }).click();
  await expectEditorSource(editor, `${text}${tabLink}，以及 [样本 · 结果](#research-note/hash-target?atom=table&block=pasted-table)`);
  await runNotebookAction(page.getByTestId('research-notebook'), '切换为只读模式');
  const body = page.locator('[data-block-id="hash-body"]');
  const stepReference = body.getByRole('link', { name: '核对结果', exact: true });
  for (const name of ['核对结果', '均方误差笔记']) {
    const link = body.getByRole('link', { name, exact: true });
    await expect(link).toHaveCSS('text-decoration-line', 'none');
    await link.hover();
    await expect(link).toHaveCSS('text-decoration-line', 'none');
    const centers = await link.evaluate(element => {
      const center = (rect: DOMRect) => rect.top + rect.height / 2;
      const textCenter = (node: Node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return center(range.getClientRects()[0]);
      };
      return [center(element.querySelector('svg')!.getBoundingClientRect()), textCenter(element.lastChild!), textCenter(element.previousSibling!)];
    });
    expect(Math.abs(centers[0] - centers[1])).toBeLessThanOrEqual(1.5);
    expect(Math.abs(centers[1] - centers[2])).toBeLessThanOrEqual(1);
  }
  await body.screenshot({ path: info.outputPath('reading-note-references.png') });
  const details = page.getByTestId('research-note-group-preview');
  await stepReference.dblclick();
  await expect(details).toContainText('验证试验结果');
  await expect(details).not.toContainText('复核流程');
  await page.keyboard.press('Escape');
  await body.getByRole('link', { name: '样本 · 结果', exact: true }).dblclick();
  await expect(details.locator('table')).toContainText('通过');
  await expect(details).not.toContainText('记录说明');
  await page.keyboard.press('Escape');
  await stepReference.click();
  const pane = page.locator('.research-reading-pane[data-reading-note-id="hash-target"]');
  await expect(pane.getByRole('tab', { name: '第二组', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(pane.locator('[data-flow-step="verify"]')).toBeFocused();
  await pane.getByRole('tab', { name: '第一组', exact: true }).click();
  await body.getByRole('link', { name: '第二组', exact: true }).click();
  await expect(pane.getByRole('tab', { name: '第二组', exact: true })).toBeFocused();
  await body.getByRole('link', { name: '样本 · 结果', exact: true }).click();
  await expect(pane.locator('[data-block-id="pasted-table"] .research-markdown-table')).toBeFocused();
});

test('double-clicks whole and single note references in reading mode without navigating and resizes the preview', async ({ page }, info) => {
  const editor = await openText(page, false, [
    { id: 'intro', type: 'paragraph', text: '本篇的其他内容。' },
    { id: 'theorem', type: 'callout', appearance: {}, title: '定理', text: '定理正文。', blocks: [
      { id: 'formula', type: 'formula', tex: 'a^2 + b^2 = c^2' },
    ] },
    { id: 'last', type: 'paragraph', text: '原文最后一段。' },
  ]);
  await pasteEditorMarkdown(editor, '[整篇](#research-note/hash-target?label=1) 和 [结论](#research-note/hash-target?atom=callout&block=theorem&label=1)');
  await runNotebookAction(page.getByTestId('research-notebook'), '切换为只读模式');
  const body = page.locator('[data-block-id="hash-body"]');
  await body.getByRole('link', { name: '整篇', exact: true }).dblclick();
  const preview = page.getByTestId('research-note-group-preview');
  await expect(preview).toContainText('本篇的其他内容。');
  await expect(preview).toContainText('原文最后一段。');
  await expect(preview.getByRole('button', { name: '编辑引用内容' })).toHaveCount(0);
  const pane = page.locator('.research-reading-pane[data-reading-note-id="hash-target"]');
  await expect(pane).toHaveCount(0);
  const corner = preview.locator('[data-edge="se"]');
  await expect(corner).toBeVisible();
  const before = (await preview.boundingBox())!;
  expect(before.width).toBeGreaterThan(600);
  expect(before.height).toBeGreaterThan(420);
  const grip = (await corner.boundingBox())!;
  const x = grip.x + grip.width / 2, y = grip.y + grip.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 100, y - 60, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await preview.boundingBox())!.width).toBeLessThan(before.width - 75);
  expect((await preview.boundingBox())!.height).toBeLessThan(before.height - 40);
  const resized = (await preview.boundingBox())!;
  const title = (await preview.locator('header').first().boundingBox())!;
  await page.mouse.move(title.x + 80, title.y + title.height / 2);
  await page.mouse.down();
  await page.mouse.move(title.x + 130, title.y + title.height / 2 + 30, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await preview.boundingBox())!.x).toBeGreaterThan(resized.x + 42);
  expect((await preview.boundingBox())!.y).toBeGreaterThan(resized.y + 20);
  await preview.screenshot({ path: info.outputPath('resized-note-preview.png') });
  await preview.getByRole('button', { name: '关闭', exact: true }).click();
  await body.getByRole('link', { name: '结论', exact: true }).dblclick();
  await expect(preview).toContainText('定理正文。');
  await expect(preview.locator('.katex').first()).toBeVisible();
  await expect(preview).not.toContainText('本篇的其他内容。');
  await expect(preview).not.toContainText('原文最后一段。');
  await expect(preview.getByRole('button', { name: '编辑引用内容' })).toHaveCount(0);
  await expect(pane).toHaveCount(0);
  await preview.getByRole('button', { name: '打开来源', exact: true }).click();
  await expect(pane).toBeVisible();
  await expect(preview).toHaveCount(0);
});

test('inserts grouped note blocks with custom text, edits their range and previews the selection', async ({ page }, info) => {
  const editor = await openText(page, false, [
    { id: 'lemma', type: 'heading', level: 2, text: '平方非负性' },
    { id: 'given', type: 'paragraph', text: '设实数变量为 x。' },
    { id: 'rule', type: 'formula', tex: 'x^2 \\ge 0', caption: '平方非负公式' },
    { id: 'other', type: 'paragraph', text: '**无需引用的独立段落**。' },
    { id: 'proof', type: 'callout', title: '等号条件', text: '', appearance: {}, blocks: [
      { id: 'proof-text', type: 'paragraph', text: '仅在原变量为零时取等。' },
    ] },
  ]);
  await editor.fill('由 @均方');
  const picker = page.getByRole('dialog', { name: '插入笔记引用', exact: true });
  await picker.getByRole('option', { name: '均方误差笔记', exact: true }).click();
  await picker.getByRole('button', { name: '多选内容' }).click();
  const insert = picker.getByRole('button', { name: '插入引用' });
  const search = picker.getByRole('searchbox', { name: '搜索笔记内容' });
  await expect(insert).toBeDisabled();
  await expect(picker.locator('[data-selection-block-id="rule"] .katex').first()).toBeVisible();
  await expect(picker.locator('[data-selection-block-id="other"] strong')).toHaveText('无需引用的独立段落');
  expect((await picker.boundingBox())!.width).toBeGreaterThan(600);
  await search.fill('平方非负公式');
  await search.press('Enter');
  await search.fill('');
  await picker.getByRole('checkbox', { name: '设实数变量为 x。' }).check();
  await picker.getByRole('checkbox', { name: '平方非负性' }).check();
  await picker.getByRole('textbox', { name: '显示文字' }).fill('定理一');
  await picker.screenshot({ path: info.outputPath('multi-block-reference.png') });
  await insert.click();
  await expectEditorSource(editor, '由 [定理一](#research-note/hash-target?blocks=lemma&blocks=given&blocks=rule&label=1)');
  const link = editor.locator('[data-reference-kind="note"]');
  await expect(link).toHaveCount(1);
  await expect(link).toHaveText('定理一');

  await link.dblclick();
  const preview = page.getByTestId('research-note-group-preview');
  await expect(preview).toContainText('设实数变量为 x。');
  await expect(preview.locator('.katex').first()).toBeVisible();
  await expect(preview).not.toContainText('无需引用的独立段落');
  await preview.screenshot({ path: info.outputPath('editable-reference-details.png') });
  const edit = await editFromDetails(page);
  const editBounds = (await edit.boundingBox())!;
  expect(editBounds.width).toBeGreaterThan(600);
  expect(editBounds.height).toBeGreaterThan(480);
  await expect(edit.locator('[data-selection-block-id="rule"] .katex').first()).toBeVisible();
  await expect(edit.locator('[data-selection-block-id="other"] strong')).toHaveText('无需引用的独立段落');
  const display = edit.getByRole('textbox', { name: '显示文字' });
  await expect(display).toHaveValue('定理一');
  await expect(edit.getByRole('checkbox', { checked: true })).toHaveCount(3);
  await edit.getByRole('checkbox', { name: '平方非负性' }).uncheck();
  await edit.getByRole('checkbox', { name: '等号条件' }).check();
  const child = edit.getByRole('checkbox', { name: '仅在原变量为零时取等。' });
  await expect(child).toBeChecked();
  await expect(child).toBeDisabled();
  await display.fill('平方非负定理');
  await edit.screenshot({ path: info.outputPath('edit-multi-block-reference.png') });
  await edit.getByRole('button', { name: '应用引用修改' }).click();
  await expectEditorSource(editor, '由 [平方非负定理](#research-note/hash-target?blocks=given&blocks=rule&blocks=proof&label=1)');
  await runNotebookAction(page.getByTestId('research-notebook'), '切换为只读模式');
  const rendered = page.locator('[data-block-id="hash-body"]').getByRole('link', { name: '平方非负定理' });
  await rendered.dblclick();
  await expect(preview.getByRole('button', { name: '编辑引用内容' })).toHaveCount(0);
  await expect(preview).toContainText('设实数变量为 x。');
  await expect(preview).toContainText('仅在原变量为零时取等。');
  await expect(preview).not.toContainText('无需引用的独立段落');
  await preview.screenshot({ path: info.outputPath('preview-multi-block-reference.png') });
  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);
  await rendered.click();
  await expect(preview).toBeVisible();
});

test('selects rendered content across tabs and restores the selected tab on a narrow screen', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 760 });
  const editor = await openText(page, false, [
    { id: 'tabs', type: 'examples', title: '几个条件', tabs: [
      { id: 'one', title: '第一组', blocks: [{ id: 'one-text', type: 'paragraph', text: '第一个条件' }] },
      { id: 'two', title: '第二组', blocks: [{ id: 'two-text', type: 'paragraph', text: '**第二个条件**' }] },
    ] },
    { id: 'summary', type: 'paragraph', text: '最后的结论' },
  ]);
  await editor.fill('参见 @均方');
  const picker = page.getByRole('dialog', { name: '插入笔记引用' });
  await picker.getByRole('option', { name: '均方误差笔记', exact: true }).click();
  await picker.getByRole('button', { name: '多选内容' }).click();
  await picker.getByRole('tab', { name: '第二组' }).click();
  const text = picker.locator('[data-selection-block-id="two-text"] strong');
  await expect(text).toHaveText('第二个条件');
  const box = (await text.boundingBox())!;
  await page.mouse.click(box.x + 5, box.y + 5);
  await expect(picker.getByRole('checkbox', { name: /第二个条件/ })).toBeChecked();
  await picker.getByRole('tab', { name: '第一组' }).click();
  const search = picker.getByRole('searchbox', { name: '搜索笔记内容' });
  await search.fill('第二个条件');
  await expect(text).toBeVisible();
  await expect(picker.getByRole('checkbox', { name: /第二个条件/ })).toBeChecked();
  await search.clear();
  await picker.getByRole('checkbox', { name: '最后的结论' }).check();
  await picker.getByRole('button', { name: '插入引用' }).click();
  await expectEditorSource(editor, /blocks=two-text&blocks=summary/);
  await editor.locator('[data-reference-kind="note"]').dblclick();
  const preview = page.getByTestId('research-note-group-preview');
  await expect(preview).toContainText('第二个条件');
  await expect(preview).not.toContainText('第一个条件');
  const edit = await editFromDetails(page);
  const rect = (await edit.boundingBox())!;
  expect(rect.x + rect.width).toBeLessThanOrEqual(390);
  expect(rect.y + rect.height).toBeLessThanOrEqual(760);
  await expect(edit.getByRole('tab', { name: '第二组' })).toHaveAttribute('aria-selected', 'true');
  await expect(edit.getByRole('checkbox', { name: /第二个条件/ })).toBeChecked();
  await edit.screenshot({ path: info.outputPath('edit-tab-selection.png') });
  await edit.getByRole('button', { name: '取消', exact: true }).click();
  await expectEditorSource(editor, /blocks=two-text&blocks=summary/);
});

test('repairs a missing item without discarding the other linked paragraphs or the custom label', async ({ page }) => {
  const editor = await openText(page, false, [
    { type: 'paragraph', id: 'given', text: '保留的条件' },
    { type: 'paragraph', id: 'new', text: '替换后的结论' },
  ]);
  await editor.fill('[结论 A](#research-note/hash-target?blocks=gone&blocks=given&label=1)');
  await runNotebookAction(page.getByTestId('research-notebook'), '切换为只读模式');
  const link = page.locator('[data-block-id="hash-body"]').getByRole('link', { name: '结论 A', exact: true });
  await link.click();
  const preview = page.getByTestId('research-note-group-preview');
  await expect(preview).toContainText('保留的条件');
  await expect(preview).toContainText('所引用的内容已删除');
  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);
  await expect(link).toBeFocused();
  await runNotebookAction(page.getByTestId('research-notebook'), '切换为编辑模式');
  await link.dblclick();
  await expect(preview).toContainText('所引用的内容已删除');
  const edit = await editFromDetails(page);
  const apply = edit.getByRole('button', { name: '应用引用修改' });
  await expect(apply).toBeDisabled();
  const missing = edit.getByRole('checkbox', { name: '移除失效内容 gone' });
  await missing.click();
  await expect(missing).toHaveCount(0);
  await expect(edit.getByRole('checkbox', { name: '保留的条件' })).toBeChecked();
  await edit.getByRole('checkbox', { name: '替换后的结论' }).check();
  await apply.click();
  await expectEditorSource(editor, '[结论 A](#research-note/hash-target?blocks=given&blocks=new&label=1)');
});

test('customizes a whole note and a single atom and restores the automatic title', async ({ page }) => {
  const editor = await openText(page, false, [{ type: 'heading', id: 'lemma', level: 2, text: '平方非负性' }]);
  const picker = page.getByRole('dialog', { name: '插入笔记引用' });
  await editor.fill('@均方');
  await picker.getByRole('option', { name: '均方误差笔记', exact: true }).click();
  await picker.getByRole('textbox', { name: '显示文字' }).fill('误差分析');
  await picker.getByRole('option', { name: '引用整篇笔记' }).click();
  await expectEditorSource(editor, '[误差分析](#research-note/hash-target?label=1)');
  await editor.press('F2');
  const edit = await editFromDetails(page);
  await edit.getByRole('combobox', { name: '引用内容' }).selectOption({ label: '平方非负性 · 标题' });
  await edit.getByRole('textbox', { name: '显示文字' }).fill('定理一');
  await edit.getByRole('button', { name: '应用引用修改' }).click();
  await expectEditorSource(editor, '[定理一](#research-note/hash-target?atom=heading&block=lemma&label=1)');
  await editor.locator('[data-reference-kind="note"]').press('Enter');
  await expect(page.getByTestId('research-note-group-preview')).toContainText('平方非负性');
  await editFromDetails(page);
  await edit.getByRole('textbox', { name: '显示文字' }).clear();
  await edit.getByRole('button', { name: '应用引用修改' }).click();
  await expectEditorSource(editor, '[平方非负性](#research-note/hash-target?atom=heading&block=lemma)');
});

test("opens a term-only picker immediately for # and keeps @ for notes", async ({ page }, info) => {
  const editor = await openText(page);
  await editor.fill("#");
  const picker = page.getByRole("dialog", { name: "插入术语", exact: true });
  await expect(picker).toBeVisible();
  await expect(picker.getByRole("option", { name: "均方误差", exact: true })).toBeVisible();
  await expect(picker.getByRole("option", { name: "均方误差笔记", exact: true })).toHaveCount(0);
  await picker.getByLabel("术语引用形式", { exact: true }).selectOption("full");
  await page.screenshot({ path: info.outputPath("hash-term-picker.png") });
  await editor.press("Enter");
  await expectEditorSource(editor, "[均方误差（Mean squared error, MSE）](mewiki-term:hash-mse?display=full)");
  await expect(editor).toBeFocused();
  await editor.fill("@均方");
  const notes = page.getByRole("dialog", { name: "插入笔记引用", exact: true });
  await expect(notes.getByRole("option", { name: "均方误差笔记", exact: true })).toBeVisible();
  await expect(notes.getByRole("option", { name: "均方误差", exact: true })).toHaveCount(0);
  await expect(notes.getByLabel("术语引用形式", { exact: true })).toHaveCount(0);
  await editor.press("Enter");
  await expectEditorSource(editor, '@均方');
  await expect(notes.getByRole('status')).toHaveText('这篇笔记暂无可引用的内容');
  await notes.getByRole('button', { name: '返回笔记选择', exact: true }).click();
  await expect(notes.getByRole('searchbox', { name: '搜索笔记', exact: true })).toBeFocused();
  await notes.getByRole('option', { name: '均方误差笔记', exact: true }).click();
  await notes.getByRole('option', { name: '引用整篇笔记', exact: true }).click();
  await expectEditorSource(editor, "[均方误差笔记](#research-note/hash-target)");
});

test("keeps headings, code, math and URL fragments ordinary and preserves cancelled text", async ({ page }) => {
  const editor = await openText(page);
  const picker = page.getByRole("dialog", { name: "插入术语", exact: true });
  await editor.fill("#");
  await expect(picker).toBeVisible();
  await editor.press("Space");
  await expect(picker).toHaveCount(0);
  await expectEditorSource(editor, "# ");
  await expect(editor.locator("h1")).toHaveCount(1);
  await editor.press("Control+Alt+0");
  for (const text of ["## 标题", "\\#均方", "`#均方", "$x+#均方", "[文档](#section", "https://example.com/#section", "C#"]) {
    await editor.fill(text);
    await expect(picker).toHaveCount(0);
    await expect(editor).toHaveText(text);
  }
  await editor.fill("前文 #MSE");
  await expect(picker.getByRole("option", { name: "均方误差", exact: true })).toBeVisible();
  await editor.press("Escape");
  await expect(picker).toHaveCount(0);
  await expectEditorSource(editor, "前文 #MSE");
  await expect(editor).toBeFocused();
  await editor.press("ArrowLeft");
  await expect(picker).toBeVisible();
  await picker.getByRole("button", { name: "取消术语选择", exact: true }).click();
  await expectEditorSource(editor, "前文 #MSE");
});

test("shows the term dialog and reference formats even with an empty dictionary", async ({ page }) => {
  const editor = await openText(page, true);
  await editor.fill("#");
  const picker = page.getByRole("dialog", { name: "插入术语", exact: true });
  await expect(picker).toBeVisible();
  await expect(picker.getByLabel("术语引用形式", { exact: true })).toBeVisible();
  await expect(picker).toContainText("没有匹配的术语");
  await picker.getByRole("searchbox", { name: "搜索术语", exact: true }).fill("未收录");
  await expect(picker).toBeVisible();
  await picker.getByRole("searchbox").press("Escape");
  await expect(editor).toHaveText("#");
  await expectEditorSource(editor, "\\#");
});

for (const order of ["before", "after"] as const) test(`waits for Chinese composition to commit ${order} compositionend`, async ({ page }) => {
  const editor = await openText(page);
  await startEditorComposition(editor, "#均");
  const picker = page.getByRole("dialog", { name: "插入术语", exact: true });
  await expect(picker).toHaveCount(0);
  await finishEditorComposition(editor, "#均方", order);
  await expect(picker.getByRole("option", { name: "均方误差", exact: true })).toBeVisible();
  await expect(editor).toHaveText("#均方");
  await expectEditorSource(editor, "\\#均方");
  await editor.press("Enter");
  await expectEditorSource(editor, "[均方误差](mewiki-term:hash-mse)");
});
