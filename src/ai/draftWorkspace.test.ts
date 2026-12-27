import { describe, expect, it } from 'vitest';
import { createNotebookFixture } from '../domain/testUtils/notebook.ts';
import { createExternalAiReview } from './externalReview.ts';
import { planExternalApprovals } from './externalReviewBatch.ts';
import { restoreAiSessionSnapshot, type AiSession } from './session.ts';
import { createAiToolContext, executeAiTool } from './tools.ts';

const library = 'fixture';
function fixture() {
  const notebook = createNotebookFixture();
  const saved: AiSession[] = [];
  const call = createExternalAiReview({ libraryId: library, read: async () => ({ revision: 'base', notebook }),
    archive: async (_, session) => { saved.push(restoreAiSessionSnapshot(library, structuredClone(session))!); } });
  const propose = (args: Record<string, unknown>) => call('propose_edit', args) as Promise<{
    noteId: string; blockId: string; proposalId: string; draftId: string;
  }>;
  return { notebook, saved, call, propose };
}
const theorem = (noteId: string) => ({ action: 'block-insert', noteId, blockType: 'callout', alias: 'thm:A',
  fields: { title: '定理 A', text: '若 x 等于 1，则 x 的平方等于 1。' } });
const formula = (noteId: string) => ({ action: 'block-insert', noteId, blockType: 'formula',
  fields: { tex: 'x^2=1', derivationReferences: [{ title: '定理 A', refs: ['thm:A'] }] } });
const create = (title: string) => ({ action: 'note-create', fields: { title } });

