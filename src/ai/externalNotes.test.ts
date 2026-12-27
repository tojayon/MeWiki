import { describe, expect, it } from 'vitest';
import { createNotebookFixture } from '../domain/testUtils/notebook.ts';
import { ensureTheoryMaps } from '../domain/researchTheoryMap.ts';
import { researchNoteLinkMarkdown } from '../domain/researchNoteLinks.ts';
import { updateResearchNote, type ResearchNotebookState } from '../domain/researchNotebook.ts';
import { createExternalAiReview, externalAiTools } from './externalReview.ts';
import { planExternalApprovals, ReviewConflict, summarizeExternalReview } from './externalReviewBatch.ts';
import { AI_SESSION_PROPOSAL_LIMIT } from './limits.ts';
import { aiReviewLocation, reviseAiProposal } from './reviewDecisions.ts';
import { restoreAiSessionSnapshot, type AiSession } from './session.ts';
import { createAiToolContext, executeAiTool } from './tools.ts';

const library = 'fixture', base = createNotebookFixture();
const empty = { ...base, notes: [], activeNoteId: '' };
const sourceNoteId = 'fixture-conditions', sourceBlockId = sourceNoteId + ':text';
const reference = { sourceNoteId, sourceTitle: '适用条件', blockIds: [sourceBlockId] };
const create = { action: 'note-create', fields: { title: '新建笔记' } };
const paragraph = { action: 'block-insert', blockType: 'paragraph', fields: { text: '补充内容' } };
const reopen = (session: AiSession) => restoreAiSessionSnapshot(library, JSON.parse(JSON.stringify(session)))!;
function connect(notebook: ResearchNotebookState = base) {
  let revision = 'base';
  let archived: AiSession;
  const call = createExternalAiReview({ libraryId: library, read: async () => ({ revision, notebook }),
    archive: async (_, session) => { archived = session; } });
  const propose = (args: Record<string, unknown>) => call('propose_edit', args) as Promise<{
    proposalId: string; noteId: string; blockId: string; container: unknown; tabs: { id: string; container: unknown }[];
  }>;
  const submit = async () => {
    const receipt = await call('submit_review');
    const session = reopen(archived);
    expect(session).toBeTruthy();
    const ids = session.proposals.map(item => item.id);
    return { receipt, snapshots: [{ session, revision }], selection: [{ conversationId: session.conversationId!, ids }] };
  };
  return { call, propose, submit, expire: () => { revision = 'changed'; } };
}

