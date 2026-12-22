import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { expect, test } from '@playwright/test';
import path from 'node:path';
import { createNotebookFixture } from '../src/domain/testUtils/notebook.ts';
import { ResearchLibraryStore } from '../server/researchLibraryStore.ts';
import { createExternalAiReview } from '../src/ai/externalReview.ts';
import { expandAiProposalCards, openAiWorkspace } from './helpers/ai.ts';

test('reviews and reverts a renamed tab and a populated new tab from MCP after reopening', async ({ page, request }, info) => {
  const settings = process.env.MEWIKI_RESEARCH_SETTINGS;
  test.skip(!settings || !!process.env.MEWIKI_BASE_URL, 'Requires an isolated local store');
  const notebook = createNotebookFixture(), noteId = 'fixture-definition', blockId = 'responses';
  const sourceNoteId = 'fixture-conditions', sourceId = sourceNoteId + ':text';
  const reference = { sourceNoteId, sourceTitle: '适用条件', blockIds: [sourceId] };
  const old = { id: 'existing', type: 'noteEmbed' as const, ...reference };
  const tabs = [{ id: 'one', title: 'Plant-01', blocks: [] }, { id: 'two', title: '标签 2', blocks: [old] }];
  notebook.activeNoteId = noteId;
  notebook.view = 'notes';
  notebook.notes.find(note => note.id === noteId)!.blocks = [
    { id: 'heading', type: 'heading', level: 2, text: '全响应解析解' },
    { id: blockId, type: 'examples', title: '分组', tabs },
  ];
  const response = await request.post('/api/research-library/catalog', { headers: { 'X-WebBench-Request': 'research-library' },
    data: { name: '标签页审阅', directory: info.outputPath('library'), mode: 'create', notebook } });
  expect(response.ok(), await response.text()).toBeTruthy();
  const { id } = await response.json();
  const store = new ResearchLibraryStore({ settingsFile: path.resolve(settings!) });
  const saved = async () => {
    const block = (await store.read(id)).file!.notebook.notes.find(note => note.id === noteId)!.blocks[1];
    return block.type === 'examples' ? block.tabs : [];
  };
  const client = new Client({ name: 'tab-fixture', version: '1' });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath,
      args: ['--experimental-strip-types', path.resolve('scripts/mewiki-mcp.mjs'), '--library', id, '--settings', path.resolve(settings!)] }));
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
      return JSON.parse((result.content as { text: string }[])[0].text);
    };
    expect(client.getInstructions()).toContain('tab-update');
    expect((await call('get_capabilities')).contentTypes).toContainEqual(expect.objectContaining({
      type: 'examples', actions: expect.arrayContaining(['tab-update', 'tab-insert']),
    }));
    const group = await call('read_block', { noteId, blockId });
    expect(group.operations).toContain('tab-insert');
    expect((await call('get_edit_schema', { action: 'tab-update' })).parameters.required).toContain('title');
    await call('propose_edit', { action: 'tab-update', noteId, blockId, tabId: group.tabs[1].id, title: 'Plant-02' });
    const added = await call('propose_edit', { action: 'tab-insert', noteId, blockId, title: 'Plant-03' });
    await call('read_note', { noteId: sourceNoteId });
    await call('read_block', { noteId: sourceNoteId, blockId: sourceId });
    const child = await call('propose_edit', { action: 'block-insert', noteId, blockType: 'noteEmbed', container: added.container, fields: reference });
    expect(child.proposalId).toBe(added.proposalId);
    expect(await call('submit_review')).toMatchObject({ count: 2 });
    expect(await saved()).toEqual(tabs);
    await page.addInitScript(() => {
      localStorage.setItem('mewiki:locale', 'zh-CN');
      localStorage.setItem('mewiki:research-notebook-mode', 'edit');
    });
    await page.goto('/?library=' + id);
    const ai = await openAiWorkspace(page);
    const history = ai.getByRole('dialog', { name: '对话历史' });
    const trigger = ai.getByRole('button', { name: '对话历史', exact: true });
    await trigger.click();
    await history.getByLabel('全选待审修改').check();
    await history.getByRole('button', { name: '同意 2 项' }).click();
    await expect(ai.getByText('已同意并保存 2 项修改。')).toBeVisible();
    const expected = [tabs[0], { ...tabs[1], title: 'Plant-02' },
      { id: added.tabId, title: 'Plant-03', blocks: [{ ...old, id: child.blockId }] }];
    await expect.poll(saved).toEqual(expected);
    await page.reload();
    const groupView = page.locator('.research-examples').first();
    await expect(groupView.getByRole('tab', { name: 'Plant-02' })).toBeVisible();
    await groupView.getByRole('tab', { name: 'Plant-03' }).click();
    await expect(groupView).toContainText('通用内容。');
    await openAiWorkspace(page);
    await trigger.click();
    await history.getByText('外部修改记录（1）').click();
    await history.getByRole('button', { name: /^查看版本记录/ }).click();
    const versions = page.getByTestId('mewiki-review-versions');
    const select = versions.getByLabel('本批建议');
    await expect(select.locator('option').first()).toContainText('Plant-02');
    await select.selectOption({ index: 1 });
    await expect(versions.locator('.mewiki-version-content > .mewiki-version-columns')).toContainText('引用笔记内容 · 适用条件');
    await versions.screenshot({ path: info.outputPath('tab-versions.png') });
    await versions.getByRole('button', { name: '撤回本批同时应用的 2 项' }).click();
    await expect.poll(saved).toEqual(tabs);
    await versions.getByRole('button', { name: '再次应用' }).click();
    await expect.poll(saved).toEqual([...tabs, expected[2]]);
    await select.selectOption({ index: 0 });
    await versions.getByRole('button', { name: '再次应用' }).click();
    await expect.poll(saved).toEqual(expected);
  } finally {
    await client.close();
  }
});

