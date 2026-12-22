import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { expect, it } from 'vitest';
import { ResearchLibraryStore } from './researchLibraryStore.ts';
import { createNotebookFixture } from '../src/domain/testUtils/notebook.ts';
import { applyAiProposal } from '../src/ai/proposals.ts';

it('submits proposals over MCP without changing the notebook or replacing active chat', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mewiki-mcp-test-'));
  const settingsFile = path.join(root, 'settings.json');
  const store = new ResearchLibraryStore({ settingsFile });
  const notebook = createNotebookFixture();
  notebook.terms = [...(notebook.terms ?? []), { id: 'mcp-term', name: '校验信号', meaning: '用于验证工具链。', aliases: ['验证信号'], symbolId: 'example-matrix' }];
  const profile = await store.registerLibrary({ name: 'MCP fixture', directory: path.join(root, 'notes'), mode: 'create', notebook });
  const libraryId = profile.id;
  const active = await store.aiConversations(libraryId, 'open', {}) as { session: { conversationId: string } };
  const client = new Client({ name: 'test', version: '1' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--experimental-strip-types', path.resolve('scripts/mewiki-mcp.mjs'), '--library', libraryId, '--settings', settingsFile],
  });
  try {
    await client.connect(transport);
    expect(client.getInstructions()).toContain('公式解释说明');
    expect(client.getInstructions()).toContain('可视化 parts');
    expect(client.getInstructions()).toContain('fields.derivationReferences');
    expect(client.getInstructions()).toContain('entry.referenceWithSymbolMarkdown');
    expect(client.getInstructions()).toContain('tab-update');
    const tools = (await client.listTools()).tools;
    expect(tools.map(tool => tool.name)).toContain('submit_review');
    for (const name of ['propose_edit', 'get_edit_schema']) {
      const tool = tools.find(item => item.name === name)!;
      expect(tool.inputSchema.properties?.action).toMatchObject({ enum: expect.arrayContaining(['tab-update', 'tab-insert']) });
    }
    const noteId = 'fixture-definition', blockId = noteId + ':text';
    const call = (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args });
    const read = async (name: string, args?: Record<string, unknown>) => {
      const result = await call(name, args);
      expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
      return JSON.parse((result.content as { text: string }[])[0].text);
    };
    const capabilities = await read('get_capabilities');
    expect(capabilities.mcpVersion).toBe(client.getServerVersion()?.version);
    expect(capabilities.mcpVersion).toBe('1.4.0');
    expect(capabilities.simulation).toMatchObject({
      server: 'webbench-mcp', service: expect.stringMatching(/^(available|offline)$/), canInsertSnapshot: false,
      tools: expect.arrayContaining(['read_experiment', 'read_results', 'make_experiment_link']),
    });
    expect(capabilities.library).toEqual({ id: libraryId, name: 'MCP fixture' });
    expect(capabilities.contentTypes).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'flow', actions: expect.arrayContaining(['flow-step-update']) }),
      expect.objectContaining({ type: 'examples', actions: expect.arrayContaining(['tab-insert', 'tab-update']) }),
      expect.objectContaining({ type: 'markdown', kinds: expect.arrayContaining([expect.objectContaining({ kind: 'table' })]) }),
      expect.objectContaining({ type: 'external', actions: ['block-update'] }),
      expect.objectContaining({ type: 'formula', description: expect.stringContaining('与笔记正文相同的 Markdown') }),
      expect.objectContaining({ type: 'formula', description: expect.stringContaining('derivationReferences') }),
    ]));
    expect(capabilities.modules.map((module: { id: string }) => module.id)).toEqual(expect.arrayContaining(['symbols', 'terms', 'foundations', 'maps']));
    expect((await read('list_notes', { library: 'foundation' })).items).toEqual([
      expect.objectContaining({ id: 'mewiki-example-foundation', library: 'foundation' }),
    ]);
    expect((await read('search_notes', { query: '线性关系', library: 'foundation' })).items).toEqual([
      expect.objectContaining({ id: 'mewiki-example-foundation', library: 'foundation' }),
    ]);
    const maps = await read('read_theory_maps');
    const global = maps.maps.find((map: { kind: string }) => map.kind === 'global');
    expect((await read('read_theory_maps', { mapId: global.id })).noteIds).toContain('mewiki-example-foundation');
    const termResult = await read('search_dictionary', { kind: 'term', query: '验证信号' });
    expect(termResult.terms[0].id).toBe('mcp-term');
    const term = (await read('read_dictionary_entry', { kind: 'term', entryId: termResult.terms[0].id })).entry;
    expect(term).toMatchObject({
      meaning: '用于验证工具链。', referenceMarkdown: expect.stringContaining('mewiki-term:mcp-term'),
      symbolId: 'example-matrix', referenceWithSymbolMarkdown: '[校验信号](mewiki-term:mcp-term?symbol=example-matrix)',
      linkedSymbol: { id: 'example-matrix', resolved: { tex: '\\boldsymbol{K}' } },
    });
    expect((await call('get_edit_schema', { action: 'term-save' })).isError).toBe(true);
    const symbolId = 'example-matrix';
    const symbolResult = await read('search_dictionary', { kind: 'symbol', query: '线性映射矩阵' });
    expect(symbolResult.symbols[0].id).toBe(symbolId);
    await read('read_note', { noteId });
    const formula = { action: 'block-insert', noteId, blockType: 'formula',
      fields: { tex: '\\boldsymbol{K}', parts: [{ type: 'symbol', entryId: symbolId, bindings: {} }] } };
    expect((await call('propose_edit', formula)).isError).toBe(true);
    const symbolEntry = (await read('read_dictionary_entry', { kind: 'symbol', entryId: symbolId })).entry;
    expect(symbolEntry.linkedTerm).toMatchObject({ id: 'mcp-term', meaning: '用于验证工具链。' });
    const symbol = symbolEntry.resolved;
    expect(symbol.markdown).toContain('mewiki-symbol:example-matrix');
    const source = await read('read_note', { noteId: 'fixture-conditions' });
    expect(source.referenceMarkdown).toBe('[适用条件](#research-note/fixture-conditions)');
    for (const action of ['block-insert', 'block-update']) {
      const schema = await read('get_edit_schema', { action, blockType: 'formula' });
      const fields = schema.parameters.properties.fields.properties;
      expect(fields.parts.description).toContain('"type":"latex"');
      for (const hint of ['与笔记正文相同的 Markdown', 'entry.resolved.markdown', 'entry.referenceMarkdown', 'read_note', 'showExplanation']) {
        expect(fields.conditions.description).toContain(hint);
      }
      expect(fields.showExplanation.type).toBe('boolean');
      expect(fields.derivationReferences).toMatchObject({
        type: 'array', description: expect.stringContaining('read_block'),
        items: { required: ['title', 'sourceNoteId', 'blockIds'] },
      });
    }
    const conditions = `**适用范围**\n\n- 用 ${symbol.markdown} 计算 $x^2$。\n- 按 ${term.referenceWithSymbolMarkdown} 判断，详见 ${source.referenceMarkdown}。`;
    const derivationReferences = [{ title: '适用条件', sourceNoteId: 'fixture-conditions', blockIds: ['fixture-conditions:text'] }];
    const withReferences = { ...formula, fields: { ...formula.fields, conditions, showExplanation: true, derivationReferences } };
    expect((await call('propose_edit', withReferences)).isError).toBe(true);
    await read('read_block', { noteId: 'fixture-conditions', blockId: 'fixture-conditions:text' });
    await read('propose_edit', withReferences);
    const edit = { action: 'block-update', noteId, blockId, fields: { text: '待审文字' } };
    expect((await call('propose_edit', edit)).isError).toBe(true);
    expect((await call('read_block', { noteId, blockId })).isError).toBeFalsy();
    expect((await call('propose_edit', edit)).isError).toBeFalsy();
    await read('propose_edit', { action: 'block-insert', noteId, blockType: 'formula', fields: { tex: '\\boldsymbol{K}+\\mathcal{G}' } });
    const group = await read('propose_edit', { action: 'block-insert', noteId, blockType: 'examples', fields: { title: '比较' } });
    await read('propose_edit', { action: 'tab-update', noteId, blockId: group.blockId, tabId: group.tabs[1].id, title: '第二方案' });
    const added = await read('propose_edit', { action: 'tab-insert', noteId, blockId: group.blockId, title: '第三方案' });
    expect(await read('propose_edit', { action: 'block-insert', noteId, blockType: 'noteEmbed', container: added.container,
      fields: { sourceNoteId: 'fixture-conditions', blockIds: ['fixture-conditions:text'] } }))
      .toMatchObject({ combined: true, proposalId: group.proposalId, staged: 4 });
    expect((await call('submit_review')).isError).toBeFalsy();
    expect((await call('submit_review')).isError).toBe(true);
    const history = await store.aiConversations(libraryId, 'list', {}) as { conversationId: string }[];
    expect(history).toHaveLength(1);
    const original = await store.aiConversations(libraryId, 'open', {}) as { revision: string; session: typeof active.session };
    expect(original.session.conversationId).toBe(active.session.conversationId);
    const queued = await store.aiConversations(libraryId, 'activate', { current: original.session, revision: original.revision,
      target: history[0].conversationId }) as { session: import('../src/ai/session.ts').AiSession };
    const saved = (await store.read(libraryId)).file!.notebook;
    expect(saved.notes.find(note => note.id === noteId)!.blocks).not.toContainEqual(expect.objectContaining({ text: '待审文字' }));
    const proposedFormula = applyAiProposal(saved, queued.session.proposals[0], libraryId).state.notes.find(note => note.id === noteId)!.blocks.at(-1);
    expect(proposedFormula).toMatchObject({ type: 'formula', parts: [{ type: 'symbol', entryId: symbolId }], conditions, showExplanation: true, derivationReferences });
    expect(applyAiProposal(saved, queued.session.proposals[2], libraryId).state.notes.find(note => note.id === noteId)!.blocks.at(-1))
      .toMatchObject({ type: 'formula', parts: [{ type: 'symbol', entryId: symbolId }, { type: 'operator', operator: 'plus' }, { type: 'latex', tex: '\\mathcal{G}' }] });
    expect(applyAiProposal(saved, queued.session.proposals[1], libraryId).state.notes.find(note => note.id === noteId)!.blocks)
      .toContainEqual(expect.objectContaining({ text: '待审文字' }));
    expect(applyAiProposal(saved, queued.session.proposals[3], libraryId).state.notes.find(note => note.id === noteId)!.blocks.at(-1))
      .toMatchObject({ id: group.blockId, type: 'examples', tabs: [{ title: '标签 1' }, { title: '第二方案' },
        { id: added.tabId, title: '第三方案', blocks: [{ type: 'noteEmbed', blockIds: ['fixture-conditions:text'] }] }] });
  } finally {
    await client.close();
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
