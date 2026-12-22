import { describe, expect, it } from 'vitest';
import { createNotebookFixture } from '../domain/testUtils/notebook.ts';
import { createExternalAiReview } from './externalReview.ts';
import { groupReviewBatches, planExternalApprovals, ReviewConflict, reviewChanged, reviewSelection, summarizeExternalReview } from './externalReviewBatch.ts';
import { createNativeProposal } from './nativeProposals.ts';
import { undoAiChange } from './proposals.ts';
import { createAiSession, restoreAiSessionSnapshot, type AiSession } from './session.ts';
import { AI_SESSION_PROPOSAL_LIMIT } from './limits.ts';

const library = 'review', first = 'fixture-definition', second = 'fixture-conditions';
const state = createNotebookFixture();
const edit = (noteId: string, text: string) => createNativeProposal(state, library, {
  action: 'block-update', noteId, blockId: noteId + ':text', fields: { text },
});
function record(id: string, time: number, proposals: AiSession['proposals']) {
  const submittedAt = new Date(time).toISOString();
  const session = { ...createAiSession(library), conversationId: id, updatedAt: submittedAt,
    conversationTitle: '外部智能体修改建议 · ' + submittedAt, proposals };
  return { session, revision: 'rev-' + id };
}
const summary = ({ session, revision }: { session: AiSession; revision: string }) =>
  ({ ...session, review: summarizeExternalReview(session), reviewRevision: revision });

