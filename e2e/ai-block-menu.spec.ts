import { readSavedAiSession } from './helpers/aiStorage.ts';
import { expect, test, type Page } from '@playwright/test';
import { createNotebookFixture } from '../src/domain/testUtils/notebook.ts';
import { createAiSession } from '../src/ai/session.ts';
import type { AiMessage } from '../src/ai/types.ts';
import { expandAiProposalCards, openAiWorkspace } from './helpers/ai.ts';

const sessionKey = 'mewiki:library:default:ai-session:v1';
async function setup(page: Page, english = false, foundation = false) {
  const state = createNotebookFixture(), note = state.notes.find(item => item.id === 'fixture-definition')!;
  state.activeNoteId = note.id; state.view = foundation ? 'foundations' : 'notes'; state.open = true;
  note.library = foundation ? 'foundation' : 'research';
  state.terms = [...(state.terms ?? []), { id: 'row-term', name: '采样周期', englishAbbreviation: 'SP', meaning: '两次采样的间隔。', aliases: [] }];
  note.blocks = [
    { id: 'row-text', type: 'paragraph', text: '无需选择就能发送的整行内容。' },
    { id: 'row-formula', type: 'formula', section: foundation ? 'given' : undefined, tex: 'x = 1', caption: '初始条件' },
    { id: 'row-tabs', type: 'examples', tabs: [
      { id: 'row-tab-a', title: '第一页', blocks: [{ id: 'row-child-a', type: 'paragraph', text: '第一页内容' }] },
      { id: 'row-tab-b', title: '第二页', blocks: [{ id: 'row-child-b', type: 'paragraph', text: '第二页内容' },
        { id: 'row-copy-child', type: 'paragraph', text: '取 **[旧名称](mewiki-term:row-term?display=english-abbreviation)**、[$x$](mewiki-symbol:example-vector?x2=i) 与 $y^2$。' }] },
    ] },
    { id: 'row-conclusion', type: 'paragraph', section: foundation ? 'conclusion' : undefined, text: '结论行内容' },
  ];
  await page.addInitScript(({ state, english, sessionKey, session }) => {
    if (!sessionStorage.getItem('block-menu-seeded')) {
      localStorage.setItem('mewiki:research-notebook', JSON.stringify(state));
      localStorage.setItem(sessionKey, JSON.stringify(session));
      sessionStorage.setItem('block-menu-seeded', 'yes');
    }
    localStorage.setItem('mewiki:locale', english ? 'en' : 'zh-CN');
    localStorage.setItem('mewiki:research-notebook-mode', 'edit');
    localStorage.setItem('mewiki:research-notebook-outline-collapsed', 'true');
  }, { state, english, sessionKey, session: { ...createAiSession('default'), draft: '保留已有任务草稿' } });
  let requests = 0;
  await page.route('**/api/mewiki/ai/settings', route => route.fulfill({ json: { revision: '0', defaultProviderId: 'test', providers: [{ id: 'test', name: '测试服务', baseUrl: 'http://127.0.0.1:9999/v1', protocol: 'openai-chat', model: 'test-model', hasApiKey: false }] } }));
  await page.route('**/api/mewiki/ai/chat', route => { requests++; return route.fulfill({ contentType: 'application/x-ndjson', body: JSON.stringify({ type: 'done', result: { message: { role: 'assistant', content: '已读取本行引用。' }, usage: { inputTokens: 1, outputTokens: 1 } } }) + '\n' }); });
  page.on('pageerror', error => { throw error; });
  await page.goto('/');
  return { ai: page.getByTestId('mewiki-ai-workspace'), requests: () => requests };
}

async function attachRow(page: Page, id: string, english = false, menuScreenshot?: string) {
  await page.locator(`[data-block-id="${id}"] > .research-block-insert`).getByRole('button', { name: english ? 'Block actions' : '内容块操作', exact: true }).click();
  const menu = page.getByRole('dialog', { name: english ? 'Block actions' : '内容块操作', exact: true });
  if (menuScreenshot) await page.screenshot({ path: menuScreenshot });
  await menu.getByRole('button', { name: english ? 'Send to AI' : '发送到 AI', exact: true }).click();
  await expect(menu).toBeHidden();
}

