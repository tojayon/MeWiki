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
    const formula = { type: 'formula', ...formulaFields };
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
      await ai.getByRole('dialog', { name: '对话历史', exact: true }).getByRole('button', { name: title, exact: true }).click();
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
