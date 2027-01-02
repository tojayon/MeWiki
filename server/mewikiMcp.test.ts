import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { expect, it } from 'vitest';
import { ResearchLibraryStore } from './researchLibraryStore.ts';
import { createNotebookFixture } from '../src/domain/testUtils/notebook.ts';
import { defaultCalloutAppearance } from '../src/domain/researchCallout.ts';
import { applyAiProposal } from '../src/ai/proposals.ts';
import { planExternalApprovals } from '../src/ai/externalReviewBatch.ts';

it('submits proposals over MCP without changing the notebook or replacing active chat', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mewiki-mcp-test-'));
  const settingsFile = path.join(root, 'settings.json');
  const store = new ResearchLibraryStore({ settingsFile });
  const notebook = createNotebookFixture();
  notebook.folders = [{ id: 'folder-1', library: 'research', name: '实验计划', parentId: null, order: 0 }];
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
    expect(client.getInstructions()).toContain('fields.parts');
    expect(client.getInstructions()).toContain('fields.derivationReferences');
    expect(client.getInstructions()).toContain('entry.referenceWithSymbolMarkdown');
    expect(client.getInstructions()).toContain('tab-update');
    const tools = (await client.listTools()).tools;
    expect(tools.map(tool => tool.name)).toContain('submit_review');
    for (const name of ['propose_edit', 'get_edit_schema']) {
      const tool = tools.find(item => item.name === name)!;
      expect(tool.inputSchema.properties?.action).toMatchObject({ enum: expect.arrayContaining([
        'folder-create', 'folder-rename', 'folder-move', 'folder-delete',
        'note-create', 'note-update', 'note-delete', 'block-update', 'block-insert', 'block-delete', 'block-move',
        'tab-update', 'tab-insert', 'tab-delete', 'tab-move', 'symbol-save', 'symbol-delete', 'term-save', 'term-delete',
      ]) });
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
    expect(capabilities.mcpVersion).toBe('1.18.0');
    expect(client.getInstructions()).toContain('foldersOnly:true');
    expect((await read('list_notes', { library: 'research', foldersOnly: true })).items)
      .toMatchObject([{ id: 'folder-1', name: '实验计划', path: '实验计划' }]);
    for (const action of ['note-create', 'note-update']) {
      expect((await read('get_edit_schema', { action })).fields.properties.folderId.type).toBe('string');
    }
    expect(capabilities.instructions).toContain('pageBreak');
    expect(capabilities.review.tools).toEqual(['resume_review_draft', 'validate_review_draft', 'get_review_draft', 'discard_review_items', 'submit_review']);
    expect(tools.find(tool => tool.name === 'get_review_draft')?.annotations?.readOnlyHint).toBe(true);
    expect(await read('get_review_draft')).toMatchObject({ staged: 0, items: [] });
    expect(client.getInstructions()).toContain('make_literature_reference');
    expect(capabilities.literatureReferences).toContain('fields.text');
    expect(tools.find(tool => tool.name === 'make_literature_reference')?.annotations?.readOnlyHint).toBe(true);
    expect(capabilities.simulation).toMatchObject({
      server: 'webbench-mcp', service: expect.stringMatching(/^(available|offline)$/), canInsertSnapshot: false,
      tools: expect.arrayContaining(['read_experiment', 'read_results', 'make_experiment_link']),
    });
    expect(capabilities.library).toEqual({ id: libraryId, name: 'MCP fixture' });
    const formulaHelp = capabilities.contentTypes.find((item: { type: string }) => item.type === 'formula').description;
    for (const hint of ['lineBreak', 'alignmentPoint']) {
      expect(client.getInstructions()).toContain(hint);
      expect(formulaHelp).toContain(hint);
      expect(tools.find(tool => tool.name === 'propose_edit')?.description).toContain(hint);
    }
    expect(capabilities.contentTypes).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'flow', actions: expect.arrayContaining(['flow-step-update']) }),
      expect.objectContaining({ type: 'decoration', description: expect.stringContaining('spacer') }),
      expect.objectContaining({ type: 'examples', actions: expect.arrayContaining(['tab-insert', 'tab-update', 'tab-delete', 'tab-move']) }),
      expect.objectContaining({ type: 'markdown', kinds: expect.arrayContaining([expect.objectContaining({ kind: 'table' })]) }),
      expect.objectContaining({ type: 'external', actions: expect.not.arrayContaining(['block-insert']) }),
      expect.objectContaining({ type: 'formula', description: expect.stringContaining('与笔记正文相同的 Markdown') }),
      expect.objectContaining({ type: 'formula', description: expect.stringContaining('derivationReferences') }),
    ]));
    for (const { actions } of capabilities.contentTypes) {
      expect(actions).toEqual(expect.arrayContaining(['block-update', 'block-delete', 'block-move']));
    }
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
    expect((await read('get_edit_schema', { action: 'term-save' })).parameters.properties.fields.properties)
      .toMatchObject({ symbolId: { type: 'string' }, meaning: { type: 'string' } });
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
      for (const hint of ['lineBreak', 'alignmentPoint', 'formulaExample']) {
        expect(fields.parts.description).toContain(hint);
      }
      expect(schema.formulaExample).toMatchObject({ layout: 'aligned', parts: expect.arrayContaining([
        expect.objectContaining({ type: 'latex' }), { type: 'lineBreak' }, { type: 'alignmentPoint' },
        expect.objectContaining({ type: 'operator', operator: 'equals' }),
      ]) });
      for (const hint of ['与笔记正文相同的 Markdown', 'entry.resolved.markdown', 'entry.referenceMarkdown', 'read_note', 'showExplanation']) {
        expect(fields.conditions.description).toContain(hint);
      }
      expect(fields.showExplanation.type).toBe('boolean');
      expect(fields.derivationReferences).toMatchObject({
        type: 'array', description: expect.stringContaining('read_block'),
        items: { anyOf: [
          { required: ['title', 'sourceNoteId', 'blockIds'] },
          { required: ['title', 'refs'], properties: { refs: { type: 'array', minItems: 1 } } },
        ] },
      });
    }
    const conditions = `**适用范围**\n\n- 用 ${symbol.markdown} 计算 $x^2$。\n- 按 ${term.referenceWithSymbolMarkdown} 判断，详见 ${source.referenceMarkdown}。`;
    const derivationReferences = [{ title: '适用条件', sourceNoteId: 'fixture-conditions', blockIds: ['fixture-conditions:text'] }];
    const withReferences = { ...formula, fields: { ...formula.fields, conditions, showExplanation: true, derivationReferences } };
    expect((await call('propose_edit', withReferences)).isError).toBe(true);
    await read('read_block', { noteId: 'fixture-conditions', blockId: 'fixture-conditions:text' });
    await read('propose_edit', withReferences);
    const beforeInvalid = await read('get_review_draft');
    const invalid = await call('propose_edit', { ...formula, fields: {
      parts: [{ type: 'latex', tex: String.raw`\begin{aligned}x&=1+1\\&=2\end{aligned}` }],
    } });
    expect(invalid.isError).toBe(true);
    const message = (invalid.content as { text: string }[])[0].text;
    expect(message).toContain('lineBreak');
    expect(message).toContain('alignmentPoint');
    expect(await read('get_review_draft')).toEqual(beforeInvalid);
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
    expect(await read('get_edit_schema', { action: 'note-create' })).toMatchObject({ parameters: { required: ['action', 'fields'] } });
    const draft = await read('propose_edit', { action: 'note-create', fields: { title: '新记录', content: '## 问题', tags: ['推导'] } });
    expect(await read('propose_edit', { action: 'block-insert', noteId: draft.noteId, blockType: 'paragraph', fields: { text: '外部新建正文' } }))
      .toMatchObject({ combined: true, proposalId: draft.proposalId, staged: 5 });
    const surplus = await read('propose_edit', { action: 'block-insert', noteId, blockType: 'paragraph', fields: { text: '误插的段落' } });
    const pending = await read('get_review_draft');
    expect(pending).toMatchObject({ staged: 6, draftId: surplus.draftId, conflicts: [] });
    const kept = await read('discard_review_items', { draftId: pending.draftId, proposalIds: [surplus.proposalId] });
    expect(kept.staged).toBe(5);
    expect((await call('submit_review', { draftId: pending.draftId })).isError).toBe(true);
    const receipt = await read('submit_review', { draftId: kept.draftId });
    expect(receipt).toMatchObject({ count: 5 });
    expect(await read('submit_review', { draftId: kept.draftId })).toEqual(receipt);
    expect(await read('get_review_draft')).toMatchObject({ staged: 0, lastSubmission: receipt });
    expect((await call('submit_review')).isError).toBe(true);
    const history = await store.aiConversations(libraryId, 'list', {}) as { conversationId: string }[];
    expect(history).toHaveLength(1);
    const original = await store.aiConversations(libraryId, 'open', {}) as { revision: string; session: typeof active.session };
    expect(original.session.conversationId).toBe(active.session.conversationId);
    const queued = await store.aiConversations(libraryId, 'activate', { current: original.session, revision: original.revision,
      target: history[0].conversationId }) as { session: import('../src/ai/session.ts').AiSession };
    const saved = (await store.read(libraryId)).file!.notebook;
    expect(saved.notes.find(note => note.id === noteId)!.blocks).not.toContainEqual(expect.objectContaining({ text: '待审文字' }));
    expect(saved.notes.some(note => note.id === draft.noteId)).toBe(false);
    expect(applyAiProposal(saved, queued.session.proposals[4], libraryId).state.notes.at(-1))
      .toMatchObject({ id: draft.noteId, title: '新记录', library: 'research', tags: ['推导'],
        blocks: [{ type: 'heading', text: '问题' }, { type: 'paragraph', text: '外部新建正文' }] });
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