test('opens the chat at its saved position and leaves the open panel in place when attaching rows', async ({ page }) => {
  const { ai, requests } = await setup(page);
  await openAiWorkspace(page);
  await ai.getByRole('button', { name: '移动AI 面板', exact: true }).press('Shift+ArrowUp');
  const original = await ai.boundingBox();
  await page.getByTestId('mewiki-ai-launcher').click();
  await expect(ai).toBeHidden();
  await attachRow(page, 'row-text');
  const prompt = ai.getByRole('textbox', { name: '任务要求', exact: true });
  await expect(prompt).toHaveValue(/@内容行: 1/);
  expect(await ai.boundingBox()).toEqual(original);
  await attachRow(page, 'row-formula');
  await expect(prompt).toHaveValue(/@内容行: 1.*@内容行: 2/);
  expect(await ai.boundingBox()).toEqual(original);
  expect(requests()).toBe(0);
});

test('sends the latest row answer with a plain follow-up in the same note', async ({ page }) => {
  const { ai } = await setup(page);
  const requests: { messages: AiMessage[] }[] = [];
  const answers = ['早一轮谈的是采样条件。', '上一轮谈的是初始条件。', '已经接上初始条件。'];
  await page.route('**/api/mewiki/ai/chat', route => {
    const content = answers[requests.length];
    requests.push(route.request().postDataJSON());
    const result = { message: { role: 'assistant', content }, usage: { inputTokens: 1, outputTokens: 1 } };
    return route.fulfill({ contentType: 'application/x-ndjson', body: JSON.stringify({ type: 'done', result }) + '\n' });
  });
  await openAiWorkspace(page);
  const prompt = ai.getByRole('textbox', { name: '任务要求', exact: true });
  const send = ai.getByRole('button', { name: '发送消息', exact: true });
  await prompt.fill('先分析采样条件');
  await send.click();
  await expect(ai.getByText(answers[0], { exact: true })).toBeVisible();
  await attachRow(page, 'row-formula');
  await expect(prompt).toHaveValue(/@内容行: 2/);
  await page.keyboard.insertText(' 里的条件是什么意思？');
  await send.click();
  await expect(ai.getByText(answers[1], { exact: true })).toBeVisible();
  await page.reload();
  await expect(ai.getByText(answers[1], { exact: true })).toBeVisible();
  await prompt.fill('展开你刚才的回答');
  await send.click();
  await expect(ai.getByText(answers[2], { exact: true })).toBeVisible();
  expect(requests).toHaveLength(3);
  expect(requests[2].messages.filter(message => message.role === 'assistant').at(-1)?.content).toBe(answers[1]);
  expect(requests[2].messages.at(-1)?.content).toBe('展开你刚才的回答');
});

