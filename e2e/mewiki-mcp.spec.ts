import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { expect, test } from '@playwright/test';
import path from 'node:path';
import { createNotebookFixture } from '../src/domain/testUtils/notebook.ts';
import { expandAiProposalCards, openAiWorkspace } from './helpers/ai.ts';

test('approves native insertions submitted in two conversations from the same revision', async ({ page, request }, info) => {
  const settings = process.env.MEWIKI_RESEARCH_SETTINGS;
  test.skip(!settings || !!process.env.MEWIKI_BASE_URL, 'Run with isolated MEWIKI_RESEARCH_SETTINGS and local preview');
  const notebook = createNotebookFixture(), noteId = 'fixture-definition';
  notebook.activeNoteId = noteId;
  notebook.view = 'notes';
  const headers = { 'X-WebBench-Request': 'research-library' };
  const registered = await request.post('/api/research-library/catalog', { headers, data: {
    name: '外部审阅验收', directory: info.outputPath('library'), mode: 'create', notebook,
  } });
  expect(registered.ok()).toBeTruthy();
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
    const submit = async (block: typeof table) => {
      const { type: blockType, ...fields } = block;
      expect((await call('propose_edit', { action: 'block-insert', noteId, beforeBlockId, blockType, fields })).isError).toBeFalsy();
      const receipt = await call('submit_review');
      expect(receipt.isError).toBeFalsy();
      const location = JSON.parse((receipt.content as { text: string }[])[0].text).location as string;
      return location.split(' → ').at(-1)!;
    };
    const secondTable = { ...table, text: table.text.replace('20', '35') };
    const first = await submit(table), second = await submit(secondTable);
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
      await ai.getByRole('dialog', { name: '对话历史', exact: true }).getByRole('button', { name: title, exact: true }).click();
      await expect(ai.locator('.mewiki-ai-session-title')).toHaveText(title);
      await expandAiProposalCards(ai);
      await ai.getByRole('button', { name: '应用建议', exact: true }).click({ timeout: 8000 });
    };
    await approve(first);
    await expect.poll(saved).toContainEqual(expect.objectContaining(table));
    expect(await saved()).not.toContainEqual(expect.objectContaining(secondTable));
    await approve(second);
    await expect.poll(saved).toEqual([
      expect.objectContaining(table), expect.objectContaining(secondTable), expect.objectContaining({ id: beforeBlockId }),
    ]);
  } finally {
    await client.close();
  }
});