describe('unapproved content as a reference source', () => {
  for (const scenario of ['existing', 'new', 'cross']) it('resolves draft aliases, embeds and formula sources in ' + scenario, async () => {
    const { saved, notebook, call, propose } = fixture();
    const source = scenario === 'existing' ? 'fixture-definition' : (await propose(create('定理集'))).noteId;
    if (scenario === 'existing') await call('read_note', { noteId: source });
    const definition = await propose(theorem(source));
    const address = { noteId: source, blockId: definition.blockId };
    await expect(call('read_block', address)).rejects.toThrow();
    expect(await call('read_block', { ...address, draft: true })).toMatchObject({ fields: { title: '定理 A' } });
    expect(await call('read_note', { noteId: source, draft: true })).toMatchObject({ blocks: expect.arrayContaining([expect.objectContaining({ id: definition.blockId })]) });
    expect(await call('read_note_sections', { noteId: source, draft: true })).toMatchObject({ draft: true });
    expect(await propose({ ...address, action: 'block-update', fields: { title: '平方恒等式' } })).toMatchObject({ combined: true });
    expect(await call('read_block', { ...address, draft: true })).toMatchObject({ fields: { title: '平方恒等式' } });
    const link = await call('make_note_reference', { alias: 'thm:A' }) as { referenceMarkdown: string };
    expect(link.referenceMarkdown).toContain(definition.blockId);
    const noteId = scenario === 'cross' ? (await propose(create('应用'))).noteId : source;
    const target = await propose(formula(noteId));
    await propose({ noteId, action: 'block-insert', blockType: 'paragraph', fields: { text: '由 @{thm:A} 可得。' } });
    await propose({ noteId, action: 'block-insert', blockType: 'noteEmbed', fields: { refs: ['thm:A'] } });
    expect(await call('validate_review_draft')).toMatchObject({ valid: true, conflicts: [] });
    if (scenario !== 'new') {
      expect(await call('get_review_draft')).toMatchObject({ dependencies: expect.arrayContaining([
        expect.objectContaining({ proposalId: target.proposalId, requires: expect.arrayContaining([definition.proposalId]) }),
      ]) });
      await expect(call('discard_review_items', { proposalIds: [definition.proposalId] })).rejects.toThrow(/引用/);
    }
    await call('submit_review');
    const session = saved[0];
    const selection = [{ conversationId: session.conversationId!, ids: session.proposals.map(p => p.id) }];
    const approved = planExternalApprovals(notebook, library, selection, [{ session, revision: 'r' }]);
    const result = approved.notebook.notes.find(note => note.id === noteId)!;
    const ref = { sourceNoteId: source, blockIds: [definition.blockId] };
    expect(result.blocks.slice(-3)).toMatchObject([{ type: 'formula', derivationReferences: [ref] },
      { type: 'paragraph', text: '由 ' + link.referenceMarkdown + ' 可得。' }, { type: 'noteEmbed', ...ref }]);
    expect(JSON.stringify(result)).not.toContain('thm:A');
    await expect(call('make_note_reference', { alias: 'thm:A' })).rejects.toThrow();
    expect(notebook.notes.some(n => n.blocks.some(b => b.id === definition.blockId))).toBe(false);
    const undone = planExternalApprovals(approved.notebook, library, selection, approved.updates, { action: 'undo' });
    expect(undone.notebook.notes.map(n => n.blocks)).toEqual(notebook.notes.map(n => n.blocks));
  });

  it('keeps aliases transactional, reads separate from saved source permissions and refuses unknown links', async () => {
    const { call, propose } = fixture();
    const noteId = 'fixture-definition';
    const blockId = noteId + ':text';
    await call('read_block', { noteId, blockId, draft: true });
    await expect(propose({ noteId, blockId, action: 'block-update', fields: { text: '未经原文读取' } })).rejects.toThrow(/读取/);
    await call('read_note', { noteId });
    const original = await propose(theorem(noteId));
    await expect(propose(theorem(noteId))).rejects.toThrow(/别名/);
    await expect(propose({ ...theorem(noteId), alias: 'other', fields: { text: '@{missing}' } })).rejects.toThrow(/别名/);
    expect(await call('get_review_draft')).toMatchObject({ staged: 1, draftId: original.draftId });
    await call('discard_review_items', { proposalIds: [original.proposalId] });
    await expect(call('make_note_reference', { alias: 'thm:A' })).rejects.toThrow();
    await propose(theorem(noteId));
  });

  it('retains child identities in a pending callout and blocks stale manual links at submission', async () => {
    const { call, propose, saved } = fixture();
    const noteId = 'fixture-definition';
    await call('read_note', { noteId });
    const parent = await propose(theorem(noteId));
    const child = await propose({ noteId, action: 'block-insert', blockType: 'formula', alias: 'eq1', fields: { tex: 'x=1' },
      container: { calloutBlockId: parent.blockId } });
    expect(child).toMatchObject({ combined: true });
    await propose({ noteId, action: 'block-insert', blockType: 'paragraph', fields: { text: '见 @{eq1}' } });
    expect(await call('validate_review_draft')).toMatchObject({ valid: true });
    await call('submit_review');
    expect(saved[0].proposals[0]).toMatchObject({ edit: { block: { blocks: [{ id: child.blockId }] } } });
    await propose({ noteId, action: 'block-insert', blockType: 'paragraph', fields: { text: '[失效](#research-note/missing)' } });
    await expect(call('submit_review')).rejects.toThrow(/引用/);
    expect(await call('get_review_draft')).toMatchObject({ valid: false, staged: 1 });
  });

  it('supports internal tools without mutating the real library or expanding the granted scope', () => {
    const ctx = createAiToolContext(createNotebookFixture(), library, []);
    const invoke = (name: string, args: Record<string, unknown>) => executeAiTool(ctx, name, args);
    const { noteId } = invoke('propose_edit', create('推导')) as { noteId: string };
    invoke('propose_edit', theorem(noteId));
    invoke('propose_edit', formula(noteId));
    expect(invoke('get_review_draft', {})).toMatchObject({ staged: 1 });
    expect(invoke('validate_review_draft', {})).toMatchObject({ valid: true });
    expect(invoke('list_notes', { draft: true })).toMatchObject({ items: [{ id: noteId }] });
    expect(invoke('list_notes', {})).toMatchObject({ items: [] });
    expect(() => invoke('read_note', { noteId: 'fixture-definition', draft: true })).toThrow(/授权/);
    expect(ctx.noteIds.size).toBe(0);
    expect(ctx.state.notes.some(n => n.id === noteId)).toBe(false);
  });
});