test('copies clean Markdown from the row menu, including inline and display math', async ({ page, context }) => {
  const { ai, requests } = await setup(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const copy = async (id: string) => {
    const trigger = page.locator(`[data-block-id="${id}"] > .research-block-insert`).getByRole('button', { name: '内容块操作', exact: true });
    await trigger.click();
    const menu = page.getByRole('dialog', { name: '内容块操作', exact: true });
    const action = menu.getByRole('button', { name: '复制为MD', exact: true });
    await expect(action).toBeVisible();
    await action.click();
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(trigger.locator('..').getByRole('status')).toHaveText('已复制 Markdown');
    return (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n');
  };
  await page.getByRole('tab', { name: '第二页', exact: true }).click();
  const prose = '取 **SP**、$\\boldsymbol{x}_{i}(t)$ 与 $y^2$。';
  expect(await copy('row-copy-child')).toBe(prose);
  const tabText = await copy('row-tabs');
  expect(tabText).toContain(`### 第二页\n\n第二页内容\n\n${prose}`);
  expect(tabText).not.toContain('第一页');
  expect(await copy('row-formula')).toBe('$$\nx = 1\n$$\n\n初始条件');
  const editor = page.locator('[data-block-id="row-text"]').getByRole('textbox', { name: '笔记段落', exact: true });
  await editor.click();
  await editor.fill('刚编辑的整行内容。');
  expect(await copy('row-text')).toBe('刚编辑的整行内容。');
  await expect(ai).toBeHidden();
  expect(requests()).toBe(0);
});

test('keeps the copy action available after a clipboard permission error', async ({ page }) => {
  await setup(page, true);
  await page.evaluate(() => {
    let denied = true;
    Object.defineProperty(navigator.clipboard, 'writeText', { value: (text: string) => {
      if (denied) { denied = false; return Promise.reject(new DOMException('Denied', 'NotAllowedError')); }
      (window as Window & { copiedMarkdown?: string }).copiedMarkdown = text;
      return Promise.resolve();
    } });
  });
  const row = page.locator('[data-block-id="row-text"] > .research-block-insert');
  const trigger = row.getByRole('button', { name: 'Block actions', exact: true });
  await trigger.click();
  const menu = page.getByRole('dialog', { name: 'Block actions', exact: true });
  await menu.getByRole('button', { name: 'Send to AI', exact: true }).press('ArrowUp');
  await expect(menu.getByRole('button', { name: 'Copy as Markdown', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu.getByRole('alert')).toHaveText('Copy failed. Allow browser clipboard access and try again.');
  await page.keyboard.press('Enter');
  await expect(row.getByRole('status')).toHaveText('Markdown copied');
  expect(await page.evaluate(() => (window as Window & { copiedMarkdown?: string }).copiedMarkdown)).toBe('无需选择就能发送的整行内容。');
});

test('copies a complete nested content block between notes and creates fresh nested IDs', async ({ page }) => {
  await setup(page);
  const source = page.locator('[data-block-id="row-tabs"] > .research-block-insert');
  await source.getByRole('button', { name: '内容块操作', exact: true }).click();
  const sourceMenu = page.getByRole('dialog', { name: '内容块操作', exact: true });
  const transferRow = sourceMenu.locator('.research-block-copy-paste-row');
  await expect(transferRow.getByRole('button')).toHaveCount(2);
  await expect(transferRow.getByRole('button').nth(0)).toHaveText('复制');
  await expect(transferRow.getByRole('button').nth(1)).toHaveText('粘贴');
  await transferRow.getByRole('button', { name: '复制', exact: true }).click();
  await expect(sourceMenu).toBeHidden();
  await expect(source.getByRole('status')).toHaveText('已复制内容块');

  await page.locator('#research-notebook-sidebar').getByRole('button', { name: '关系应用', exact: true }).click();
  await expect(page.getByLabel('笔记标题', { exact: true })).toHaveValue('关系应用');
  const target = page.locator('[data-block-id="fixture-application:formula"] > .research-block-insert');
  await target.getByRole('button', { name: '内容块操作', exact: true }).click();
  const targetMenu = page.getByRole('dialog', { name: '内容块操作', exact: true });
  const paste = targetMenu.locator('.research-block-copy-paste-row').getByRole('button', { name: '粘贴', exact: true });
  await expect(paste).toBeEnabled();
  await paste.click();
  await expect(targetMenu).toBeHidden();
  await expect(page.locator('.research-note-block.is-examples')).toHaveCount(1);
  await expect(page.locator('.research-note-block.is-examples')).toContainText('第一页内容');
  const ids = await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem('mewiki:research-notebook')!);
    const source = state.notes.find((note: { id: string }) => note.id === 'fixture-definition').blocks.find((block: { id: string }) => block.id === 'row-tabs');
    const target = state.notes.find((note: { id: string }) => note.id === 'fixture-application').blocks.find((block: { type: string }) => block.type === 'examples');
    return { source: [source.id, ...source.tabs.map((tab: { id: string; blocks: { id: string }[] }) => tab.id), ...source.tabs.flatMap((tab: { blocks: { id: string }[] }) => tab.blocks.map(block => block.id))],
      target: [target.id, ...target.tabs.map((tab: { id: string; blocks: { id: string }[] }) => tab.id), ...target.tabs.flatMap((tab: { blocks: { id: string }[] }) => tab.blocks.map(block => block.id))],
      tabTexts: target.tabs.map((tab: { blocks: { text?: string }[] }) => tab.blocks.map(block => block.text ?? '')) };
  });
  expect(new Set(ids.source).size).toBe(ids.source.length);
  expect(ids.target.every((id: string) => !ids.source.includes(id))).toBe(true);
  expect(ids.tabTexts[1][1]).toContain('取');
});

test('copies the selected row with Ctrl+C and pastes it into a focused blank row with Ctrl+V', async ({ page }) => {
  await setup(page);
  const source = page.locator('[data-block-id="row-text"]');
  await source.locator('.research-editable-text').click();
  await page.keyboard.press('Control+c');
  await expect(page.getByRole('status').filter({ hasText: '已复制内容块' })).toHaveCount(1);

  await page.locator('#research-notebook-sidebar').getByRole('button', { name: '关系应用', exact: true }).click();
  await page.getByRole('button', { name: '在笔记末尾插入', exact: true }).click();
  await page.getByRole('button', { name: '段落', exact: true }).click();
  const blank = page.locator('.research-note-block.is-paragraph').last();
  const editor = blank.getByRole('textbox', { name: '笔记段落', exact: true });
  await expect(editor).toBeFocused();
  await page.keyboard.press('Control+v');

  await expect(blank).toContainText('无需选择就能发送的整行内容。');
  const pasted = await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem('mewiki:research-notebook')!);
    return state.notes.find((note: { id: string }) => note.id === 'fixture-application').blocks.at(-1);
  });
  expect(pasted).toMatchObject({ type: 'paragraph', text: '无需选择就能发送的整行内容。' });
  expect(pasted.id).not.toBe('row-text');
});