describe('external review history', () => {
  it('lets an MCP client stage 120 edits, submit once, and start a new batch without losing the full batch', async () => {
    const archived: AiSession[] = [];
    const call = createExternalAiReview({ libraryId: library, read: async () => ({ revision: 'r', notebook: state }),
      archive: async (_, session) => { archived.push(session); } });
    expect(await call('get_capabilities')).toMatchObject({ review: { maxProposals: 120, staged: 0 } });
    await call('read_note', { noteId: first });
    const add = (index: number) => call('propose_edit', { action: 'block-insert', noteId: first, blockType: 'paragraph', fields: { text: '段落' + index } });
    for (let i = 0; i < AI_SESSION_PROPOSAL_LIMIT; i++)
      expect(await add(i)).toMatchObject({ staged: i + 1, remaining: 119 - i });
    await expect(add(120)).rejects.toThrow(/submit_review/);
    expect(archived).toHaveLength(0);
    expect(await call('submit_review')).toMatchObject({ count: 120 });
    const restored = restoreAiSessionSnapshot(library, archived[0])!;
    expect(restored.externalReview?.proposalIds).toHaveLength(120);
    expect(summarizeExternalReview(restored)?.targets[0].ids).toHaveLength(120);
    expect(await add(120)).toMatchObject({ staged: 1 });
    const snapshot = { revision: 'a', session: restored };
    const result = planExternalApprovals(state, library, reviewSelection(groupReviewBatches([summary(snapshot)]).flat()), [snapshot]);
    const saved = restoreAiSessionSnapshot(library, result.updates[0].session)!;
    expect(saved.changes).toHaveLength(120);
    expect(summarizeExternalReview(saved)?.targets).toHaveLength(0);
    expect(result.notebook.notes.find(note => note.id === first)?.blocks.slice(-1)[0]).toMatchObject({ text: '段落119' });
  }, 15000);

  it('deduplicates repeated staged writes and flags conflicting alternatives in one MCP connection', async () => {
    const call = createExternalAiReview({ libraryId: library, read: async () => ({ revision: 'r', notebook: state }),
      archive: async () => {} });
    await call('read_note', { noteId: first });
    await call('read_block', { noteId: first, blockId: first + ':text' });
    const stage = (text: string) => call('propose_edit', { action: 'block-update', noteId: first, blockId: first + ':text', fields: { text } });
    const one = await stage('来自同一个建议') as { proposalId: string };
    expect(await stage('来自同一个建议')).toMatchObject({ proposalId: one.proposalId, staged: 1, duplicate: true });
    expect(await stage('另一种定义')).toMatchObject({ staged: 2, overlapping: [one.proposalId] });
    expect(await call('submit_review')).toMatchObject({ count: 2, baseRevision: 'r' });
  });

  it('orders old and new batches by submission, preserves unrelated proposals and supports reverse undo', () => {
    const insert = (text: string) => createNativeProposal(state, library,
      { action: 'block-insert', noteId: first, blockType: 'paragraph', fields: { text } });
    const a = record('a', 1000, [insert('一'), edit(second, '另一篇')]);
    const b = record('b', 2000, [insert('二')]);
    a.session.updatedAt = new Date(3000).toISOString();
    const groups = groupReviewBatches([summary(b), summary(a)]);
    expect(groups).toHaveLength(2);
    const selected = reviewSelection(groups.find(items => items[0].noteId === first)!);
    const { notebook, updates } = planExternalApprovals(state, library, selected, [b, a]);
    expect(notebook.notes.find(note => note.id === first)?.blocks.slice(-2)).toMatchObject([{ text: '一' }, { text: '二' }]);
    expect(notebook.notes.find(note => note.id === second)).toEqual(state.notes.find(note => note.id === second));
    expect(updates.map(item => item.session.conversationId)).toEqual(['a', 'b']);
    expect(summarizeExternalReview(updates[0].session)?.targets.map(item => item.noteId)).toEqual([second]);
    const undone = updates.toReversed().reduce((next, item) => undoAiChange(next, item.session.changes[0], library), notebook);
    expect(undone.notes).toEqual(state.notes);
    expect(a.session.appliedIds).toEqual([]);
  });

  it('rejects conflicting edits and stale or cross-library inputs before publishing any changes', () => {
    const a = record('a', 1000, [edit(first, '意见一')]), b = record('b', 2000, [edit(first, '意见二')]);
    const selection = reviewSelection(groupReviewBatches([summary(a), summary(b)]).flat());
    const before = structuredClone(state);
    expect(() => planExternalApprovals(state, library, selection, [a, b])).toThrow(ReviewConflict);
    expect(() => planExternalApprovals(state, library, selection, [a, { ...b, revision: 'other' }])).toThrow(reviewChanged);
    expect(() => planExternalApprovals(state, 'other', selection, [a, b])).toThrow(reviewChanged);
    expect(() => planExternalApprovals(state, library, selection, [a, a])).toThrow(reviewChanged);
    expect(state).toEqual(before);
    expect(a.session.appliedIds).toEqual([]);
  });

  it('ignores corrupt optional data without affecting valid reviews', () => {
    const a = record('a', 1000, [edit(first, '旧批次')]);
    const current = { ...a.session, conversationTitle: '当前批次', externalReview: { submittedAt: 'bad date', proposalIds: null } };
    expect(restoreAiSessionSnapshot(library, current)?.externalReview).toBeUndefined();
    const damaged = { ...summary(a), conversationId: 'b', review: { submittedAt: 'broken', targets: [] } };
    expect(groupReviewBatches([damaged, summary(a)]).flat().map(item => item.conversationId)).toEqual(['a']);
  });

  it('only includes pending external proposals, even after an undo or follow-up chat', () => {
    const proposals = ['已拒绝', '已撤回', '已合并', '后续对话', '待审核'].map(text => edit(first, text));
    const { session } = record('a', 1000, proposals);
    const ids = proposals.map(item => item.id);
    const mixed = { ...session, rejectedIds: [ids[0]], appliedIds: [ids[1], ids[2]], mergedIds: [ids[2]],
      history: [{ role: 'assistant' as const, content: '答复', activity: { tools: [], proposalIds: [ids[3]] } }] };
    expect(summarizeExternalReview(mixed)?.targets[0].ids).toEqual([ids[4]]);
    expect(summarizeExternalReview({ ...mixed, conversationTitle: '用户问题' })).toBeUndefined();
    expect(summarizeExternalReview({ ...mixed, history: [], externalReview: { submittedAt: session.updatedAt, proposalIds: [ids[4]] } })?.targets[0].ids).toEqual([ids[4]]);
  });
});