it('resumes a specific pending MCP batch after reconnect, preserving aliases and archiving only on successful replacement', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mewiki-mcp-resume-'));
  const settingsFile = path.join(root, 'settings.json');
  const store = new ResearchLibraryStore({ settingsFile });
  const notebook = createNotebookFixture();
  const { id } = await store.registerLibrary({ name: 'draft', directory: path.join(root, 'notes'), mode: 'create', notebook });
  const clients: Client[] = [];
  const connect = async () => {
    const client = new Client({ name: 'test', version: '1' });
    clients.push(client);
    await client.connect(new StdioClientTransport({ command: process.execPath,
      args: ['--experimental-strip-types', path.resolve('scripts/mewiki-mcp.mjs'), '--library', id, '--settings', settingsFile] }));
    return async (name: string, args: Record<string, unknown> = {}) => {
      const res = await client.callTool({ name, arguments: args });
      const text = (res.content as { text: string }[])[0].text;
      if (res.isError) throw new Error(text);
      return JSON.parse(text);
    };
  };
  try {
    const active = await store.aiConversations(id, 'open', {}) as {session:{conversationId: string}};
    const first = await connect();
    expect(await first('get_edit_schema', { action: 'folder-move' })).toMatchObject({
      parameters: { required: ['action', 'folderId', 'fields'] }, fields: { required: ['parentId'] },
    });
    const { folderId } = await first('propose_edit', { action: 'folder-create', fields: { name: '章节' } });
    const { noteId } = await first('propose_edit', { action: 'note-create', fields: { title: '定理集', folderId } });
    const { blockId } = await first('propose_edit', { action: 'block-insert', noteId, blockType: 'callout', alias: 'thm:A', fields: { title: '定理 A', text: '定义条件。' } });
    const { conversationId } = await first('submit_review');
    const second = await connect();
    await expect(second('read_note', { noteId, draft: true })).rejects.toThrow(/授权/);
    await expect(second('resume_review_draft', { conversationId: active.session.conversationId })).rejects.toThrow();
    await second('resume_review_draft', { conversationId });
    await first('resume_review_draft', { conversationId });
    expect(await second('list_notes', { folderId, draft: true })).toMatchObject({ items: [{ id: noteId, folderPath: '章节' }] });
    await second('propose_edit', { action: 'folder-rename', folderId, fields: { name: '定理章节' } });
    expect(await second('list_notes', { foldersOnly: true, draft: true })).toMatchObject({ items: [{ id: folderId, name: '定理章节' }] });
    expect(await second('make_note_reference', { alias: 'thm:A' })).toMatchObject({ noteId, blockId });
    const equation = await second('propose_edit', { action: 'block-insert', noteId, blockType: 'formula', alias: 'eq:A', fields: {
      tex: 'x=1', derivationReferences: [{ title: '定理 A', refs: ['thm:A'] }] } });
    const title = '定理 A 及其公式', blockIds = [blockId, equation.blockId];
    const ref = await second('make_note_reference', { refs: ['thm:A', 'eq:A'], title });
    expect(ref).toMatchObject({ noteId, blockIds, referenceMarkdown: expect.stringContaining('[' + title + ']') });
    expect(await second('make_note_reference', { noteId, blockIds, title })).toEqual(ref);
    await second('propose_edit', { action: 'block-insert', noteId, blockType: 'paragraph', fields: { text: '参见' + ref.referenceMarkdown } });
    expect(await second('validate_review_draft')).toMatchObject({ valid: true, staged: 3 });
    const receipt = await second('submit_review');
    expect(receipt.conversationId).not.toBe(conversationId);
    await expect(first('submit_review')).rejects.toThrow(/保留/);
    expect(await first('get_review_draft')).toMatchObject({ staged: 2 });
    await expect(second('resume_review_draft', { conversationId })).rejects.toThrow();
    const history = await store.aiConversations(id, 'list', {}) as {conversationId: string; review?: { targets: unknown[] }}[];
    expect(history.find(row => row.conversationId === conversationId)?.review?.targets).toEqual([]);
    expect(history.find(row => row.conversationId === receipt.conversationId)?.review?.targets).toHaveLength(2);
    expect((await store.read(id)).file!.notebook.folders ?? []).toEqual([]);
    expect(await store.aiConversations(id, 'open', {})).toMatchObject(active);
    expect((await store.read(id)).file!.notebook.notes.some(n => n.id === noteId)).toBe(false);
  } finally {
    await Promise.all(clients.map(c => c.close()));
    await rm(root, { recursive: true, force: true });
  }
}, 30000);

