import { describe, expect, it } from 'vitest';
import { createNotebookFixture } from '../domain/testUtils/notebook.ts';
import { defaultCalloutAppearance } from '../domain/researchCallout.ts';
import { researchNoteLinkMarkdown, researchTextNoteLinks, researchTextNoteReferences } from '../domain/researchNoteLinks.ts';
import { draftReferenceTool, registerDraftAlias, resolveDraftReferences } from './draftReferences.ts';
import { createExternalAiReview } from './externalReview.ts';
import { createAiToolContext, executeAiTool } from './tools.ts';

const noteId = 'fixture-definition', second = 'fixture-conditions', insert = { action: 'block-insert', noteId };
const theorem = { type: 'callout' as const, id: 'theorem', title: '定理 [A]', text: '结论。', appearance: { ...defaultCalloutAppearance } };
const link = researchNoteLinkMarkdown({ id: noteId, title: '关系定义' }, { kind: 'callout', blockId: theorem.id, title: theorem.title });

function fixture() {
  const state = createNotebookFixture();
  const note = state.notes.find(item => item.id === noteId)!;
  note.blocks = [theorem, { type: 'paragraph', id: 'proof', text: '证明。' },
    { type: 'examples', id: 'tabs', tabs: [{ id: 'child', title: '子页', blocks: [] }] }];
  const ctx = createAiToolContext(state, 'fixture', [noteId, second]);
  ctx.readFullNoteIds = new Set([noteId, second]);
  for (const block of note.blocks) ctx.readBlockIds.add(JSON.stringify([noteId, block.id]));
  registerDraftAlias(ctx, { action: 'note-create', alias: 'note' }, { noteId });
  registerDraftAlias(ctx, { ...insert, alias: 'thm:A' }, { blockId: theorem.id });
  registerDraftAlias(ctx, { ...insert, alias: '证明' }, { blockId: 'proof' });
  registerDraftAlias(ctx, { ...insert, noteId: second, alias: 'B' }, { blockId: second + ':text' });
  return ctx;
}