test('approves native insertions submitted in two conversations from the same revision', async ({ page, request }, info) => {
  const settings = process.env.MEWIKI_RESEARCH_SETTINGS;
  test.skip(!settings || !!process.env.MEWIKI_BASE_URL, 'Run with isolated MEWIKI_RESEARCH_SETTINGS and local preview');
  const notebook = createNotebookFixture(), noteId = 'fixture-definition';
  notebook.terms = [...(notebook.terms ?? []), { id: 'mcp-term', name: '校验信号', meaning: '用于验证公式说明。', aliases: [] }];
  notebook.activeNoteId = noteId;
  notebook.view = 'notes';
  const headers = { 'X-WebBench-Request': 'research-library' };
  const registered = await request.post('/api/research-library/catalog', { headers, data: {
    name: '外部审阅验收', directory: info.outputPath('library'), mode: 'create', notebook,
  } });
  expect(registered.ok(), await registered.text()).toBeTruthy();
  const { id } = await registered.json();
  const client = new Client({ name: 'edge-fixture', version: '1' });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath,
      args: ['--experimental-strip-types', path.resolve('scripts/mewiki-mcp.mjs'), '--library', id, '--settings', path.resolve(settings!)] }));
    const call = (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args });
    const catalog = await call('get_capabilities');
    expect(catalog.isError).toBeFalsy();
    expect(JSON.stringify(catalog.content)).toContain('表格');
    expect((await call('read_note', { noteId })).isError).toBeFalsy();
    const beforeBlockId = noteId + ':text';
    expect((await call('read_block', { noteId, blockId: beforeBlockId })).isError).toBeFalsy();
    expect((await call('get_edit_schema', { action: 'block-insert', blockType: 'markdown' })).isError).toBeFalsy();
    const table = { type: 'markdown', kind: 'table', text: '| 参数 | 数值 |\n| --- | --- |\n| 测试参数 | 20 |' };
    const submit = async (blockType: string, fields: Record<string, unknown>) => {
      expect((await call('propose_edit', { action: 'block-insert', noteId, beforeBlockId, blockType, fields })).isError).toBeFalsy();
      const receipt = await call('submit_review');
      expect(receipt.isError).toBeFalsy();
      const location = JSON.parse((receipt.content as { text: string }[])[0].text).location as string;
      return location.split(' → ').at(-1)!;
    };
    const read = async (name: string, args: Record<string, unknown>) => {
      const result = await call(name, args);
      expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
      return JSON.parse((result.content as { text: string }[])[0].text);
    };
    const { entry: symbol } = await read('read_dictionary_entry', { kind: 'symbol', entryId: 'example-matrix' });
    const { entry: term } = await read('read_dictionary_entry', { kind: 'term', entryId: 'mcp-term' });
    const { referenceMarkdown } = await read('read_note', { noteId: 'fixture-conditions' });
    const conditions = `**解释说明**\n\n用 ${symbol.resolved.markdown} 校验 ${term.referenceMarkdown}，详见 ${referenceMarkdown}。`;
    const { type: tableType, ...tableFields } = table;
    const formulaFields = { tex: 'x=1', conditions, showExplanation: true };
    const formula = { type: 'formula', ...formulaFields, tex: '{x}=1', parts: [
      { type: 'latex', tex: 'x' }, { type: 'operator', operator: 'equals' }, { type: 'operator', operator: 'one' },
    ] };
    const first = await submit(tableType, tableFields), second = await submit(formula.type, formulaFields);
    const saved = async () => (await (await request.get('/api/research-library?library=' + id)).json())
      .file.notebook.notes.find((note: { id: string }) => note.id === noteId).blocks;
    expect(await saved()).not.toContainEqual(expect.objectContaining(table));
    await page.addInitScript(() => {
      localStorage.setItem('mewiki:locale', 'zh-CN');
      localStorage.setItem('mewiki:research-notebook-mode', 'edit');
    });
    await page.goto('/?library=' + id);
    const ai = await openAiWorkspace(page);
    const approve = async (title: string) => {
      await ai.getByRole('button', { name: '对话历史', exact: true }).click();
      const history = ai.getByRole('dialog', { name: '对话历史', exact: true });
      await history.getByText('外部修改记录（2）', { exact: true }).click();
      await history.getByRole('button', { name: title, exact: true }).click();
      await expect(ai.locator('.mewiki-ai-session-title')).toHaveText(title);
      await expandAiProposalCards(ai);
      await ai.getByRole('button', { name: '应用建议', exact: true }).click({ timeout: 8000 });
    };
    await approve(first);
    await expect.poll(saved).toContainEqual(expect.objectContaining(table));
    expect(await saved()).not.toContainEqual(expect.objectContaining(formula));
    await approve(second);
    await expect.poll(saved).toEqual([
      expect.objectContaining(table), expect.objectContaining(formula), expect.objectContaining({ id: beforeBlockId }),
    ]);
    const explanation = page.locator('.research-formula-explanation');
    await expect(explanation.locator('strong')).toHaveText('解释说明');
    await expect(explanation.locator('.research-dictionary-symbol-reference .katex')).toBeVisible();
    await expect(explanation.getByRole('button', { name: '术语：校验信号' })).toBeVisible();
    await expect(explanation.getByRole('link', { name: '适用条件' })).toHaveAttribute('href', '#research-note/fixture-conditions');
  } finally {
    await client.close();
  }
});