it('stages note metadata, subtree deletion, moves and removals over MCP and retains the original until approval', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mewiki-mcp-structure-'));
  const settingsFile = path.join(root, 'settings.json');
  const store = new ResearchLibraryStore({ settingsFile });
  const notebook = createNotebookFixture(), noteId = 'fixture-definition', otherId = 'fixture-summary';
  const target = notebook.notes.find(note => note.id === noteId)!;
  target.blocks.push({ id: 'group', type: 'examples', title: '旧推导', tabs: [
    { id: 'first', title: '假设', blocks: [{ id: 'box', type: 'callout', title: '定理', text: '', appearance: defaultCalloutAppearance,
      blocks: [{ id: 'equation', type: 'formula', tex: 'x=1' }] }] },
    { id: 'second', title: '结论', blocks: [{ id: 'end', type: 'paragraph', text: '旧结论' }] },
  ] });
  const other = notebook.notes.find(note => note.id === otherId)!;
  other.blocks.push({ id: 'options', type: 'examples', title: '比较', tabs: [
    { id: 'one', title: '方案一', blocks: [] }, { id: 'two', title: '方案二', blocks: [] },
    { id: 'three', title: '旧方案', blocks: [{ id: 'details', type: 'paragraph', text: '不再使用' }] },
  ] });
  const { id } = await store.registerLibrary({ name: 'MCP structure fixture', directory: path.join(root, 'notes'), mode: 'create', notebook });
  const before = (await store.read(id)).file!.notebook;
  const client = new Client({ name: 'structure-test', version: '1' });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath,
      args: ['--experimental-strip-types', path.resolve('scripts/mewiki-mcp.mjs'), '--library', id, '--settings', settingsFile] }));
    const call = (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args });
    const read = async (name: string, args: Record<string, unknown> = {}) => {
      const result = await call(name, args);
      expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
      return JSON.parse((result.content as { text: string }[])[0].text);
    };
    expect((await read('get_capabilities')).review.actions).toEqual(expect.arrayContaining([
      'note-update', 'note-delete', 'block-delete', 'block-move', 'tab-delete', 'tab-move',
    ]));
    expect((await read('get_edit_schema', { action: 'note-update' })).parameters.properties.fields.properties)
      .toMatchObject({ title: { type: 'string' }, tags: { type: 'array' } });
    expect((await read('get_edit_schema', { action: 'block-delete' })).parameters.required)
      .toEqual(expect.arrayContaining(['action', 'noteId', 'blockId']));
    const rename = { action: 'note-update', noteId, fields: { title: '关系定义与条件', tags: ['推导'] } };
    const remove = { action: 'block-delete', noteId, blockId: 'group' };
    for (const edit of [rename, remove]) expect((await call('propose_edit', edit)).isError).toBe(true);
    await read('read_note', { noteId });
    await read('propose_edit', rename);
    const group = await read('read_block', { noteId, blockId: remove.blockId, includeDescendants: true });
    expect(group.operations).toEqual(expect.arrayContaining(['block-delete', 'block-move', 'tab-delete', 'tab-move']));
    expect(group.descendants).toMatchObject([
      { id: 'box', childBlockIds: ['equation'] },
      { id: 'equation', fields: { tex: 'x=1' } },
      { id: 'end', fields: { text: '旧结论' } },
    ]);
    expect(await read('propose_edit', remove)).toMatchObject({ staged: 2 });
    await read('read_note', { noteId: otherId });
    for (const block of other.blocks) await read('read_block', { noteId: otherId, blockId: block.id, includeDescendants: true });
    await read('propose_edit', { action: 'block-move', noteId: otherId, blockId: 'options', beforeBlockId: other.blocks[0].id });
    await read('propose_edit', { action: 'tab-move', noteId: otherId, blockId: 'options', tabId: 'two', beforeTabId: 'one' });
    await read('propose_edit', { action: 'tab-delete', noteId: otherId, blockId: 'options', tabId: 'three' });
    await read('read_note', { noteId: 'fixture-results' });
    await read('propose_edit', { action: 'note-delete', noteId: 'fixture-results' });
    const draft = await read('get_review_draft');
    expect(draft, JSON.stringify(draft)).toMatchObject({ staged: 6, conflicts: [] });
    expect(await read('submit_review', { draftId: draft.draftId })).toMatchObject({ count: 6 });
    const queued = await store.aiConversations(id, 'open', {}) as { session: import('../src/ai/session.ts').AiSession; revision: string };
    const saved = (await store.read(id)).file!.notebook;
    expect(saved.notes).toEqual(before.notes);
    const selection = [{ conversationId: queued.session.conversationId!, ids: queued.session.proposals.map(item => item.id) }];
    const applied = planExternalApprovals(saved, id, selection, [queued]);
    expect(applied.notebook.notes.find(note => note.id === noteId)).toMatchObject({ ...rename.fields, id: noteId, blocks: [target.blocks[0]] });
    expect(applied.notebook.notes.find(note => note.id === otherId)?.blocks).toMatchObject([
      { id: 'options', tabs: [{ id: 'two' }, { id: 'one' }] }, other.blocks[0],
    ]);
    expect(applied.notebook.notes.some(note => note.id === 'fixture-results')).toBe(false);
    const undone = planExternalApprovals(applied.notebook, id, selection, applied.updates, { action: 'undo' });
    for (const note of before.notes) {
      expect(undone.notebook.notes.find(item => item.id === note.id)).toMatchObject({
        title: note.title, tags: note.tags, blocks: note.blocks,
      });
    }
  } finally {
    await client.close();
    await rm(root, { recursive: true, force: true });
  }
}, 30000);