describe('external note creation', () => {
  it('creates a title-only note in an empty library after review, then undoes and replays with the same identity', async () => {
    const { call, propose, submit } = connect(empty);
    for (const name of ['get_edit_schema', 'propose_edit']) {
      const tool = externalAiTools.find(item => item.name === name)!;
      expect(tool.inputSchema.properties).toMatchObject({ action: { enum: expect.arrayContaining(['note-create']) } });
    }
    expect(await call('get_capabilities')).toMatchObject({ review: { actions: expect.arrayContaining(['note-create']) } });
    expect(await call('get_edit_schema', { action: 'note-create' })).toMatchObject({
      parameters: { required: ['action', 'fields'], properties: { fields: { required: ['title'] } } },
    });
    const added = await propose(create);
    expect(added).toMatchObject({ library: 'research', staged: 1, noteId: expect.any(String) });
    expect(await call('list_notes')).toMatchObject({ items: [] });
    const { selection, snapshots, receipt } = await submit();
    expect(receipt).toMatchObject({ count: 1, status: '待审阅' });
    expect(empty.notes).toHaveLength(0);
    expect(summarizeExternalReview(snapshots[0].session)?.targets).toMatchObject([
      { noteId: added.noteId, title: create.fields.title, ids: [added.proposalId] },
    ]);
    const archived = planExternalApprovals(empty, library, selection, snapshots, { action: 'archive' });
    expect(archived.notebook).toEqual(empty);
    const restored = planExternalApprovals(empty, library, selection, archived.updates, { action: 'restore' });
    const accepted = planExternalApprovals(empty, library, selection, restored.updates);
    expect(accepted.notebook.notes).toMatchObject([{ id: added.noteId, title: create.fields.title, library: 'research', blocks: [] }]);
    expect(accepted.notebook.activeNoteId).toBe(added.noteId);
    const session = reopen(accepted.updates[0].session);
    expect(session.changes).toHaveLength(1);
    expect(session.externalReview?.events?.at(-1)).toMatchObject({ before: {}, after: { title: create.fields.title } });
    expect(planExternalApprovals(accepted.notebook, library, selection, snapshots).sameCount).toBe(1);
    const active = { ...accepted.notebook, librarySelections: { research: added.noteId } };
    const undone = planExternalApprovals(active, library, selection, [{ session, revision: 'r' }], { action: 'undo' });
    expect(undone.notebook.notes).toHaveLength(0);
    expect(undone.notebook.activeNoteId).toBe('');
    expect(undone.notebook.librarySelections?.research).toBeUndefined();
    expect(planExternalApprovals(undone.notebook, library, selection, undone.updates).notebook.notes).toEqual(accepted.notebook.notes);
  });

  it('keeps Markdown, tabs, nested native content and read-checked references in one review', async () => {
    const { call, propose, submit } = connect();
    const added = await propose({ ...create, fields: { title: '  例子  ', library: 'foundation', tags: [' 校验 / A ', '校验/a'],
      content: '## 定义\n\n内容\n\n$$\nx^2\n$$' } });
    const { noteId, proposalId } = added;
    expect(added).toMatchObject({ library: 'foundation', title: '例子' });
    const group = await propose({ action: 'block-insert', blockType: 'examples', noteId, fields: { title: '方案' } });
    expect(group).toMatchObject({ combined: true, proposalId, staged: 1 });
    await propose({ action: 'tab-update', noteId, blockId: group.blockId, tabId: group.tabs[0].id, title: '第一种' });
    const page = await propose({ action: 'tab-insert', noteId, blockId: group.blockId, title: '另一种' });
    const embed = { action: 'block-insert', blockType: 'noteEmbed', noteId, container: page.container, fields: reference };
    await expect(propose(embed)).rejects.toThrow(/读取/);
    await call('read_note', { noteId: sourceNoteId });
    await call('read_block', { noteId: sourceNoteId, blockId: sourceBlockId });
    const child = await propose(embed);
    const callout = await propose({ action: 'block-insert', noteId, blockType: 'callout', fields: { text: '说明' } });
    await propose({ ...paragraph, noteId, container: { calloutBlockId: callout.blockId } });
    const { snapshots, selection, receipt } = await submit();
    expect(receipt).toMatchObject({ count: 1 });
    await expect(propose({ ...paragraph, noteId })).rejects.toThrow();
    const session = snapshots[0].session;
    const revised = reviseAiProposal(base, session.proposals[0], { fields: { title: '改名' } }, library);
    expect(revised.title).toBe('改名');
    expect(aiReviewLocation(revised)).toEqual({ kind: 'page' });
    snapshots[0].session = reopen({ ...session, proposals: [revised] });
    const result = planExternalApprovals(base, library, selection, snapshots);
    const newNote = result.notebook.notes.at(-1)!;
    expect(result.notebook.activeNoteId).toBe(base.activeNoteId);
    expect(result.notebook.notes.slice(0, -1)).toEqual(base.notes);
    expect(newNote).toMatchObject({ id: noteId, title: '改名', tags: ['校验/A'], library: 'foundation', blocks: [
      { type: 'heading', text: '定义' }, { type: 'paragraph', text: '内容' }, { type: 'formula', tex: '{x}^{2}', parts: [
        { type: 'latex', tex: 'x' }, { type: 'operator', operator: 'superscriptStart' }, { type: 'operator', operator: 'two' }, { type: 'operator', operator: 'groupClose' },
      ] },
      { id: group.blockId, type: 'examples', tabs: [{ title: '第一种' }, { title: '标签 2' },
        { title: '另一种', blocks: [{ id: child.blockId, type: 'noteEmbed', ...reference }] }] },
      { type: 'callout', blocks: [{ text: '补充内容' }] },
    ] });
    const reopened = reopen(result.updates[0].session);
    expect(reopened.changes).toHaveLength(1);
    const undo = planExternalApprovals(result.notebook, library, selection, [{ session: reopened, revision: 'r' }], { action: 'undo' });
    expect(undo.notebook.notes).toEqual(base.notes);
    expect(planExternalApprovals(undo.notebook, library, selection, undo.updates).notebook.notes.at(-1)).toEqual(newNote);
    const missing = updateResearchNote(base, sourceNoteId, { blocks: [] });
    expect(() => planExternalApprovals(missing, library, selection, snapshots)).toThrow(ReviewConflict);
  });

  it('rejects scope expansion and injected identities, keeping valid drafts across saves', async () => {
    const { propose, submit, expire } = connect();
    for (const fields of [{}, { title: ' ' }, { title: 'x', library: 'manual' }, { title: 'x', tags: 'tag' },
      { title: 'x', content: 'data:forbidden' }, { title: 'x', blocks: [] }, { title: 'x', id: 'fake' }])
      await expect(propose({ ...create, fields })).rejects.toThrow();
    for (const extra of [{ noteId: sourceNoteId }, { generatedId: 'fake' }, { noteBlocks: [] }, { action: 'note-delete', noteId: sourceNoteId }])
      await expect(propose({ ...create, ...extra })).rejects.toThrow();
    const { noteId } = await propose(create);
    const append = { ...paragraph, noteId };
    await expect(connect().propose(append)).rejects.toThrow();
    await expect(propose({ ...append, blockType: 'external' })).rejects.toThrow();
    await expect(propose({ ...append, fields: { text: 'webbench-asset:' + 'd'.repeat(64) } })).rejects.toThrow();
    await expect(propose({ ...append, noteId: sourceNoteId })).rejects.toThrow();
    expire();
    expect(await propose(append)).toMatchObject({ combined: true, staged: 1 });
    await submit();
    await expect(propose(append)).rejects.toThrow();
    const ctx = createAiToolContext(base, library, []);
    const pending = executeAiTool(ctx, 'propose_edit', create) as { noteId: string };
    expect(() => executeAiTool(ctx, 'propose_edit', { ...append, noteId: pending.noteId, blockType: 'noteEmbed', fields: reference })).toThrow(/授权/);
    expect(ctx.noteIds.size).toBe(0);
    expect(ctx.state).toEqual(base);
  });

  it('never overwrites a namesake, conflicting identity, subsequent edits or incoming references', async () => {
    const { propose, submit } = connect();
    const request = { ...create, fields: { title: base.notes[0].title, content: '新正文' } };
    const { noteId } = await propose(request);
    expect((await propose(request)).noteId).not.toBe(noteId);
    const { selection, snapshots } = await submit();
    const result = planExternalApprovals(base, library, selection, snapshots);
    expect(result.notebook.notes).toHaveLength(base.notes.length + 2);
    expect(result.notebook.notes[0]).toEqual(base.notes[0]);
    const modified = updateResearchNote(result.notebook, noteId, { title: '后来修改' });
    const single = [{ ...selection[0], ids: [selection[0].ids[0]] }];
    expect(() => planExternalApprovals(modified, library, single, snapshots, { action: 'resolve' })).toThrow(ReviewConflict);
    const created = result.notebook.notes.find(note => note.id === noteId)!;
    const linked = updateResearchNote(result.notebook, sourceNoteId, { blocks: [
      { id: 'later', type: 'noteEmbed', sourceNoteId: noteId, sourceTitle: created.title, blockIds: [created.blocks[0].id] },
    ] });
    const basis = { ...result.notebook, notes: result.notebook.notes.map(note =>
      note.id === sourceNoteId ? { ...note, basisNoteIds: [noteId] } : note) };
    const mentioned = updateResearchNote(result.notebook, sourceNoteId, { blocks: [
      { id: 'link', type: 'paragraph', text: researchNoteLinkMarkdown(created) },
    ] });
    const mapped = ensureTheoryMaps(structuredClone(result.notebook));
    mapped.theoryMaps!.documents[0].cards = [{ id: 'card', type: 'note', noteId }];
    for (const state of [modified, linked, basis, mentioned, mapped])
      expect(() => planExternalApprovals(state, library, single, result.updates, { action: 'undo', resolveUndo: true })).toThrow(ReviewConflict);
    const session = snapshots[0].session;
    const first = session.proposals[0];
    if (first.kind !== 'native') throw new Error('Expected native note');
    for (const extra of [{ generatedId: 'other' }, { noteId: 'existing' }, { noteBlocks: [{ id: 'ext', type: 'external' }] },
      { noteBlocks: Array(2).fill({ type: 'paragraph', id: 'same', text: '重复' }) }])
      expect(restoreAiSessionSnapshot(library, { ...session, proposals: [{ ...first, edit: { ...first.edit, ...extra } }] })).toBeNull();
  });

  it('can finish the last staged note without exceeding the batch limit', async () => {
    const { propose } = connect(empty);
    for (let i = 1; i < AI_SESSION_PROPOSAL_LIMIT; i++) await propose(create);
    const added = await propose(create);
    await expect(propose(create)).rejects.toThrow(/submit_review/);
    expect(await propose({ ...paragraph, noteId: added.noteId })).toMatchObject({
      proposalId: added.proposalId, remaining: 0, staged: AI_SESSION_PROPOSAL_LIMIT, combined: true,
    });
  });
});
