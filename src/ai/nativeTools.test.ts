import { describe, expect, it } from 'vitest';
import { createNotebookFixture } from '../domain/testUtils/notebook.ts';
import { createAiToolContext, executeAiTool } from './tools.ts';
import { applyAiProposal, undoAiChange } from './proposals.ts';
import { createAiSession, readAiSession, writeAiSession } from './session.ts';
import { addTheoryMapDocument, ensureTheoryMaps, updateTheoryMapDocument } from '../domain/researchTheoryMap.ts';
import { assertNativeEditAccess } from './nativeTools.ts';
import { defaultCalloutAppearance } from '../domain/researchCallout.ts';
import { defaultTheoryCardAppearance } from '../domain/theoryMapCardAppearance.ts';
import type { ResearchCalloutBlock } from '../domain/researchCallout.ts';

function calloutFixture() {
  const state = createNotebookFixture();
  const note = state.notes.find(note => note.id === 'fixture-definition')!;
  const formula = { id: 'equation', type: 'formula', tex: 'x^2+q', caption: '方程测试词' } as const;
  const callout: ResearchCalloutBlock = { id: 'theorem', type: 'callout', title: '定理', text: '这里保留原有正文。', appearance: defaultCalloutAppearance, blocks: [formula] };
  note.blocks = [callout];
  return { state, note, formula, callout };
}