test('copies only the selected text from a focused content row', async ({ page, context }) => {
  await setup(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const paragraph = page.locator('[data-block-id="row-text"]').getByRole('textbox', { name: '笔记段落', exact: true });
  await paragraph.click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Control+c');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('无需');
});

test('pastes current system clipboard text after copying a whole row', async ({ page, context }) => {
  await setup(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const source = page.locator('[data-block-id="row-text"]');
  await source.locator('.research-editable-text').click();
  await page.keyboard.press('Control+c');
  await expect(page.getByRole('status').filter({ hasText: '已复制内容块' })).toHaveCount(1);
  await page.evaluate(() => navigator.clipboard.writeText('外部剪贴板文字'));

  const target = page.locator('[data-block-id="row-conclusion"]').getByRole('textbox', { name: '笔记段落', exact: true });
  await target.click();
  await page.keyboard.press('End');
  await page.keyboard.press('Control+v');
  await expect(target).toHaveText('结论行内容外部剪贴板文字');
  await expect(page.locator('.research-note-block.is-paragraph')).toHaveCount(3);
});

test('preserves an uncommitted paragraph when pasting a whole row', async ({ page }) => {
  await setup(page);
  await page.locator('[data-block-id="row-text"] .research-editable-text').click();
  await page.keyboard.press('Control+c');
  await page.getByRole('button', { name: '在笔记末尾插入', exact: true }).click();
  await page.getByRole('button', { name: '段落', exact: true }).click();
  const draft = page.getByRole('textbox', { name: '笔记段落', exact: true }).last();
  await expect(draft).toBeFocused();
  const draftId = await draft.locator('xpath=ancestor::section[@data-block-id][1]').getAttribute('data-block-id');
  const draftRow = page.locator(`[data-block-id="${draftId}"]`);
  await page.keyboard.insertText('尚未保存的文字');
  await page.keyboard.press('Control+v');
  await expect(draftRow).toContainText('尚未保存的文字');
  await expect(draftRow.locator('+ .research-note-block')).toContainText('无需选择就能发送的整行内容。');
});

test('inserts two clickable row references into one sentence and retains them after sending', async ({ page }) => {
  const { ai, requests } = await setup(page);
  await attachRow(page, 'row-text');
  const prompt = ai.getByLabel('任务要求', { exact: true });
  await expect(prompt).toHaveValue(/@内容行: 1/);
  const first = ai.getByRole('button', { name: '@内容行: 1', exact: true });
  await first.click();
  const firstPreview = ai.getByRole('dialog', { name: '@内容行: 1', exact: true });
  await expect(firstPreview).toContainText('无需选择就能发送的整行内容。');
  await page.keyboard.press('Escape');
  await expect(firstPreview).toBeHidden();
  await expect(first).toBeFocused();
  await prompt.press('End');
  await page.keyboard.insertText(' 的内容去修改 。');
  await prompt.press('ArrowLeft');
  await attachRow(page, 'row-formula');
  await expect(prompt).toHaveValue(/@内容行: 1 的内容去修改 @内容行: 2。$/);
  expect(requests()).toBe(0);
  await ai.getByRole('button', { name: '发送消息', exact: true }).click();
  const message = ai.locator('.mewiki-ai-message[data-role="user"]').last();
  await expect(message.getByRole('button', { name: '@内容行: 1', exact: true })).toBeVisible();
  await message.getByRole('button', { name: '@内容行: 2', exact: true }).click();
  await expect(ai.getByRole('dialog', { name: '@内容行: 2', exact: true })).toContainText('初始条件');
  await expect(message).not.toContainText('无需选择就能发送的整行内容。');
  await expect.poll(requests).toBe(1);
  await page.keyboard.press('Escape');
  await message.getByRole('button', { name: '编辑消息', exact: true }).click();
  const edit = ai.getByRole('textbox', { name: '编辑消息内容', exact: true });
  await edit.press('End');
  await edit.press('ArrowLeft');
  await edit.press('ArrowLeft');
  expect(await edit.evaluate((field: HTMLTextAreaElement) => field.selectionStart)).toBe((await edit.inputValue()).indexOf('@内容行: 2'));
  await edit.press('Delete');
  await expect(edit).toHaveValue(/@内容行: 1 的内容去修改 。$/);
  await message.getByRole('button', { name: '取消编辑', exact: true }).click();
  await expect(message.getByRole('button', { name: '@内容行: 2', exact: true })).toBeVisible();
});

test('moves and selects across a row reference atomically and deletes the full reference', async ({ page }) => {
  const { ai } = await setup(page);
  await attachRow(page, 'row-text');
  const prompt = ai.getByRole('textbox', { name: '任务要求', exact: true });
  const token = '@内容行: 1';
  const value = '保留已有任务草稿 ' + token;
  const start = value.indexOf(token), end = value.length;
  const range = () => prompt.evaluate((field: HTMLTextAreaElement) => [field.selectionStart, field.selectionEnd]);
  await expect(prompt).toHaveValue(value);
  await prompt.press('End');
  await prompt.press('ArrowLeft');
  expect(await range()).toEqual([start, start]);
  await prompt.press('ArrowRight');
  expect(await range()).toEqual([end, end]);
  await prompt.press('Shift+ArrowLeft');
  expect(await range()).toEqual([start, end]);
  await prompt.press('Shift+ArrowRight');
  expect(await range()).toEqual([end, end]);
  await prompt.press('Control+ArrowLeft');
  expect(await range()).toEqual([start, start]);
  await prompt.evaluate((field: HTMLTextAreaElement, position) => field.setSelectionRange(position, position), start + 1);
  await expect.poll(range).toEqual([start, start]);
  await prompt.press('ArrowRight');
  await prompt.press('Backspace');
  await expect(prompt).toHaveValue(value.slice(0, start));
  await expect(ai.getByRole('button', { name: token, exact: true })).toHaveCount(0);
});

test('shows plain blue row references and square outlines on notebook selections', async ({ page }, info) => {
  const { ai } = await setup(page);
  const text = page.locator('[data-block-id="row-text"] p');
  const selection = await text.evaluate(element => {
    const range = document.createRange();
    range.setStart(element.firstChild!, 2);
    range.setEnd(element.firstChild!, 7);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    return range.toString();
  });
  const outline = page.locator('.mewiki-text-selection-rect');
  await expect(outline).toHaveCount(1);
  await expect(outline).toHaveCSS('border-top-color', 'rgb(1, 53, 124)');
  await expect(outline).toHaveCSS('border-top-left-radius', '0px');
  expect(await page.evaluate(() => document.getSelection()!.toString())).toBe(selection);
  await page.screenshot({ path: info.outputPath('notebook-selection-outline.png') });
  const across = await page.evaluate(() => {
    const selected = document.getSelection()!;
    selected.extend(document.querySelector('[data-block-id="row-conclusion"] p')!.firstChild!, 4);
    return selected.toString();
  });
  expect(across).toContain('结论行内');
  await expect.poll(() => outline.count()).toBeGreaterThan(1);
  expect(await page.evaluate(() => document.getSelection()!.toString())).toBe(across);
  await page.evaluate(() => document.getSelection()!.removeAllRanges());
  await expect(outline).toHaveCount(0);

  await attachRow(page, 'row-text');
  const draft = ai.getByRole('button', { name: '@内容行: 1', exact: true });
  await expect(draft).toHaveCSS('color', 'rgb(1, 53, 124)');
  await expect(draft).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(draft).toHaveCSS('border-top-width', '0px');
  await page.screenshot({ path: info.outputPath('draft-row-spacing.png') });
  await draft.click();
  await expect(ai.getByRole('dialog', { name: '@内容行: 1', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await ai.getByRole('button', { name: '发送消息', exact: true }).click();
  const sent = ai.locator('.mewiki-ai-message[data-role="user"]').getByRole('button', { name: '@内容行: 1', exact: true });
  await expect(sent).toHaveCSS('color', 'rgb(1, 53, 124)');
  await expect(sent).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(sent).toHaveCSS('border-top-width', '0px');
  await expect(sent).toHaveCSS('padding-left', '5px');
  await sent.locator('..').evaluate(element => {
    const range = document.createRange();
    range.setStart(element.firstChild!, 0);
    range.setEnd(element.firstChild!, 4);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
  });
  await expect(page.locator('.mewiki-text-selection-outline[data-floating-chat]')).toBeVisible();
});

test('attaches a whole row without text selection, preserves the draft and restores the reference', async ({ page }, info) => {
  const { ai, requests } = await setup(page);
  await attachRow(page, 'row-text', false, info.outputPath('block-menu-action.png'));
  const row = ai.getByRole('button', { name: '@内容行: 1', exact: true });
  const prompt = ai.getByLabel('任务要求', { exact: true });
  await expect(row).toBeVisible();
  await expect(prompt).toBeFocused();
  await expect(ai.getByLabel('资料范围', { exact: true })).toHaveCount(0);
  await ai.getByRole('button', { name: '添加对象引用', exact: true }).click();
  const referencePicker = ai.getByRole('dialog', { name: '添加对象引用', exact: true });
  await referencePicker.getByLabel('搜索笔记、符号、术语或地图', { exact: true }).press('Escape');
  await expect(prompt).toHaveValue('保留已有任务草稿 @内容行: 1');
  await expect(ai.getByRole('button', { name: '添加对象引用', exact: true })).toBeFocused();
  expect(requests()).toBe(0);
  await expect.poll(() => readSavedAiSession(page).then(value => value?.inlineReferences?.[0]?.reference.kind)).toBe('block');
  await page.reload();
  await row.click();
  const preview = ai.getByRole('dialog', { name: '@内容行: 1', exact: true });
  await expect(preview).toContainText('无需选择就能发送的整行内容。');
  await page.screenshot({ path: info.outputPath('block-menu-row-preview.png') });
  await preview.getByRole('button', { name: '移除此内容行引用', exact: true }).click();
  await expect(row).toHaveCount(0);
  await expect(prompt).toHaveValue(/^保留已有任务草稿\s*$/);
  expect(requests()).toBe(0);
});

test('includes the last editor change and attaches nested tab content and formulas', async ({ page }) => {
  const { ai, requests } = await setup(page);
  const editor = page.locator('[data-block-id="row-text"]').getByRole('textbox', { name: '笔记段落', exact: true });
  await editor.click();
  await editor.fill('刚刚编辑后的完整内容。');
  await attachRow(page, 'row-text');
  await ai.getByRole('button', { name: '@内容行: 1', exact: true }).click();
  await expect(ai.getByRole('dialog', { name: '@内容行: 1', exact: true })).toContainText('刚刚编辑后的完整内容。');
  await page.keyboard.press('Escape');
  await expect(ai.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: 'AI 工作区', exact: true }).click();
  await page.locator('[data-block-id="row-tabs"]').getByRole('tab', { name: '第二页', exact: true }).click();
  await attachRow(page, 'row-child-b');
  await ai.getByRole('button', { name: '@内容行: 5', exact: true }).click();
  await expect(ai.getByRole('dialog', { name: '@内容行: 5', exact: true })).toContainText('第二页内容');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'AI 工作区', exact: true }).click();
  await attachRow(page, 'row-formula');
  await expect(ai.getByRole('button', { name: '@内容行: 2', exact: true })).toBeVisible();
  expect(requests()).toBe(0);
  await ai.getByRole('button', { name: '发送消息', exact: true }).click();
  await expect(ai.locator('.mewiki-ai-message[data-role="user"]').getByRole('button', { name: '@内容行: 2', exact: true })).toBeVisible();
  await expect(ai.locator('.mewiki-ai-message[data-role="assistant"]')).toContainText('已读取本行引用。');
  expect(requests()).toBe(1);
});

test('provides the same menu in foundation conditions and conclusions', async ({ page }) => {
  const { ai, requests } = await setup(page, false, true);
  await page.getByRole('button', { name: '展开条件与结论', exact: true }).click();
  await attachRow(page, 'row-formula');
  await expect(ai.getByRole('button', { name: '@内容行: 2', exact: true })).toBeVisible();
  await attachRow(page, 'row-conclusion');
  await expect(ai.getByRole('button', { name: '@内容行: 7', exact: true })).toBeVisible();
  expect(requests()).toBe(0);
});

test('supports the English action and keyboard navigation without adding an action to the tail picker', async ({ page }) => {
  const { ai, requests } = await setup(page, true);
  await page.locator('[data-block-id="row-text"] > .research-block-insert').getByRole('button', { name: 'Block actions', exact: true }).click();
  const menu = page.getByRole('dialog', { name: 'Block actions', exact: true });
  await menu.press('End');
  await expect(menu.getByRole('button', { name: 'Send to AI', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(ai.getByRole('button', { name: '@Row: 1', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Insert at end of note', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Insert note content', exact: true }).getByRole('button', { name: 'Send to AI', exact: true })).toHaveCount(0);
  expect(requests()).toBe(0);
});

test('reviews a formula row suggestion, saves only after approval and restores the original on undo', async ({ page }, info) => {
  const { ai } = await setup(page);
  await attachRow(page, 'row-formula');
  const savedBlocks = () => page.evaluate(() => JSON.parse(localStorage.getItem('mewiki:research-notebook')!).notes.find((note: { id: string }) => note.id === 'fixture-definition').blocks);
  const original = await savedBlocks();
  let turn = 0;
  await page.route('**/api/mewiki/ai/chat', route => route.fulfill({ contentType: 'application/x-ndjson', body: JSON.stringify({ type: 'done', result: { message: ++turn === 1
    ? { role: 'assistant', content: '', toolCalls: [{ id: 'row-read', name: 'read_block', arguments: JSON.stringify({ noteId: 'fixture-definition', blockId: 'row-formula' }) }] }
    : turn === 2 ? { role: 'assistant', content: '', toolCalls: [{ id: 'row-edit', name: 'propose_edit', arguments: JSON.stringify({ action: 'block-update', noteId: 'fixture-definition', blockId: 'row-formula', fields: { tex: 'x = 2', caption: '修正后的条件' } }) }] }
    : { role: 'assistant', content: '本行公式建议等待确认。' }, usage: { inputTokens: 1, outputTokens: 1 } } }) + '\n' }));
  const prompt = ai.getByLabel('任务要求', { exact: true });
  await prompt.press('End');
  await page.keyboard.insertText(' 修正本行公式并保留其他内容');
  await ai.getByRole('button', { name: '发送消息', exact: true }).click();
  await expect(ai.getByText('本行公式建议等待确认。', { exact: true })).toBeVisible();
  await expandAiProposalCards(ai);
  await ai.getByRole('button', { name: '查看修改', exact: true }).click();
  const review = page.getByTestId('mewiki-ai-review');
  await expect(review).toContainText('修正后的条件');
  expect(await savedBlocks()).toEqual(original);
  const move = ai.getByRole('button', { name: '移动AI 面板', exact: true });
  for (let index = 0; index < 30; index++) await move.press('Shift+ArrowLeft');
  await page.screenshot({ path: info.outputPath('block-menu-formula-review.png') });
  await review.getByRole('button', { name: '同意此修改', exact: true }).click();
  await expect.poll(async () => (await savedBlocks()).find((block: { id: string }) => block.id === 'row-formula')).toEqual({ ...original.find((block: { id: string }) => block.id === 'row-formula'), tex: 'x = 2', caption: '修正后的条件' });
  expect((await savedBlocks()).filter((block: { id: string }) => block.id !== 'row-formula')).toEqual(original.filter((block: { id: string }) => block.id !== 'row-formula'));
  await ai.getByRole('button', { name: '撤回此修改', exact: true }).click();
  await expect.poll(savedBlocks).toEqual(original);
});
