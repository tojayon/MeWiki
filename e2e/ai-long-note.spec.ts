import { expect, test } from '@playwright/test';
import { createNotebookFixture } from '../src/domain/testUtils/notebook.ts';
import { expandAiProposalCards, openAiWorkspace } from './helpers/ai.ts';

test('resumes a saved long-note task and applies only the chapter under review', async ({ page }) => {
  const state = createNotebookFixture();
  const noteId = 'fixture-definition';
  const note = state.notes.find(item => item.id === noteId)!;
  state.activeNoteId = noteId;
  state.view = 'notes';
  state.open = true;
  note.blocks = [
    { id: 'definition', type: 'heading', text: '定义章节', level: 2 },
    { id: 'term', type: 'paragraph', text: '初始定义。' },
    { id: 'example', type: 'heading', text: '例子章节', level: 2 },
    { id: 'example-text', type: 'paragraph', text: '初始例子。' },
  ];
  await page.addInitScript(value => {
    if (!localStorage.getItem('mewiki:research-notebook')) localStorage.setItem('mewiki:research-notebook', JSON.stringify(value));
    localStorage.setItem('mewiki:locale', 'zh-CN');
    localStorage.setItem('mewiki:research-notebook-mode', 'edit');
  }, state);
  await page.route(/\/api\/research-library\/catalog(?:\?|$)/, route => route.fulfill({ json: { libraries: [{ id: 'default', name: '编辑任务测试库', directory: null }], contextDefaults: {} } }));
  await page.route(/\/api\/research-library(?:\?|$)/, route => route.fulfill({ json: { directory: null, file: null } }));
  await page.route('**/api/mewiki/ai/settings', route => route.fulfill({ json: { revision: '0', defaultProviderId: 'test', providers: [{ id: 'test', name: '虚构服务', model: 'test', baseUrl: 'http://127.0.0.1:9999/v1', protocol: 'openai-chat', hasApiKey: false }] } }));
  let turn = 0;
  const call = (name: string, args: object) => ({ id: crypto.randomUUID(), name, arguments: JSON.stringify(args) });
  await page.route('**/api/mewiki/ai/chat', async route => {
    const request = route.request().postDataJSON();
    let calls, content = '';
    switch (++turn) {
      case 1:
        expect(request.tools.some((tool: { name: string }) => tool.name === 'update_edit_task')).toBe(true);
        calls = [call('read_note_sections', { noteId }), call('read_note_sections', { noteId, sectionId: 'definition' }), call('read_note_sections', { noteId, sectionId: 'example' })];
        break;
      case 2:
        expect(JSON.stringify(request.messages)).toContain('初始例子。');
        calls = [call('propose_edit', { action: 'block-update', noteId, blockId: 'term', fields: { text: '修改后的定义。' } }),
          call('propose_edit', { action: 'block-update', noteId, blockId: 'example-text', fields: { text: '修改后的例子。' } }),
          call('update_edit_task', { decisions: '统一概念名', next: '检查剩余章节', reviewedSectionIds: ['definition', 'example'] })];
        break;
      case 3: content = '两个章节已有建议。'; break;
      case 4: {
        const record = request.messages.find((message: { content: string }) => message.content.startsWith('长笔记编辑任务。'));
        const task = JSON.parse(record.content.split('\n').at(-1));
        expect(task.decisions).toBe('统一概念名');
        expect(task.changedSectionIds).toEqual(['definition']);
        expect(task.suggestions.map((item: { state: string }) => item.state)).toEqual(['applied', 'pending']);
        calls = [call('read_note_sections', { noteId, sectionId: 'definition' }), call('read_note_sections', { noteId, sectionId: 'example', draft: true })];
        break;
      }
      case 5:
        expect(JSON.stringify(request.messages)).toContain('修改后的例子。');
        expect(JSON.stringify(request.messages)).toContain('修改后的定义。');
        calls = [call('update_edit_task', { next: '', completed: true, reviewedSectionIds: ['definition'] })];
        break;
      default: content = '检查结束。';
    }
    await route.fulfill({ contentType: 'application/x-ndjson', body: JSON.stringify({ type: 'done', result: { message: { role: 'assistant', content, ...(calls ? { toolCalls: calls } : {}) }, usage: { inputTokens: 10, outputTokens: 3, cachedInputTokens: 5 } } }) + '\n' });
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const ai = await openAiWorkspace(page);
  await ai.getByRole('button', { name: '对话历史', exact: true }).click();
  await ai.getByRole('button', { name: '新建对话', exact: true }).click();
  const toggle = ai.getByRole('button', { name: '长笔记编辑', exact: true });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await ai.getByRole('textbox', { name: '任务要求' }).fill('统一两个章节的写法');
  await ai.getByRole('button', { name: '发送消息', exact: true }).click();
  await expect(ai.getByText('两个章节已有建议。', { exact: true })).toBeVisible({ timeout: 20000 });
  await expandAiProposalCards(ai);
  await ai.locator('.mewiki-ai-proposal').filter({ hasText: '定义章节' }).getByRole('button', { name: '查看修改', exact: true }).click();
  await page.getByTestId('mewiki-ai-review').getByRole('button', { name: '应用本章修改', exact: true }).click();
  await expect(ai.getByText('已应用', { exact: true })).toHaveCount(1);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await openAiWorkspace(page);
  await ai.getByRole('button', { name: '继续编辑任务', exact: true }).click();
  await expect(ai.getByText('检查结束。', { exact: true })).toBeVisible({ timeout: 20000 });
  await expect(ai.getByText('编辑方案已生成', { exact: true })).toBeVisible();
  await expandAiProposalCards(ai);
  await expect(ai.locator('.mewiki-ai-proposal').filter({ hasText: '例子章节' }).getByRole('button', { name: '应用建议', exact: true })).toBeVisible();
});