describe('native Agent tool contract and review lifecycle', () => {
  it('checks each source and supports reviewing, reading, undoing and clearing formula derivation references', () => {
    const state = createNotebookFixture();
    const target = { noteId: 'fixture-application', blockId: 'fixture-application:formula' };
    const derivationReferences = [
      { title: '假设与定理', sourceNoteId: 'fixture-conditions', blockIds: ['fixture-conditions:text', 'theorem'] },
      { title: '引理', sourceNoteId: 'fixture-summary', blockIds: ['fixture-summary:text'] },
    ];
    state.notes.find(note => note.id === 'fixture-conditions')!.blocks.push({ type: 'paragraph', id: 'theorem', text: '定理的具体内容' });
    const edit = { action: 'block-update', ...target, fields: { derivationReferences } };
    const limited = createAiToolContext(state, 'a', [target.noteId]);
    executeAiTool(limited, 'read_block', target);
    expect(() => executeAiTool(limited, 'propose_edit', edit)).toThrow(/范围/);
    const ctx = createAiToolContext(state, 'a', [target.noteId, 'fixture-conditions', 'fixture-summary']);
    executeAiTool(ctx, 'read_note', { noteId: target.noteId });
    executeAiTool(ctx, 'read_block', target);
    expect(() => executeAiTool(ctx, 'propose_edit', { ...edit, fields: { derivationReferences: [
      { title: '循环', sourceNoteId: target.noteId, blockIds: [target.blockId] },
    ] } })).toThrow(/循环/);
    for (const { sourceNoteId: noteId, blockIds } of derivationReferences) {
      expect(() => executeAiTool(ctx, 'propose_edit', edit)).toThrow(/读取/);
      executeAiTool(ctx, 'read_note', { noteId });
      for (const blockId of blockIds) {
        expect(() => executeAiTool(ctx, 'propose_edit', edit)).toThrow(/读取/);
        executeAiTool(ctx, 'read_block', { noteId, blockId });
      }
    }
    expect(() => executeAiTool(ctx, 'propose_edit', { ...edit, fields: { derivationReferences: [
      { ...derivationReferences[0], blockIds: ['missing'] },
    ] } })).toThrow(/不存在/);
    expect(executeAiTool(ctx, 'propose_edit', edit)).toMatchObject({ status: '等待用户审阅' });
    const applied = applyAiProposal(state, ctx.proposals[0], 'a');
    expect(undoAiChange(applied.state, applied.change, 'a').notes).toEqual(state.notes);
    const read = createAiToolContext(applied.state, 'a', [target.noteId, 'fixture-conditions']);
    const note = executeAiTool(read, 'read_note', { noteId: target.noteId });
    expect(note).toMatchObject({ markdown: expect.stringContaining('推导依据：假设与定理') });
    expect(JSON.stringify(note)).not.toContain('定理的具体内容');
    expect(executeAiTool(read, 'read_block', target)).toMatchObject({ fields: { derivationReferences } });
    const source = { noteId: 'fixture-conditions', blockId: 'theorem' };
    executeAiTool(read, 'read_block', source);
    expect(() => executeAiTool(read, 'propose_edit', { action: 'block-delete', ...source })).toThrow(/引用/);
    executeAiTool(read, 'read_note', { noteId: source.noteId });
    expect(() => executeAiTool(read, 'propose_note', { operation: 'delete-text', ...source, content: '' })).toThrow(/引用/);
    executeAiTool(read, 'propose_edit', { ...edit, fields: { derivationReferences: [] } });
    const cleared = applyAiProposal(applied.state, read.proposals[0], 'a');
    expect(cleared.state.notes.find(item => item.id === target.noteId)!.blocks[0]).toMatchObject({ derivationReferences: [] });
    expect(undoAiChange(cleared.state, cleared.change, 'a').notes).toEqual(applied.state.notes);
  });

  it('preserves a missing source during unrelated edits but requires authorization to change it', () => {
    const state = createNotebookFixture();
    const target = { noteId: 'fixture-application', blockId: 'fixture-application:formula' };
    const formula = state.notes.find(note => note.id === target.noteId)!.blocks[0];
    if (formula.type !== 'formula') throw new Error('Expected formula fixture');
    const missing = { title: '旧定理', sourceNoteId: 'removed', blockIds: ['deleted'] };
    formula.derivationReferences = [missing];
    const ctx = createAiToolContext(state, 'a', [target.noteId]);
    executeAiTool(ctx, 'read_block', target);
    const edit = { action: 'block-update', ...target };
    expect(() => executeAiTool(ctx, 'propose_edit', { ...edit, fields: { derivationReferences: [{ ...missing, title: '新定理' }] } })).toThrow(/范围|不存在/);
    expect(() => executeAiTool(ctx, 'propose_edit', { ...edit, fields: { derivationReferences: [missing, missing] } })).toThrow(/范围|不存在/);
    executeAiTool(ctx, 'propose_edit', { ...edit, fields: { caption: '新说明' } });
    const applied = applyAiProposal(state, ctx.proposals[0], 'a');
    expect(applied.state.notes.find(note => note.id === target.noteId)!.blocks[0]).toMatchObject({ caption: '新说明', derivationReferences: [missing] });
  });

  it('reads Callout child locations and finds a formula without repeating the match on its parent', () => {
    const { state, note } = calloutFixture();
    const ctx = createAiToolContext(state, 'a', [note.id]);
    expect(executeAiTool(ctx, 'read_note', { noteId: note.id })).toMatchObject({
      markdown: expect.stringContaining('x^2+q'),
      blocks: [{ id: 'theorem', childCount: 1 }, { id: 'equation', path: [{ calloutBlockId: 'theorem', title: '定理' }] }],
    });
    const parent = executeAiTool(ctx, 'read_block', { noteId: note.id, blockId: 'theorem' });
    expect(parent).toMatchObject({ childBlockIds: ['equation'], fields: { text: '这里保留原有正文。' } });
    expect(parent).not.toHaveProperty('fields.blocks');
    expect(executeAiTool(ctx, 'search_notes', { query: '方程测试词' })).toMatchObject({
      items: [{ matchCount: 1, matches: [{ blockId: 'equation', path: [{ calloutBlockId: 'theorem' }] }] }],
    });
  });

  it('requires reading descendants before deleting a Callout and restores a reviewed formula insertion and undo', () => {
    const { state, note, formula } = calloutFixture();
    const ctx = createAiToolContext(state, 'a', [note.id]);
    const remove = { action: 'block-delete', noteId: note.id, blockId: 'theorem' };
    executeAiTool(ctx, 'read_block', { noteId: note.id, blockId: 'theorem' });
    expect(() => executeAiTool(ctx, 'propose_edit', remove)).toThrow(/读取/);
    const input = { action: 'block-insert', noteId: note.id, blockType: 'formula', container: { calloutBlockId: 'theorem' }, beforeBlockId: 'equation', fields: { tex: 'x+1' } };
    expect(() => executeAiTool(ctx, 'propose_edit', input)).toThrow(/读取/);
    executeAiTool(ctx, 'read_block', { noteId: note.id, blockId: 'equation' });
    expect(() => executeAiTool(ctx, 'propose_edit', { action: 'block-update', noteId: note.id, blockId: 'theorem', fields: { blocks: [] } })).toThrow(/字段无效/);
    executeAiTool(ctx, 'propose_edit', input);
    const [proposal] = ctx.proposals;
    const applied = applyAiProposal(state, proposal, 'a');
    expect(applied.state.notes.find(item => item.id === note.id)?.blocks).toMatchObject([
      { id: 'theorem', blocks: [{ type: 'formula', tex: '{x}+1', parts: [
        { type: 'latex', tex: 'x' }, { type: 'operator', operator: 'plus' }, { type: 'operator', operator: 'one' },
      ] }, formula] },
    ]);
    const saved = { ...createAiSession('a'), proposals: [proposal], changes: [applied.change], appliedIds: [proposal.id] };
    const recovered = readAiSession('a', { getItem: () => JSON.stringify(saved) });
    expect(recovered.proposals).toHaveLength(1);
    expect(recovered.changes).toHaveLength(1);
    expect(undoAiChange(applied.state, recovered.changes[0], 'a').notes).toEqual(state.notes);
    expect(executeAiTool(ctx, 'propose_edit', remove)).toMatchObject({ status: '等待用户审阅' });
  });

  it('checks container changes before applying a formula edit and authorizes moves into another Callout', () => {
    const { state, note, formula, callout } = calloutFixture();
    const destination = { ...callout, id: 'destination', blocks: [] };
    note.blocks.push(destination);
    const ctx = createAiToolContext(state, 'a', [note.id]);
    executeAiTool(ctx, 'read_block', { noteId: note.id, blockId: formula.id });
    const move = { action: 'block-move', noteId: note.id, blockId: formula.id, container: { calloutBlockId: destination.id } };
    expect(() => executeAiTool(ctx, 'propose_edit', move)).toThrow(/读取/);
    executeAiTool(ctx, 'read_block', { noteId: note.id, blockId: destination.id });
    expect(() => executeAiTool(ctx, 'propose_edit', { ...move, container: { calloutBlockId: destination.id, exampleBlockId: 'other', tabId: 'tab' } })).toThrow(/字段无效/);

    executeAiTool(ctx, 'propose_edit', { action: 'block-update', noteId: note.id, blockId: formula.id, fields: { tex: 'x+1' } });
    executeAiTool(ctx, 'propose_edit', move);
    const [update, relocate] = ctx.proposals;
    const afterMove = applyAiProposal(state, relocate, 'a').state;
    expect(afterMove.notes.find(item => item.id === note.id)?.blocks).toMatchObject([{ id: callout.id }, { id: destination.id, blocks: [formula] }]);
    expect(() => applyAiProposal(afterMove, update, 'a')).toThrow(/变化/);
  });

  it('treats library scope as ordinary notes while retaining explicit manual-reference protection', () => {
    const original = createNotebookFixture();
    original.notes.push({ ...structuredClone(original.notes[0]), id: 'mewiki-manual-index', title: 'PRIVATE_MANUAL_TITLE', blocks: [] });
    const state = ensureTheoryMaps(original), noteIds = state.notes.filter(note => !note.id.startsWith('mewiki-manual-')).map(note => note.id);
    const ctx = createAiToolContext(state, 'a', noteIds);
    for (const noteId of noteIds) executeAiTool(ctx, 'read_note', { noteId });
    const result = executeAiTool(ctx, 'read_theory_maps', { mapId: 'global' });
    expect(result).toMatchObject({ scopeComplete: true });
    expect(JSON.stringify(result)).not.toContain('mewiki-manual-index');
    expect(JSON.stringify(result)).not.toContain('PRIVATE_MANUAL_TITLE');
    expect(executeAiTool(ctx, 'propose_edit', { action: 'map-update', mapId: 'global', fields: { title: '普通资料的全局地图' } })).toMatchObject({ status: '等待用户审阅' });

    state.theoryMaps!.documents.find(map => map.id === 'global')!.annotations.push({ ref: { noteId: 'mewiki-manual-index' }, role: 'model' });
    const referenced = createAiToolContext(state, 'a', noteIds);
    expect(executeAiTool(referenced, 'read_theory_maps', { mapId: 'global' })).toMatchObject({ scopeComplete: false });
    expect(() => executeAiTool(referenced, 'propose_edit', { action: 'map-update', mapId: 'global', fields: { title: '越过手册引用' } })).toThrow(/范围/);
  });

  it('keeps the block type in schema lookup and publishes executable update parameters', () => {
    const state = createNotebookFixture(), ctx = createAiToolContext(state, 'a', ['fixture-definition']);
    const contract = executeAiTool(ctx, 'get_edit_schema', { action: 'block-update', blockType: 'paragraph' }) as { parameters: { properties: Record<string, unknown> } };
    expect(contract.parameters.properties).not.toHaveProperty('blockType');
    executeAiTool(ctx, 'read_block', { noteId: 'fixture-definition', blockId: 'fixture-definition:text' });
    const input = { action: 'block-update', noteId: 'fixture-definition', blockId: 'fixture-definition:text', fields: { text: '精确契约下的更新' } };
    expect(() => executeAiTool(ctx, 'propose_edit', { ...input, blockType: 'paragraph' })).toThrow(/字段/);
    expect(executeAiTool(ctx, 'propose_edit', input)).toMatchObject({ status: '等待用户审阅' });
  });

  it('locates tabs by path and requires a scoped block read before proposing an edit', () => {
    const state = createNotebookFixture();
    state.notes.find(note => note.id === 'fixture-definition')!.blocks = [{ id: 'tabs', type: 'examples', tabs: [{ id: 'event', title: '通信事件', blocks: [{ id: 'nested', type: 'paragraph', text: '原来的说明' }] }] }];
    const ctx = createAiToolContext(state, 'a', ['fixture-definition']);
    const args = { action: 'block-update', noteId: 'fixture-definition', blockId: 'nested', fields: { text: '更新后的说明' } };
    expect(() => executeAiTool(ctx, 'propose_edit', args)).toThrow(/读取/);
    const note = executeAiTool(ctx, 'read_note', { noteId: 'fixture-definition' });
    expect(note).toMatchObject({ blocks: [{ id: 'tabs', operations: expect.arrayContaining(['tab-update']) }, { id: 'nested', path: [{ exampleBlockId: 'tabs', tabId: 'event', title: '通信事件' }] }] });
    executeAiTool(ctx, 'read_block', { noteId: 'fixture-definition', blockId: 'nested' });
    expect(executeAiTool(ctx, 'propose_edit', args)).toMatchObject({ status: '等待用户审阅' });
    expect(ctx.proposals).toHaveLength(1);
    expect(ctx.state).toEqual(state);
    expect(() => executeAiTool(ctx, 'propose_edit', { ...args, noteId: 'fixture-summary' })).toThrow(/范围/);
  });

  it('paginates block locations and never sends plugin private data', () => {
    const state = createNotebookFixture();
    state.notes.find(note => note.id === 'fixture-definition')!.blocks = Array.from({ length: 170 }, (_, i) => ({ id: `block-${i}`, type: 'paragraph', text: `段落 ${i}` }));
    state.notes.find(note => note.id === 'fixture-definition')!.blocks.push({ id: 'plugin', type: 'external', provider: 'unknown', contentType: 'record', schemaVersion: 1, title: '公开标题', summary: '公开摘要', data: { secret: 'DO_NOT_SEND' }, note: '用户备注' });
    const ctx = createAiToolContext(state, 'a', ['fixture-definition']);
    expect(executeAiTool(ctx, 'read_note', { noteId: 'fixture-definition', blockOffset: 150 })).toMatchObject({ blocks: expect.arrayContaining([expect.objectContaining({ id: 'block-160' })]) });
    const external = executeAiTool(ctx, 'read_block', { noteId: 'fixture-definition', blockId: 'plugin' });
    expect(JSON.stringify(external)).toContain('公开摘要');
    expect(JSON.stringify(external)).not.toContain('DO_NOT_SEND');
    expect(() => executeAiTool(ctx, 'propose_edit', { action: 'block-update', noteId: 'fixture-definition', blockId: 'plugin', fields: { data: {} } })).toThrow();
  });

  it('supports reviewed symbol updates and restores them after refreshing a session', () => {
    const state = createNotebookFixture(), ctx = createAiToolContext(state, 'a', ['fixture-application']);
    const args = { action: 'symbol-save', entryId: 'example-matrix', fields: { meaning: '由 AI 建议的新含义', unit: '无量纲' } };
    expect(() => executeAiTool(ctx, 'propose_edit', args)).toThrow(/读取/);
    executeAiTool(ctx, 'read_dictionary_entry', { kind: 'symbol', entryId: 'example-matrix' });
    executeAiTool(ctx, 'propose_edit', args);
    const proposal = ctx.proposals[0], applied = applyAiProposal(state, proposal, 'a');
    expect(applied.state.symbols.find(entry => entry.id === 'example-matrix')!.meaning).toBe('由 AI 建议的新含义');
    const session = { ...createAiSession('a'), proposals: [proposal], changes: [applied.change], appliedIds: [proposal.id] };
    let saved = '';
    writeAiSession(session, { setItem: (_key, value) => { saved = value; } });
    const recovered = readAiSession('a', { getItem: () => saved });
    expect(recovered.proposals).toHaveLength(1);
    expect(recovered.changes).toHaveLength(1);
    expect(undoAiChange(applied.state, recovered.changes[0], 'a').symbols).toEqual(state.symbols);
    expect(() => applyAiProposal(state, recovered.proposals[0], 'different')).toThrow(/资料库/);
    const modified = structuredClone(state); modified.symbols.find(entry => entry.id === 'example-matrix')!.unit = '用户后来更改';
    expect(() => applyAiProposal(modified, proposal, 'a')).toThrow(/变化/);
  });

  it('reads, proposes and restores a term-to-symbol binding through normal review', () => {
    const state = createNotebookFixture();
    const entryId = 'bound-term', symbolId = 'example-vector';
    (state.terms ??= []).push({ id: entryId, name: '状态变量', meaning: '系统状态的分量。', aliases: [] });
    const ctx = createAiToolContext(state, 'a', ['fixture-definition']);
    executeAiTool(ctx, 'read_dictionary_entry', { kind: 'term', entryId });
    expect(executeAiTool(ctx, 'get_edit_schema', { action: 'term-save' })).toMatchObject({
      fields: { properties: { symbolId: { type: 'string' } } },
    });
    const args = { action: 'term-save', entryId, fields: { symbolId } };
    expect(() => executeAiTool(ctx, 'propose_edit', args)).toThrow(/读取/);
    executeAiTool(ctx, 'read_dictionary_entry', { kind: 'symbol', entryId: symbolId });
    executeAiTool(ctx, 'propose_edit', args);
    const proposal = ctx.proposals[0], applied = applyAiProposal(state, proposal, 'a');
    const read = createAiToolContext(applied.state, 'a', []);
    expect(executeAiTool(read, 'read_dictionary_entry', { kind: 'term', entryId })).toMatchObject({
      entry: {
        symbolId, referenceMarkdown: '[状态变量](mewiki-term:bound-term)',
        referenceWithSymbolMarkdown: '[状态变量](mewiki-term:bound-term?symbol=example-vector)',
        linkedSymbol: { id: symbolId, resolved: { tex: expect.stringContaining('(t)') } },
      },
    });
    expect(executeAiTool(read, 'read_dictionary_entry', { kind: 'symbol', entryId: symbolId })).toMatchObject({
      entry: { linkedTerm: { id: entryId, name: '状态变量', meaning: '系统状态的分量。' } },
    });
    const session = { ...createAiSession('a'), proposals: [proposal], changes: [applied.change], appliedIds: [proposal.id] };
    const recovered = readAiSession('a', { getItem: () => JSON.stringify(session) });
    expect(recovered.changes).toHaveLength(1);
    expect(undoAiChange(applied.state, recovered.changes[0], 'a').terms).toEqual(state.terms);

    executeAiTool(read, 'propose_edit', { ...args, fields: { symbolId: '' } });
    expect(applyAiProposal(applied.state, read.proposals[0], 'a').state.terms?.find(term => term.id === entryId)?.symbolId).toBeUndefined();
  });

  it('chains approved native edits to different blocks but rejects later user changes', () => {
    const state = createNotebookFixture();
    state.notes.find(note => note.id === 'fixture-definition')!.blocks.push({ id: 'second', type: 'paragraph', text: '第二段' });
    const ctx = createAiToolContext(state, 'a', ['fixture-definition']);
    executeAiTool(ctx, 'read_note', { noteId: 'fixture-definition' });
    for (const [blockId, text] of [['fixture-definition:text', '修改第一段'], ['second', '修改第二段']]) {
      executeAiTool(ctx, 'read_block', { noteId: 'fixture-definition', blockId });
      executeAiTool(ctx, 'propose_edit', { action: 'block-update', noteId: 'fixture-definition', blockId, fields: { text } });
    }
    const first = applyAiProposal(state, ctx.proposals[0], 'a');
    const second = applyAiProposal(first.state, ctx.proposals[1], 'a', [first.change]);
    expect(second.state.notes.find(note => note.id === 'fixture-definition')!.blocks).toMatchObject([{ text: '修改第一段' }, { text: '修改第二段' }]);
    const user = structuredClone(first.state); user.notes.find(note => note.id === 'fixture-definition')!.title = '用户后来更改';
    expect(() => applyAiProposal(user, ctx.proposals[1], 'a', [first.change])).not.toThrow();
    const target = user.notes.find(note => note.id === 'fixture-definition')!.blocks[1];
    if ('text' in target) target.text = '用户修改同一字段';
    expect(() => applyAiProposal(user, ctx.proposals[1], 'a', [first.change])).toThrow(/变化/);
  });

  it('requires complete paginated note reads for whole-note operations', () => {
    const state = createNotebookFixture();
    state.notes.find(note => note.id === 'fixture-definition')!.blocks[0] = { id: 'long', type: 'paragraph', text: '文'.repeat(15000) };
    const ctx = createAiToolContext(state, 'a', ['fixture-definition']);
    executeAiTool(ctx, 'read_block', { noteId: 'fixture-definition', blockId: 'long' });
    const edit = { action: 'note-update', noteId: 'fixture-definition', fields: { title: '更新标题' } };
    expect(() => executeAiTool(ctx, 'propose_edit', edit)).toThrow(/完整.*读取|完整.*分页|完整.*笔记/);
    const first = executeAiTool(ctx, 'read_note', { noteId: 'fixture-definition' }) as { nextOffset: number };
    expect(() => executeAiTool(ctx, 'propose_edit', edit)).toThrow(/完整/);
    executeAiTool(ctx, 'read_note', { noteId: 'fixture-definition', offset: first.nextOffset });
    expect(executeAiTool(ctx, 'propose_edit', edit)).toMatchObject({ status: '等待用户审阅' });
  });

  it('paginates large note attributes without losing complete-read requirements', () => {
    const state = createNotebookFixture();
    state.notes.find(note => note.id === 'fixture-definition')!.frontmatter = { details: '属'.repeat(24000) };
    const ctx = createAiToolContext(state, 'a', ['fixture-definition']);
    const edit = { action: 'note-update', noteId: 'fixture-definition', fields: { title: '新标题' } };
    const first = executeAiTool(ctx, 'read_note', { noteId: 'fixture-definition' }) as { nextMetadataOffset: number; metadataJson: string };
    expect(first.nextMetadataOffset).toBeGreaterThan(0);
    expect(first.metadataJson.length).toBeLessThan(12000);
    expect(() => executeAiTool(ctx, 'propose_edit', edit)).toThrow(/完整/);
    let next: number | null = first.nextMetadataOffset;
    while (next !== null) next = (executeAiTool(ctx, 'read_note', { noteId: 'fixture-definition', metadataOffset: next }) as { nextMetadataOffset: number | null }).nextMetadataOffset;
    expect(executeAiTool(ctx, 'propose_edit', edit)).toMatchObject({ status: '等待用户审阅' });
    expect(ctx.readCharacters).toBeLessThanOrEqual(100000);
  });

  it('does not expose unknown nested block or dictionary fields', () => {
    const state = createNotebookFixture();
    state.notes.find(note => note.id === 'fixture-definition')!.blocks.push({ id: 'media', type: 'media', kind: 'image', source: Object.assign({ type: 'url' as const, url: 'https://example.test/image.png' }, { private: 'PRIVATE_NESTED_FIELD' }) });
    Object.assign(state.symbols.find(entry => entry.id === 'example-matrix')!.slots[0], { private: 'PRIVATE_DICTIONARY_FIELD' });
    const ctx = createAiToolContext(state, 'a', ['fixture-definition']);
    expect(JSON.stringify(executeAiTool(ctx, 'read_block', { noteId: 'fixture-definition', blockId: 'media' }))).not.toContain('PRIVATE_NESTED_FIELD');
    expect(JSON.stringify(executeAiTool(ctx, 'read_dictionary_entry', { kind: 'symbol', entryId: 'example-matrix' }))).not.toContain('PRIVATE_DICTIONARY_FIELD');
  });

  it('does not accept plugin payloads as evidence of known attachments', () => {
    const state = createNotebookFixture(), assetId = 'a'.repeat(64);
    state.notes.find(note => note.id === 'fixture-definition')!.blocks.push({ id: 'plugin', type: 'external', provider: 'unknown', contentType: 'record', schemaVersion: 1, title: '公开', summary: '', data: { resource: { type: 'asset', assetId } } });
    const ctx = createAiToolContext(state, 'a', ['fixture-definition']);
    executeAiTool(ctx, 'read_note', { noteId: 'fixture-definition' });
    expect(() => executeAiTool(ctx, 'propose_edit', { action: 'block-insert', noteId: 'fixture-definition', blockType: 'media', fields: { kind: 'image', source: { type: 'asset', assetId } } })).toThrow(/附件/);
  });

  it('hides unauthorized map selection and disallows editing a global map through a partial scope', () => {
    const state = ensureTheoryMaps(createNotebookFixture());
    state.theoryMaps!.documents.find(doc => doc.id === 'global')!.view.selectedNodeId = JSON.stringify(['fixture-summary', null]);
    const ctx = createAiToolContext(state, 'a', ['fixture-definition']);
    executeAiTool(ctx, 'read_note', { noteId: 'fixture-definition' });
    const result = executeAiTool(ctx, 'read_theory_maps', { mapId: 'global' });
    expect(JSON.stringify(result)).not.toContain('fixture-summary');
    expect(() => executeAiTool(ctx, 'propose_edit', { action: 'map-update', mapId: 'global', fields: { title: '局部修改全局' } })).toThrow(/范围/);
  });

  it('requires dictionary reads before introducing formula symbol references', () => {
    const ctx = createAiToolContext(createNotebookFixture(), 'a', ['fixture-definition']);
    executeAiTool(ctx, 'read_note', { noteId: 'fixture-definition' });
    const edit = { action: 'block-insert', noteId: 'fixture-definition', blockType: 'formula', fields: { tex: 'K', parts: [{ type: 'symbol', entryId: 'example-matrix', bindings: {} }] } };
    expect(() => executeAiTool(ctx, 'propose_edit', edit)).toThrow(/词条|符号.*读取|读取.*符号/);
    executeAiTool(ctx, 'read_dictionary_entry', { kind: 'symbol', entryId: 'example-matrix' });
    expect(executeAiTool(ctx, 'propose_edit', edit)).toMatchObject({ status: '等待用户审阅' });
  });

  it('returns action-specific schemas instead of advertising content fields for deletion', () => {
    const ctx = createAiToolContext(createNotebookFixture(), 'a', []);
    const schema = executeAiTool(ctx, 'get_edit_schema', { action: 'symbol-delete' }) as { fields: { properties: object }; parameters: { properties: object } };
    expect(schema.fields.properties).toEqual({});
    expect(Object.keys(schema.parameters.properties)).toEqual(expect.arrayContaining(['action', 'entryId']));
    expect(schema.parameters.properties).not.toHaveProperty('noteId');
    expect(() => executeAiTool(ctx, 'get_edit_schema', { action: 'block-update' })).toThrow(/类型/);
  });

  it('returns all declared symbol snapshot fields while keeping private extensions out', () => {
    const state = createNotebookFixture();
    const original = state.symbols.find(entry => entry.id === 'example-matrix')!.slots[0];
    const ctx = createAiToolContext(state, 'a', []);
    const result = executeAiTool(ctx, 'read_dictionary_entry', { kind: 'symbol', entryId: 'example-matrix' }) as { entry: { slots: object[] } };
    expect(result.entry.slots[0]).toMatchObject({ label: original.label, domain: original.domain });
  });

  it('does not browse or read unrelated theory map titles through a partial note scope', () => {
    const state = ensureTheoryMaps(createNotebookFixture());
    const global = state.theoryMaps!.documents.find(doc => doc.id === 'global')!;
    state.theoryMaps!.documents.push({ ...structuredClone(global), id: 'private-map', kind: 'topic', title: 'PRIVATE_MAP_TITLE', noteIds: ['fixture-summary'] });
    const ctx = createAiToolContext(state, 'a', ['fixture-definition']);
    expect(JSON.stringify(executeAiTool(ctx, 'read_theory_maps', {}))).not.toContain('PRIVATE_MAP_TITLE');
    expect(() => executeAiTool(ctx, 'read_theory_maps', { mapId: 'private-map' })).toThrow(/范围/);
  });

  it('describes mandatory map membership and complete relation fields in precise schemas', () => {
    const ctx = createAiToolContext(createNotebookFixture(), 'a', []);
    const map = executeAiTool(ctx, 'get_edit_schema', { action: 'map-create' }) as { fields: { required: string[] } };
    expect(map.fields.required).toContain('noteIds');
    const relation = executeAiTool(ctx, 'get_edit_schema', { action: 'relation-save' }) as { fields: { required: string[] } };
    expect(relation.fields.required).toEqual(expect.arrayContaining(['source', 'target', 'kind', 'description']));
  });

  it('reads and edits map cards only after reading the source note and selected block', () => {
    let state = addTheoryMapDocument(ensureTheoryMaps(createNotebookFixture()), '卡片地图', ['fixture-summary']);
    const map = state.theoryMaps!.documents.find(item => item.id === state.theoryMaps!.activeMapId)!;
    state = updateTheoryMapDocument(state, {
      ...map,
      cards: [{ id: 'summary-line', type: 'line', noteId: 'fixture-summary', blockId: 'fixture-summary:text' }],
    });
    const ctx = createAiToolContext(state, 'a', ['fixture-summary']);
    const hidden = executeAiTool(ctx, 'read_theory_maps', { mapId: map.id }) as { cards: unknown[] };
    expect(hidden.cards).toEqual([]);
    executeAiTool(ctx, 'read_note', { noteId: 'fixture-summary' });
    const noteOnly = executeAiTool(ctx, 'read_theory_maps', { mapId: map.id }) as { cards: unknown[] };
    expect(noteOnly.cards).toEqual([]);
    executeAiTool(ctx, 'read_block', { noteId: 'fixture-summary', blockId: 'fixture-summary:text' });
    const read = executeAiTool(ctx, 'read_theory_maps', { mapId: map.id }) as { cards: unknown[] };
    expect(read.cards).toEqual([{ id: 'summary-line', type: 'line', noteId: 'fixture-summary', blockId: 'fixture-summary:text' }]);
    expect(executeAiTool(ctx, 'propose_edit', {
      action: 'map-update',
      mapId: map.id,
      fields: { cards: [] },
    })).toMatchObject({ status: '等待用户审阅' });
  });

  it('requires all selected blocks and dictionary entries before editing a map with those cards', () => {
    let state = addTheoryMapDocument(createNotebookFixture(), '画布', ['fixture-summary']);
    state.notes.find(note => note.id === 'fixture-summary')!.blocks.push({ id: 'second', type: 'paragraph', text: '第二行' });
    state.terms = [{ id: 'canvas-term', name: '测试术语', meaning: '定义', aliases: [] }];
    const map = state.theoryMaps!.documents.find(item => item.id === state.theoryMaps!.activeMapId)!;
    const cards = [
      { id: 'lines', type: 'line', noteId: 'fixture-summary', blockId: 'fixture-summary:text', blockIds: ['fixture-summary:text', 'second'] },
      { id: 'symbol', type: 'symbol', symbolId: 'example-matrix' },
      { id: 'term', type: 'term', termId: 'canvas-term' },
    ] as const;
    state = updateTheoryMapDocument(state, {
      ...map, cards: [{ ...cards[0], blockIds: [...cards[0].blockIds] }, cards[1], cards[2]],
    });
    const ctx = createAiToolContext(state, 'a', ['fixture-summary']);
    const readMap = () => executeAiTool(ctx, 'read_theory_maps', { mapId: map.id });
    const edit = { action: 'map-update', mapId: map.id, fields: { cards: [] } };
    executeAiTool(ctx, 'read_note', { noteId: 'fixture-summary' });
    executeAiTool(ctx, 'read_block', { noteId: 'fixture-summary', blockId: 'fixture-summary:text' });
    executeAiTool(ctx, 'read_dictionary_entry', { kind: 'symbol', entryId: 'example-matrix' });
    expect(readMap()).toMatchObject({ cards: [cards[1]], scopeComplete: false });
    expect(() => executeAiTool(ctx, 'propose_edit', edit)).toThrow(/读取/);
    executeAiTool(ctx, 'read_block', { noteId: 'fixture-summary', blockId: 'second' });
    executeAiTool(ctx, 'read_dictionary_entry', { kind: 'term', entryId: 'canvas-term' });
    expect(readMap()).toMatchObject({ cards, scopeComplete: true });
    expect(executeAiTool(ctx, 'propose_edit', edit)).toMatchObject({ status: '等待用户审阅' });
  });

  it('projects card appearance and size through a reviewed map edit and undo', () => {
    let state = addTheoryMapDocument(createNotebookFixture(), '样式地图');
    const map = state.theoryMaps!.documents.find(item => item.id === state.theoryMaps!.activeMapId)!;
    const original = { id: 'symbol', type: 'symbol' as const, symbolId: 'example-matrix' };
    state = updateTheoryMapDocument(state, { ...map, cards: [original] });
    const ctx = createAiToolContext(state, 'a', state.notes.map(note => note.id));
    const appearance = { ...defaultTheoryCardAppearance(false), opacity: 50 };
    const card = { ...original, appearance, size: { width: 360, height: 180 } };
    executeAiTool(ctx, 'read_dictionary_entry', { kind: 'symbol', entryId: 'example-matrix' });
    executeAiTool(ctx, 'read_theory_maps', { mapId: map.id });
    executeAiTool(ctx, 'propose_edit', { action: 'map-update', mapId: map.id, fields: { cards: [card] } });
    const applied = applyAiProposal(state, ctx.proposals[0], 'a');
    const verify = createAiToolContext(applied.state, 'a', state.notes.map(note => note.id));
    executeAiTool(verify, 'read_dictionary_entry', { kind: 'symbol', entryId: 'example-matrix' });
    expect(executeAiTool(verify, 'read_theory_maps', { mapId: map.id })).toMatchObject({ cards: [card] });
    const reverted = undoAiChange(applied.state, applied.change, 'a');
    expect(reverted.theoryMaps!.documents.find(item => item.id === map.id)?.cards).toEqual([original]);
  });

  it('reads a board connection only when both endpoint cards are readable', () => {
    let state = addTheoryMapDocument(createNotebookFixture(), '连线地图', ['fixture-summary']);
    const map = state.theoryMaps!.documents.find(item => item.id === state.theoryMaps!.activeMapId)!;
    const edge = { id: 'wire', source: 'first', sourcePort: 'right' as const, target: 'second', targetPort: 'left' as const, label: '对应', labelWidth: 100 };
    state = updateTheoryMapDocument(state, {
      ...map, cardEdges: [edge],
      cards: [{ id: 'first', type: 'note', noteId: 'fixture-summary' }, { id: 'second', type: 'symbol', symbolId: 'example-matrix' }],
    });
    const ctx = createAiToolContext(state, 'a', ['fixture-summary']);
    executeAiTool(ctx, 'read_note', { noteId: 'fixture-summary' });
    expect(executeAiTool(ctx, 'read_theory_maps', { mapId: map.id })).toMatchObject({ cardEdges: [], scopeComplete: false });
    executeAiTool(ctx, 'read_dictionary_entry', { kind: 'symbol', entryId: 'example-matrix' });
    expect(executeAiTool(ctx, 'read_theory_maps', { mapId: map.id })).toMatchObject({ cardEdges: [edge], scopeComplete: true });
    const invalid = { action: 'map-update', mapId: map.id, fields: { cardEdges: [{ ...edge, target: 'missing' }] } };
    expect(() => executeAiTool(ctx, 'propose_edit', invalid)).toThrow(/端点/);
    const renamed = { ...edge, label: '等价' };
    expect(executeAiTool(ctx, 'propose_edit', { ...invalid, fields: { cardEdges: [renamed] } })).toMatchObject({ status: '等待用户审阅' });
    const applied = applyAiProposal(state, ctx.proposals[0], 'a');
    expect(applied.state.theoryMaps!.documents.find(item => item.id === map.id)?.cardEdges).toEqual([renamed]);
    expect(undoAiChange(applied.state, applied.change, 'a').theoryMaps!.documents.find(item => item.id === map.id)?.cardEdges).toEqual([edge]);
  });

  it('cannot use one colon-delimited block address to authorize a different note and block', () => {
    const state = createNotebookFixture(), template = state.notes.find(note => note.id === 'fixture-definition')!;
    state.notes.push({ ...template, id: 'a:b', blocks: [{ id: 'c', type: 'paragraph', text: '甲' }] }, { ...template, id: 'a', blocks: [{ id: 'b:c', type: 'paragraph', text: '乙' }] });
    const ctx = createAiToolContext(state, 'a', ['a:b', 'a']);
    executeAiTool(ctx, 'read_note', { noteId: 'a' });
    executeAiTool(ctx, 'read_block', { noteId: 'a:b', blockId: 'c' });
    expect(() => assertNativeEditAccess(ctx, { action: 'block-update', noteId: 'a', blockId: 'b:c', fields: { text: '越界改写' } })).toThrow(/读取/);
  });

  it('requires complete child reads before removing a populated tab and keeps permission checks pure', () => {
    const state = createNotebookFixture();
    state.notes.find(note => note.id === 'fixture-definition')!.blocks = [{ id: 'tabs', type: 'examples', tabs: [{ id: 'a', title: '甲', blocks: [{ id: 'child', type: 'paragraph', text: '用户内容' }] }, { id: 'b', title: '乙', blocks: [] }] }];
    const ctx = createAiToolContext(state, 'a', ['fixture-definition']);
    executeAiTool(ctx, 'read_block', { noteId: 'fixture-definition', blockId: 'tabs' });
    const edit = { action: 'tab-delete', noteId: 'fixture-definition', blockId: 'tabs', tabId: 'a' };
    expect(() => assertNativeEditAccess(ctx, edit)).toThrow(/读取/);
    executeAiTool(ctx, 'read_block', { noteId: 'fixture-definition', blockId: 'child' });
    const before = structuredClone(ctx);
    assertNativeEditAccess(ctx, edit);
    expect(ctx).toEqual(before);
    expect(executeAiTool(ctx, 'propose_edit', edit)).toMatchObject({ status: '等待用户审阅' });
  });

  it('does not grant a full block or dictionary read when the budget rejects the response', () => {
    const ctx = createAiToolContext(createNotebookFixture(), 'a', ['fixture-definition']); ctx.readCharacters = 99999;
    expect(() => executeAiTool(ctx, 'read_block', { noteId: 'fixture-definition', blockId: 'fixture-definition:text' })).toThrow(/上限/);
    expect(() => executeAiTool(ctx, 'read_dictionary_entry', { kind: 'symbol', entryId: 'example-matrix' })).toThrow(/上限/);
    expect([...ctx.readBlockIds, ...ctx.readDictionaryIds, ...ctx.sourceIds]).toEqual([]);
    expect(ctx.readCharacters).toBe(99999);
  });
});