it('checks dictionary access by kind and ID and archives symbol and term CRUD with a same-batch link', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mewiki-mcp-dictionary-'));
  const settingsFile = path.join(root, 'settings.json');
  const store = new ResearchLibraryStore({ settingsFile });
  const notebook = createNotebookFixture();
  const shared = 'example-matrix';
  notebook.terms = [
    { id: shared, name: '映射定义', meaning: '原术语定义', aliases: ['映射原称'] },
    { id: 'retired-term', name: '旧名称', meaning: '准备移除的术语', aliases: [] },
  ];
  notebook.notes[0].blocks.push({ id: 'linked-term', type: 'paragraph', text: '[映射定义](mewiki-term:example-matrix)' });
  const { id } = await store.registerLibrary({ name: 'MCP dictionary fixture', directory: path.join(root, 'notes'), mode: 'create', notebook });
  const before = (await store.read(id)).file!.notebook;
  const client = new Client({ name: 'dictionary-test', version: '1' });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath,
      args: ['--experimental-strip-types', path.resolve('scripts/mewiki-mcp.mjs'), '--library', id, '--settings', settingsFile] }));
    const call = (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args });
    const read = async (name: string, args: Record<string, unknown> = {}) => {
      const result = await call(name, args);
      expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
      return JSON.parse((result.content as { text: string }[])[0].text);
    };
    const dictionary = (kind: string, entryId: string) => read('read_dictionary_entry', { kind, entryId });
    const capabilities = await read('get_capabilities');
    expect(capabilities.review.actions).toEqual(expect.arrayContaining(['symbol-save', 'symbol-delete', 'term-save', 'term-delete']));
    for (const kind of ['symbol', 'term']) {
      expect((await read('get_edit_schema', { action: kind + '-delete' })).parameters.required).toContain('entryId');
      expect((await call('propose_edit', { action: kind + '-delete', entryId: kind === 'symbol' ? 'example-alpha' : 'retired-term' })).isError).toBe(true);
    }
    const symbolEdit = { action: 'symbol-save', entryId: shared, fields: { meaning: '新的符号定义' } };
    const termEdit = { action: 'term-save', entryId: shared, fields: { meaning: '新的术语定义', symbolId: shared } };
    expect((await call('propose_edit', termEdit)).isError).toBe(true);
    await dictionary('term', shared);
    expect((await call('propose_edit', symbolEdit)).isError).toBe(true);
    expect((await call('propose_edit', termEdit)).isError).toBe(true);
    await dictionary('symbol', shared);
    for (const action of ['symbol-delete', 'term-delete'])
      expect((await call('propose_edit', { action, entryId: shared })).isError).toBe(true);
    expect(await read('propose_edit', symbolEdit)).toMatchObject({ entryId: shared, staged: 1 });
    expect(await read('propose_edit', termEdit)).toMatchObject({ entryId: shared, staged: 2 });
    await dictionary('symbol', 'example-alpha');
    await dictionary('term', 'retired-term');
    await read('propose_edit', { action: 'symbol-delete', entryId: 'example-alpha' });
    await read('propose_edit', { action: 'term-delete', entryId: 'retired-term' });
    const symbol = await read('propose_edit', { action: 'symbol-save', fields: { name: '步长符号', notation: 'q', meaning: '采样间隔' } });
    expect(symbol.entryId).toEqual(expect.any(String));
    const term = await read('propose_edit', { action: 'term-save', fields: { name: '采样步长', meaning: '两次采样的间隔', symbolId: symbol.entryId } });
    expect(term.entryId).toEqual(expect.any(String));
    const draft = await read('get_review_draft');
    expect(draft).toMatchObject({ staged: 6, conflicts: [] });
    expect(await read('submit_review', { draftId: draft.draftId })).toMatchObject({ count: 6 });
    const history = await store.aiConversations(id, 'list', {}) as { review: { targets: unknown[] } }[];
    expect(history[0].review.targets).toHaveLength(6);
    expect(history[0].review.targets).toEqual(expect.arrayContaining([
      expect.objectContaining({ targetType: 'symbol', noteId: shared }),
      expect.objectContaining({ targetType: 'term', noteId: shared }),
    ]));
    const queued = await store.aiConversations(id, 'open', {}) as { session: import('../src/ai/session.ts').AiSession };
    const saved = (await store.read(id)).file!.notebook;
    expect(saved.terms).toEqual(before.terms);
    expect(saved.symbols).toEqual(before.symbols);
    const reviewed = queued.session.proposals.reduce((current, proposal) => applyAiProposal(current, proposal, id).state, saved);
    expect(reviewed.terms).toEqual(expect.arrayContaining([
      expect.objectContaining({ ...notebook.terms[0], ...termEdit.fields }),
      expect.objectContaining({ id: term.entryId, name: '采样步长', symbolId: symbol.entryId }),
    ]));
    expect(reviewed.symbols.find(entry => entry.id === shared)).toMatchObject({ ...symbolEdit.fields, name: '线性映射矩阵' });
    expect(reviewed.symbols.find(entry => entry.id === symbol.entryId)).toMatchObject({ name: '步长符号' });
    expect(reviewed.terms?.some(entry => entry.id === 'retired-term')).toBe(false);
    expect(reviewed.symbols.some(entry => entry.id === 'example-alpha')).toBe(false);
  } finally {
    await client.close();
    await rm(root, { recursive: true, force: true });
  }
}, 30000);