describe('native references to drafts', () => {
  it('uses stable editor links and never widens a tab or a paragraph into the whole note', () => {
    const ctx = fixture(), make = (args: Record<string, unknown>) => draftReferenceTool.execute(ctx, args);
    const target = { sourceNoteId: noteId, blockIds: [theorem.id] };
    expect(make({ alias: 'thm:A' })).toEqual({ noteId, blockId: theorem.id, referenceMarkdown: link,
      noteEmbed: target, derivationReference: { ...target, title: theorem.title } });
    expect(make({ noteId, blockId: theorem.id, title: '引理' })).toMatchObject({
      referenceMarkdown: expect.stringContaining('[引理]'), derivationReference: { title: '引理' } });
    expect(make({ alias: 'note' })).toEqual({ noteId, referenceMarkdown: '[关系定义](#research-note/fixture-definition)' });
    expect(researchTextNoteReferences(make({ alias: '证明' }).referenceMarkdown)).toEqual([{ noteId, blockIds: ['proof'] }]);
    expect(make({ alias: 'note', title: '自定义标题' }).referenceMarkdown).toEqual('[自定义标题](#research-note/fixture-definition?label=1)');
    expect(make({ alias: 'thm:A', title: '引理' }).referenceMarkdown).toEqual('[引理](#research-note/fixture-definition?atom=callout&block=theorem&label=1)');
    expect(make({ noteId, blockId: 'tabs', childId: 'child' })).toEqual({
      noteId, blockId: 'tabs', childId: 'child', referenceMarkdown: '[子页](#research-note/fixture-definition?atom=tab&block=tabs&child=child)' });
    for (const args of [{ alias: 'note', childId: 'child' }, { alias: 'note', noteId }, { alias: 'missing' }])
      expect(() => make(args)).toThrow();
    expect(ctx.proposals).toHaveLength(0);
  });

  it('creates one custom-labelled inline citation for multiple saved or draft blocks and verifies every target', () => {
    const ctx = fixture(), make = (args: Record<string, unknown>) => draftReferenceTool.execute(ctx, args);
    const refs = ['thm:A', '证明'], blockIds = [theorem.id, 'proof'], title = '定理 [A] 和证明';
    const selection = { sourceNoteId: noteId, blockIds };
    const ref = make({ refs, title });
    expect(make({ noteId, blockIds, title })).toEqual(ref);
    expect(ref).toMatchObject({ noteId, blockIds, noteEmbed: selection, derivationReference: { ...selection, title } });
    expect(ref.referenceMarkdown).toContain('[定理 \\[A\\] 和证明]');
    expect(researchTextNoteReferences(ref.referenceMarkdown)).toEqual([{ noteId, blockIds }]);
    for (const args of [{ refs, noteId }, { refs, alias: 'thm:A' }, { refs, blockIds }, { refs, childId: 'child' },
      { noteId, blockIds, blockId: theorem.id }, { noteId, blockIds: [] }, { blockIds }, { refs: ['note'] },
      { noteId, blockIds: ['proof', 'proof'] }, { refs: ['thm:A', 'B'] }, { refs: ['thm:A', 'missing'] }])
      expect(() => make(args)).toThrow();
    ctx.readBlockIds.delete(JSON.stringify([noteId, 'proof']));
    expect(() => make({ noteId, blockIds })).toThrow(/read_block/);
    expect(() => make({ refs })).toThrow(/read_block/);
  });

  it('requires the current scope, note and block reads and a live source', () => {
    const ctx = fixture(), make = () => draftReferenceTool.execute(ctx, { alias: 'thm:A' });
    ctx.noteIds.delete(noteId);
    expect(make).toThrow(/授权/);
    ctx.noteIds.add(noteId);
    ctx.readFullNoteIds.delete(noteId);
    expect(make).toThrow(/read_note/);
    ctx.readFullNoteIds.add(noteId);
    ctx.readBlockIds.clear();
    expect(make).toThrow(/read_block/);
    ctx.readBlockIds.add(JSON.stringify([noteId, theorem.id]));
    ctx.state.notes.find(item => item.id === noteId)!.blocks = [];
    expect(make).toThrow(/不存在/);
  });

  it('normalizes grouped references without mutating the input', () => {
    const ctx = fixture(), refs = ['thm:A', '证明'], selected = { sourceNoteId: noteId, blockIds: [theorem.id, 'proof'] };
    const formula = { ...insert, alias: 'eq:1', blockType: 'formula', fields: {
      tex: 'x=1', conditions: '由@{thm:A}。', derivationReferences: [{ title: '定理及证明', refs }],
    } };
    const original = structuredClone(formula);
    expect(resolveDraftReferences(ctx, formula)).toEqual({ ...insert, blockType: 'formula', fields: {
      tex: 'x=1', conditions: '由' + link + '。', derivationReferences: [{ title: '定理及证明', ...selected }],
    } });
    expect(formula).toEqual(original);
    const embed = (fields: unknown) => resolveDraftReferences(ctx, { ...insert, blockType: 'noteEmbed', fields }).fields;
    expect(embed({ refs, sourceTitle: '参考' })).toEqual({ ...selected, sourceTitle: '参考' });
    for (const fields of [{ refs: [] }, { refs: ['note'] }, { refs: ['thm:A', 'B'] },
      { refs: ['thm:A', 'thm:A'] }, { refs, sourceNoteId: noteId }, { refs: ['other'] }])
      expect(() => embed(fields)).toThrow();
  });

  it('only replaces prose, leaving existing links, code, escaped aliases, math and HTML intact', () => {
    const ctx = fixture();
    const examples = ['\x60@{code}\x60', '$@{literal}$', '\\@{escaped}', '[@{example}](https://example.com)',
      '![图](https://example.com/@{x})', '<!-- @{ignored} -->', '~~~text\n@{sample}\n~~~'].join('\n\n');
    const content = '**@{thm:A}**\r\n\r\n' + examples + '\n\n再用一次@{thm:A}。';
    const result = resolveDraftReferences(ctx, { action: 'note-create', fields: { title: '草稿', content } });
    expect(result.fields).toEqual({ title: '草稿', content: content.replaceAll('@{thm:A}', link) });
    const resolve = (args: Record<string, unknown>) => resolveDraftReferences(ctx, args).fields;
    const text = '@{thm:A}';
    expect(resolve({ ...insert, blockType: 'markdown', fields: { kind: 'code', text } })).toEqual({ kind: 'code', text });
    expect(resolve({ action: 'block-update', noteId, blockId: theorem.id, fields: { text } })).toEqual({ text: link });
    expect(resolve({ ...insert, blockType: 'list', fields: { items: [text] } })).toEqual({ items: [link] });
    expect(resolve({ action: 'flow-step-update', fields: { text } })).toEqual({ text: link });
    expect(resolve({ ...insert, blockType: 'paragraph', fields: { text: '@{证明}' } })).toEqual({
      text: draftReferenceTool.execute(ctx, { alias: '证明' }).referenceMarkdown,
    });
    for (const value of ['@{missing}', '@{invalid alias}'])
      expect(() => resolve({ ...insert, blockType: 'paragraph', fields: { text: value } })).toThrow();
  });

  it('keeps aliases local and rejects rebinding, malformed names and unsupported actions', () => {
    const ctx = fixture();
    for (const alias of ['thm:A', 'bad alias', 'x'.repeat(81), ':test', ''])
      expect(() => registerDraftAlias(ctx, { ...insert, alias }, { blockId: 'replacement' })).toThrow(/别名/);
    expect(() => registerDraftAlias(ctx, { action: 'block-update', alias: 'x' }, { blockId: 'x' })).toThrow();
    expect(ctx.draftAliases?.get('thm:A')).toEqual({ noteId, blockId: theorem.id });
    const independent = createAiToolContext(createNotebookFixture(), 'fixture', [noteId]);
    expect(() => draftReferenceTool.execute(independent, { alias: 'thm:A' })).toThrow(/别名/);
  });

  it('preserves escaped link characters once when resolving an alias inside a table', () => {
    const ctx = fixture();
    const source = ctx.state.notes.find(item => item.id === noteId)!;
    source.blocks[0] = { ...theorem, title: '定理 A|B' };
    const text = '|依据|结论|\n|---|---|\n|@{thm:A}|成立|';
    const resolved = resolveDraftReferences(ctx, { ...insert, blockType: 'markdown', fields: { kind: 'table', text } });
    const markdown = (resolved.fields as { text: string }).text;
    expect(markdown).toContain('[定理 A\\|B]');
    expect(researchTextNoteReferences(markdown)).toEqual([{ noteId, atom: { kind: 'callout', blockId: theorem.id } }]);
  });

  it('lets the internal agent cite a pending callout in Markdown and a derivation before approval', () => {
    const ctx = createAiToolContext(createNotebookFixture(), 'fixture', []);
    const call = (name: string, args: Record<string, unknown>) => executeAiTool(ctx, name, args) as Record<string, unknown>;
    const created = call('propose_edit', { action: 'note-create', alias: '新笔记', fields: { title: '推导' } });
    const add = (blockType: string, fields: Record<string, unknown>, alias?: string) =>
      call('propose_edit', { action: 'block-insert', noteId: created.noteId, blockType, fields, ...(alias ? { alias } : {}) });
    const first = add('callout', { title: '二范数定义', text: '定义。' }, 'def:norm');
    const ref = call('make_note_reference', { alias: 'def:norm' });
    expect(researchTextNoteLinks(String(ref.referenceMarkdown))).toEqual([created.noteId]);
    add('paragraph', { text: '参见@{def:norm}。' });
    add('formula', { tex: 'x=1', derivationReferences: [{ title: '依据', refs: ['def:norm'] }] });
    add('noteEmbed', { refs: ['def:norm'] });
    expect(ctx.proposals).toHaveLength(1);
    const selection = { sourceNoteId: created.noteId, blockIds: [first.blockId] };
    expect(ctx.proposals[0]).toMatchObject({ edit: { noteBlocks: [
      { type: 'callout' }, { type: 'paragraph', text: '参见' + ref.referenceMarkdown + '。' },
      { type: 'formula', derivationReferences: [{ title: '依据', ...selection }] }, { type: 'noteEmbed', ...selection },
    ] } });
    expect(ctx.state.notes.some(note => note.id === created.noteId)).toBe(false);
  });

  it('preserves targets across revisions and isolates failed edits and other MCP connections', async () => {
    const state = createNotebookFixture();
    let revision = 'r1';
    const connect = () => createExternalAiReview({ libraryId: 'test', read: async () => ({ revision, notebook: state }),
      archive: async () => { throw new Error('本测试只暂存，不写入。'); } });
    const call = connect();
    for (const id of [noteId, second]) await call('read_note', { noteId: id });
    const proposal = { ...insert, blockType: 'callout', alias: 'def:甲', fields: { title: '定义甲', text: '内容。' } };
    const { blockId } = await call('propose_edit', proposal) as { blockId: string };
    await expect(call('propose_edit', proposal)).rejects.toThrow(/别名/);
    await expect(call('propose_edit', { ...proposal, alias: 'bad', fields: { text: 5 } })).rejects.toThrow();
    await expect(call('make_note_reference', { alias: 'bad' })).rejects.toThrow(/别名/);
    await expect(connect()('make_note_reference', { alias: 'def:甲' })).rejects.toThrow(/别名/);
    revision = 'r2';
    await call('propose_edit', { action: 'block-update', noteId, blockId, fields: { title: '定义乙' } });
    const result = await call('make_note_reference', { alias: 'def:甲' }) as { referenceMarkdown: string };
    expect(result.referenceMarkdown).toContain('[定义乙]');
    await call('propose_edit', { ...insert, noteId: second, blockType: 'paragraph', fields: { text: '参看@{def:甲}。' } });
    await expect(call('validate_review_draft')).resolves.toMatchObject({ valid: true, staged: 2 });
    await expect(call('read_note', { noteId: second, draft: true })).resolves.toMatchObject({ markdown: expect.stringContaining('定义乙') });
    expect(state.notes.find(n => n.id === noteId)!.blocks).toHaveLength(1);
  });
});
