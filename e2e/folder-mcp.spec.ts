import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { expect, test } from '@playwright/test';
import path from 'node:path';
import { createNotebookFixture } from '../src/domain/testUtils/notebook.ts';
import { ResearchLibraryStore } from '../server/researchLibraryStore.ts';
import { openAiWorkspace } from './helpers/ai.ts';

test('MCP 目录草稿经审阅后写入，重载后可整批撤回', async ({ page, request }, info) => {
  const settings = process.env.MEWIKI_RESEARCH_SETTINGS;
  test.skip(!settings || (!!process.env.MEWIKI_BASE_URL && !process.env.MEWIKI_FOLDER_TEST_RUNTIME), '仅在独立测试服务中运行');
  const notebook = createNotebookFixture();
  notebook.view = 'notes';
  const noteId = 'fixture-definition', member = 'fixture-summary';
  notebook.folders = [
    { id: 'base', name: '研究项目', library: 'research', order: 0, parentId: null },
    { id: 'old', name: '旧分类', library: 'research', order: 1, parentId: null },
    { id: 'sub', name: '待整理', library: 'research', order: 0, parentId: 'old' },
  ];
  notebook.notes.find(n => n.id === member)!.folderId = 'old';
  const response = await request.post('/api/research-library/catalog', { headers: { 'X-WebBench-Request': 'research-library' },
    data: { name: '目录审阅', directory: info.outputPath('library'), mode: 'create', notebook } });
  expect(response.ok(), await response.text()).toBeTruthy();
  const { id } = await response.json();
  const store = new ResearchLibraryStore({ settingsFile: path.resolve(settings!) });
  const saved = async () => {
    const { folders, notes } = (await store.read(id)).file!.notebook;
    return { folders, notes: notes.filter(n => [noteId, member].includes(n.id)) };
  };
  const before = await saved();
  const client = new Client({ name: 'folder-test', version: '1' });
  const runtime = process.env.MEWIKI_FOLDER_TEST_RUNTIME;
  try {
    const command = runtime ? path.join(runtime, 'node', 'node.exe') : process.execPath;
    const script = runtime ? path.join(runtime, 'mewiki-mcp.mjs') : path.resolve('scripts/mewiki-mcp.mjs');
    await client.connect(new StdioClientTransport({ command,
      args: ['--experimental-strip-types', script, '--library', id, '--settings', path.resolve(settings!)] }));
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const result = await client.callTool({ name, arguments: args });
      const text = (result.content as { text: string }[])[0].text;
      expect(result.isError, text).toBeFalsy();
      return JSON.parse(text);
    };
    expect(await call('get_capabilities')).toMatchObject({ mcpVersion: '1.18.0', library: { id } });
    await call('list_notes', { foldersOnly: true });
    await call('read_note', { noteId });
    const parent = await call('propose_edit', { action: 'folder-create', fields: { name: '方法' } });
    const child = await call('propose_edit', { action: 'folder-create', fields: { name: '数值计算', parentId: parent.folderId } });
    await call('propose_edit', { action: 'folder-rename', folderId: 'base', fields: { name: '历史记录' } });
    await call('propose_edit', { action: 'folder-move', folderId: 'base', fields: { parentId: parent.folderId, beforeFolderId: child.folderId } });
    await call('propose_edit', { action: 'folder-delete', folderId: 'old' });
    await call('propose_edit', { action: 'note-update', noteId, fields: { folderId: child.folderId } });
    expect(await call('list_notes', { draft: true, folderId: child.folderId })).toMatchObject({
      items: [{ id: noteId, folderPath: '方法 / 数值计算' }],
    });
    const draft = await call('validate_review_draft');
    expect(draft).toMatchObject({ valid: true, staged: 6 });
    expect(await call('submit_review', { draftId: draft.draftId })).toMatchObject({ count: 6 });
  } finally {
    await client.close();
  }
  expect(await saved()).toEqual(before);
  await page.addInitScript(() => {
    localStorage.setItem('mewiki:locale', 'zh-CN');
    localStorage.setItem('mewiki:research-notebook-mode', 'edit');
  });
  await page.goto('/?library=' + id);
  const ai = await openAiWorkspace(page);
  const history = ai.getByRole('dialog', { name: '对话历史' });
  const trigger = ai.getByRole('button', { name: '对话历史', exact: true });
  await trigger.click();
  await expect(history.getByRole('button', { name: /目录 · 旧分类/ })).toBeVisible();
  await history.getByRole('checkbox', { name: '全选待审修改' }).check();
  await history.getByRole('button', { name: '同意 6 项' }).click();
  await expect.poll(async () => (await saved()).folders?.map(f => f.name)).toContain('数值计算');
  const approved = await saved();
  const parentId = approved.folders!.find(f => f.name === '方法')!.id;
  const subId = approved.folders!.find(f => f.name === '数值计算')!.id;
  expect(approved.folders!.find(f => f.id === 'base')).toMatchObject({ name: '历史记录', order: 0, parentId });
  expect(approved.folders!.find(f => f.id === 'sub')!.parentId).toBeNull();
  expect(approved.notes.find(n => n.id === member)?.folderId).toBeUndefined();
  expect(approved.notes.find(n => n.id === noteId)?.folderId).toBe(subId);
  await page.reload();
  await openAiWorkspace(page);
  await trigger.click();
  await history.getByText('外部修改记录（1）').click();
  await history.getByRole('button', { name: /^查看版本记录/ }).click();
  const versions = page.getByTestId('mewiki-review-versions');
  await versions.getByRole('button', { name: '撤回本批同时应用的 6 项' }).click();
  await expect.poll(saved).toEqual(before);
});