test('reviews multiple submissions by note in history, keeps the active draft and stops on overlapping writes', async ({ page, request }, info) => {
  const settings = process.env.MEWIKI_RESEARCH_SETTINGS;
  test.skip(!settings || !!process.env.MEWIKI_BASE_URL, 'Requires an isolated local store');
  const notebook = createNotebookFixture(), noteId = 'fixture-definition', other = 'fixture-conditions';
  notebook.activeNoteId = noteId;
  notebook.view = 'notes';
  const directory = info.outputPath('library');
  const response = await request.post('/api/research-library/catalog', { headers: { 'X-WebBench-Request': 'research-library' },
    data: { name: '分组审批', directory, mode: 'create', notebook } });
  expect(response.ok(), await response.text()).toBeTruthy();
  const { id } = await response.json();
  const store = new ResearchLibraryStore({ settingsFile: path.resolve(settings!) });
  const saved = async () => (await (await request.get('/api/research-library?library=' + id)).json()).file.notebook as typeof notebook;
  const snapshot = await store.read(id);
  const call = createExternalAiReview({ libraryId: id, read: async () => snapshot.file!,
    archive: (revision, session) => store.archiveExternalAiReview(id, directory, revision, session) });
  await page.addInitScript(() => {
    localStorage.setItem('mewiki:locale', 'zh-CN');
    localStorage.setItem('mewiki:research-notebook-mode', 'edit');
  });
  await page.goto('/?library=' + id);
  const ai = await openAiWorkspace(page);
  const prompt = ai.getByRole('textbox', { name: '任务要求', exact: true });
  await expect(prompt).toBeEditable();
  await prompt.fill('保留这个草稿');
  await call('read_note', { noteId });
  await call('read_note', { noteId: other });
  const insert = (target: string, text: string) => call('propose_edit', {
    action: 'block-insert', blockType: 'paragraph', noteId: target, fields: { text },
  });
  for (let i = 0; i < 21; i++) await insert(noteId, '定义段' + i);
  await insert(other, '保留到下一次');
  await call('submit_review');
  await insert(noteId, '第二批');
  await call('submit_review');
  const history = ai.getByRole('dialog', { name: '对话历史' });
  const trigger = ai.getByRole('button', { name: '对话历史', exact: true });
  await trigger.click();
  await expect(history.getByText('2 批 · 22 项')).toBeVisible();
  await expect(history.getByRole('button', { name: '批量同意' })).toBeDisabled();
  await history.getByRole('button', { name: /^关系定义.*2 批/ }).click();
  await history.getByLabel('选择《关系定义》第 2 批').check();
  await expect(history.getByRole('button', { name: '同意 1 项' })).toBeEnabled();
  await history.getByLabel('选择《关系定义》第 1 批').check();
  await expect(history.getByLabel('选择《关系定义》的待审修改')).toBeChecked();
  await expect(history.getByLabel('选择《适用条件》的待审修改')).not.toBeChecked();
  expect(await history.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await history.screenshot({ path: info.outputPath('history.png') });
  await history.getByRole('button', { name: '同意 22 项' }).click();
  await expect(ai.getByText('已同意并保存 22 项修改。')).toBeVisible();
  const notes = (await saved()).notes;
  expect(notes.find(item => item.id === noteId)?.blocks.slice(-2)).toMatchObject([{ text: '定义段20' }, { text: '第二批' }]);
  expect(notes.find(item => item.id === other)?.blocks).not.toContainEqual(expect.objectContaining({ text: '保留到下一次' }));
  await expect(prompt).toHaveValue('保留这个草稿');
  await page.reload();
  await openAiWorkspace(page);
  await expect(prompt).toHaveValue('保留这个草稿');
  await trigger.click();
  await expect(history.getByLabel('选择《适用条件》的待审修改')).toBeVisible();
  await expect(history.getByLabel('选择《关系定义》的待审修改')).toHaveCount(0);
  await history.getByLabel('全选待审修改').check();
  await history.getByRole('button', { name: '同意 1 项' }).click();
  await expect(ai.getByText('已同意并保存 1 项修改。')).toBeVisible();
  if (await history.isVisible()) await trigger.click();
  const fresh = await store.read(id);
  const follow = createExternalAiReview({ libraryId: id, read: async () => fresh.file!,
    archive: (revision, session) => store.archiveExternalAiReview(id, directory, revision, session) });
  await follow('read_note', { noteId });
  await follow('read_block', { noteId, blockId: noteId + ':text' });
  for (const text of ['第一稿', '另一稿']) {
    await follow('propose_edit', { action: 'block-update', noteId, blockId: noteId + ':text', fields: { text } });
    await follow('submit_review');
  }
  await trigger.click();
  await history.getByLabel('全选待审修改').check();
  await history.getByRole('button', { name: '同意 2 项' }).click();
  await expect(history.getByRole('alert')).toContainText('本次未应用任何修改');
  expect((await saved()).notes).toEqual(fresh.file!.notebook.notes);
  await history.getByRole('button', { name: /^关系定义.*2 批/ }).click();
  await history.getByLabel('选择《关系定义》第 2 批').uncheck();
  await history.getByRole('button', { name: '同意 1 项' }).click();
  await expect.poll(async () => (await saved()).notes.find(note => note.id === noteId)?.blocks[0]).toMatchObject({ text: '第一稿' });
  if (!await history.isVisible()) await trigger.click();
  const toggle = history.getByRole('button', { name: /^关系定义.*1 批/ });
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await history.getByRole('button', { name: /查看《关系定义》第 .* 批修改/ }).click();
  await expect(page.getByTestId('mewiki-ai-review')).toBeVisible();
  await expect(page.getByTestId('mewiki-ai-review')).toContainText('另一稿');
  await page.getByTestId('mewiki-ai-review').getByRole('button', { name: '移出待审', exact: true }).click();
  await expect(page.getByTestId('mewiki-ai-review')).toHaveCount(0);
  await trigger.click();
  await expect(history.getByText(/外部修改记录/)).toBeVisible();
  await expect(history.getByLabel('全选待审修改')).toHaveCount(0);
  expect((await saved()).notes.find(note => note.id === noteId)?.blocks[0]).toMatchObject({ text: '第一稿' });
});

test('waits for complete history and distinguishes two identically named notes in read-only mode', async ({ page, request }, info) => {
  const settings = process.env.MEWIKI_RESEARCH_SETTINGS;
  test.skip(!settings || !!process.env.MEWIKI_BASE_URL, 'Requires an isolated local store');
  const notebook = createNotebookFixture(), ids = ['fixture-definition', 'fixture-conditions'];
  notebook.activeNoteId = ids[0];
  notebook.view = 'notes';
  ids.forEach((id, index) => {
    const note = notebook.notes.find(item => item.id === id)!;
    note.title = '同名笔记';
    note.tags = [index ? '假设' : '定义'];
  });
  const directory = info.outputPath('library');
  const response = await request.post('/api/research-library/catalog', { headers: { 'X-WebBench-Request': 'research-library' },
    data: { name: '同名与只读', directory, mode: 'create', notebook } });
  expect(response.ok(), await response.text()).toBeTruthy();
  const { id } = await response.json();
  const store = new ResearchLibraryStore({ settingsFile: path.resolve(settings!) });
  const snapshot = await store.read(id);
  const call = createExternalAiReview({ libraryId: id, read: async () => snapshot.file!,
    archive: (revision, session) => store.archiveExternalAiReview(id, directory, revision, session) });
  for (const noteId of ids) {
    await call('read_note', { noteId });
    await call('propose_edit', { action: 'block-insert', noteId, blockType: 'paragraph', fields: { text: '新增' + noteId } });
    await call('submit_review');
  }
  await page.addInitScript(() => {
    localStorage.setItem('mewiki:locale', 'zh-CN');
    localStorage.setItem('mewiki:research-notebook-mode', 'read');
  });
  let ready!: () => void;
  const release = new Promise<void>(resolve => { ready = resolve; });
  await page.route('**/ai-conversations?*operation=list', async route => {
    await release;
    await route.continue();
  }, { times: 1 });
  await page.goto('/?library=' + id);
  const ai = await openAiWorkspace(page);
  const history = ai.getByRole('dialog', { name: '对话历史' });
  await ai.getByRole('button', { name: '对话历史', exact: true }).click();
  try {
    await expect(history.getByRole('status')).toContainText('正在读取 AI 对话');
    await expect(history.getByLabel('全选待审修改')).toHaveCount(0);
  } finally { ready(); }
  await expect(history.getByText(/当前为只读模式/)).toBeVisible();
  await expect(history.getByLabel(/选择《同名笔记 · 定义/)).toBeVisible();
  await expect(history.getByLabel(/选择《同名笔记 · 假设/)).toBeVisible();
  await history.getByLabel('全选待审修改').check();
  await expect(history.getByRole('button', { name: '同意 2 项' })).toBeDisabled();
  await history.screenshot({ path: info.outputPath('same-title.png') });
  expect((await store.read(id)).file!.notebook.notes).toEqual(snapshot.file!.notebook.notes);
});

test('saves an active external review with over 64 MiB of repeated note snapshots and reopens its undo history', async ({ page, request }, info) => {
  const settings = process.env.MEWIKI_RESEARCH_SETTINGS;
  test.skip(!settings || !!process.env.MEWIKI_BASE_URL, 'Requires an isolated local store');
  test.setTimeout(120000);
  const notebook = createNotebookFixture(), noteId = 'fixture-definition';
  const note = notebook.notes.find(item => item.id === noteId)!;
  note.blocks.push(...Array.from({ length: 8 }, (_, i) => ({
    type: 'paragraph' as const, id: 'long-' + i, text: '量测条件与约束。'.repeat(640),
  })));
  notebook.activeNoteId = noteId;
  notebook.view = 'notes';
  const directory = info.outputPath('library');
  const response = await request.post('/api/research-library/catalog', { headers: { 'X-WebBench-Request': 'research-library' },
    data: { name: '长笔记测试', directory, mode: 'create', notebook } });
  expect(response.ok(), await response.text()).toBeTruthy();
  const { id } = await response.json();
  const store = new ResearchLibraryStore({ settingsFile: path.resolve(settings!) });
  const snapshot = await store.read(id);
  const call = createExternalAiReview({ libraryId: id, read: async () => snapshot.file!,
    archive: (revision, session) => store.archiveExternalAiReview(id, directory, revision, session) });
  let offset = 0;
  do {
    const result = await call('read_note', { noteId, offset }) as { nextOffset?: number };
    offset = result.nextOffset ?? 0;
  } while (offset > 0);
  for (let i = 0; i < 100; i++) {
    await call('propose_edit', { action: 'block-insert', noteId, blockType: 'paragraph', fields: { text: '待审段落' + i } });
  }
  await call('submit_review');
  await page.addInitScript(() => {
    localStorage.setItem('mewiki:locale', 'zh-CN');
    localStorage.setItem('mewiki:research-notebook-mode', 'edit');
  });
  await page.goto('/?library=' + id);
  const ai = await openAiWorkspace(page);
  await ai.getByRole('button', { name: '对话历史', exact: true }).click();
  const history = ai.getByRole('dialog', { name: '对话历史' });
  await history.getByLabel('选择《关系定义》的待审修改').check();
  const saving = page.waitForRequest(req => req.url().includes('operation=save-reviews'));
  await history.getByRole('button', { name: '同意 100 项' }).click();
  expect((await saving).headers()['content-encoding']).toBe('gzip');
  await expect(ai.getByText('已同意并保存 100 项修改。')).toBeVisible({ timeout: 35000 });
  const current = await store.aiConversations(id, 'open', {}) as { session: { changes: unknown[] } };
  expect(Buffer.byteLength(JSON.stringify(current.session))).toBeGreaterThan(64 * 1024 * 1024);
  expect(current.session.changes).toHaveLength(100);
  await page.reload();
  await openAiWorkspace(page);
  await expandAiProposalCards(ai);
  await expect(ai.getByRole('button', { name: '撤回此修改', exact: true })).toHaveCount(100);
  await ai.getByRole('button', { name: '撤回此修改', exact: true }).last().click();
  await expect(ai.getByText('此项修改已撤回并保存。')).toBeVisible({ timeout: 35000 });
  expect((await store.read(id)).file!.notebook.notes.find(item => item.id === noteId)?.blocks.at(-1)).toMatchObject({ text: '待审段落98' });
});