it('exposes searchable literature CRUD through MCP and keeps every write in review', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mewiki-mcp-literature-test-'));
  const settingsFile = path.join(root, 'settings.json');
  const store = new ResearchLibraryStore({ settingsFile });
  const notebook = createNotebookFixture();
  notebook.literature = [
    { id: 'mcp-literature', itemType: 'article-journal', title: '初始题名', authors: 'A. Writer', doi: '10.1234/mcp', isbn: '9780000000000', abstract: '可检索摘要。', pdf: { type: 'url', url: 'https://example.test/paper.pdf' }, pdfName: '原文' },
    { id: 'mcp-delete', itemType: 'book', title: '待删除书籍', citationKey: 'delete2020', abstract: '较长的摘要。'.repeat(22000) },
  ];
  notebook.notes[0].blocks.push({ id: 'mcp-literature-reference', type: 'paragraph', text: '保留引用[文献](mewiki-cite:ref=mcp-literature)。' });
  const profile = await store.registerLibrary({ name: 'MCP literature fixture', directory: path.join(root, 'notes'), mode: 'create', notebook });
  const active = await store.aiConversations(profile.id, 'open', {}) as { session: { conversationId: string } };
  const client = new Client({ name: 'literature-test', version: '1' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--experimental-strip-types', path.resolve('scripts/mewiki-mcp.mjs'), '--library', profile.id, '--settings', settingsFile],
  });
  try {
    await client.connect(transport);
    const call = (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args });
    const read = async (name: string, args: Record<string, unknown> = {}) => {
      const result = await call(name, args);
      expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
      return JSON.parse((result.content as { text: string }[])[0].text);
    };
    expect((await read('get_capabilities')).modules.map((module: { id: string }) => module.id)).toContain('literature');
    expect(await read('search_literature', { query: '9780000000000' })).toMatchObject({ total: 1, results: [expect.objectContaining({ id: 'mcp-literature', isbn: '9780000000000', abstract: '可检索摘要。' })] });
    const link = await read('make_literature_reference', { items: [{ id: 'mcp-literature', page: 7 }, { id: 'mcp-delete' }] });
    expect(link.referenceMarkdown).toBe('[文献](mewiki-cite:ref=mcp-literature%2C7&ref=mcp-delete)');
    expect((await call('make_literature_reference', { items: [{ id: 'unknown' }] })).isError).toBe(true);
    expect((await call('propose_edit', { action: 'literature-save', entryId: 'mcp-literature', fields: { title: '未读取时修改' } })).isError).toBe(true);
    const schema = await read('get_edit_schema', { action: 'literature-save' });
    expect(schema.parameters.required).toContain('fields');
    expect(schema.parameters.properties.fields.properties).toMatchObject({ citationKey: { type: 'string' }, abstract: { type: 'string' }, itemType: { type: 'string' } });
    expect(schema.parameters.properties.fields.properties.pdf).toBeUndefined();
    expect((await read('read_literature_entry', { entryId: 'mcp-literature' })).entry).toMatchObject({ id: 'mcp-literature', abstract: '可检索摘要。' });
    const update = await read('propose_edit', { action: 'literature-save', entryId: 'mcp-literature', fields: { title: '审批后的题名', publisher: '觅维出版社' } });
    expect(update).toMatchObject({ staged: 1, proposalId: expect.any(String), entryId: 'mcp-literature' });
    const created = await read('propose_edit', { action: 'literature-save', fields: { itemType: 'book', title: '审批新增书籍', citationKey: 'created-book' } });
    expect(created).toMatchObject({ staged: 2, entryId: expect.any(String) });
    const firstPage = await read('read_literature_entry', { entryId: 'mcp-delete' });
    expect(firstPage.nextOffset).toBeGreaterThan(0);
    expect((await call('propose_edit', { action: 'literature-delete', entryId: 'mcp-delete' })).isError).toBe(true);
    let json = firstPage.entryJson, offset = firstPage.nextOffset;
    while (offset !== null) {
      const page = await read('read_literature_entry', { entryId: 'mcp-delete', offset });
      json += page.entryJson;
      offset = page.nextOffset;
    }
    expect(JSON.parse(json)).toEqual(notebook.literature![1]);
    const deleted = await read('propose_edit', { action: 'literature-delete', entryId: 'mcp-delete' });
    expect(deleted.staged).toBe(3);
    expect((await call('propose_edit', { action: 'literature-delete', entryId: 'mcp-literature' })).isError).toBe(true);
    expect(await read('submit_review')).toMatchObject({ count: 3 });

    const history = await store.aiConversations(profile.id, 'list', {}) as { conversationId: string }[];
    const source = await store.aiConversations(profile.id, 'open', {}) as { revision: string; session: typeof active.session };
    const queued = await store.aiConversations(profile.id, 'activate', { current: source.session, revision: source.revision, target: history[0].conversationId }) as { session: import('../src/ai/session.ts').AiSession };
    const saved = (await store.read(profile.id)).file!.notebook;
    expect(saved.literature?.map(entry => entry.id)).toEqual(['mcp-literature', 'mcp-delete']);
    let reviewed = saved;
    for (const proposal of queued.session.proposals) reviewed = applyAiProposal(reviewed, proposal, profile.id).state;
    expect(reviewed.literature).toMatchObject([
      { id: 'mcp-literature', title: '审批后的题名', publisher: '觅维出版社', isbn: '9780000000000', abstract: '可检索摘要。', pdfName: '原文' },
      { id: created.entryId, itemType: 'book', title: '审批新增书籍', citationKey: 'created-book' },
    ]);
  } finally {
    await client.close();
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
