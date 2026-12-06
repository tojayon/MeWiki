import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { expect, test } from '@playwright/test';
import path from 'node:path';
import { createNotebookFixture } from '../src/domain/testUtils/notebook.ts';
import { expandAiProposalCards, openAiWorkspace } from './helpers/ai.ts';

test('shows an external MCP suggestion in local history and writes it only after approval', async ({ page, request }, info) => {
  const settings = process.env.MEWIKI_RESEARCH_SETTINGS;
  test.skip(!settings || !!process.env.MEWIKI_BASE_URL, 'Run with isolated MEWIKI_RESEARCH_SETTINGS and local preview');
  const notebook = createNotebookFixture(), noteId = 'fixture-definition';
  notebook.activeNoteId = noteId;
  notebook.view = 'notes';
  const blockId = noteId + ':text';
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
    expect((await call('read_block', { noteId, blockId })).isError).toBeFalsy();
    expect((await call('propose_edit', { action: 'block-update', noteId, blockId, fields: { text: '外部提议的正文。' } })).isError).toBeFalsy();
    expect((await call('submit_review')).isError).toBeFalsy();
    const saved = async () => (await (await request.get('/api/research-library?library=' + id)).json())
      .file.notebook.notes.find((note: { id: string }) => note.id === noteId).blocks
      .find((block: { id: string }) => block.id === blockId).text;
    expect(await saved()).not.toBe('外部提议的正文。');
    await page.addInitScript(() => {
      localStorage.setItem('mewiki:locale', 'zh-CN');
      localStorage.setItem('mewiki:research-notebook-mode', 'edit');
    });
    await page.goto('/?library=' + id);
    const ai = await openAiWorkspace(page);
    await expandAiProposalCards(ai, false);
    await ai.getByRole('button', { name: '对话历史', exact: true }).click();
    await ai.getByRole('dialog', { name: '对话历史', exact: true }).getByRole('button', { name: /外部智能体修改建议/ }).click();
    await ai.getByRole('button', { name: '应用建议', exact: true }).click();
    await expect.poll(saved).toBe('外部提议的正文。');
  } finally {
    await client.close();
  }
});
