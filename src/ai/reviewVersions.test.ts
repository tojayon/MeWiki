import { describe, expect, it } from 'vitest';
import { createNotebookFixture } from '../domain/testUtils/notebook.ts';
import { updateResearchNote, type ResearchNotebookState } from '../domain/researchNotebook.ts';
import { createNativeProposal } from './nativeProposals.ts';
import { createAiSession, restoreAiSessionSnapshot, type AiSession } from './session.ts';
import { ReviewConflict, groupReviewBatches, planExternalApprovals, reviewSelection, summarizeExternalReview, type ReviewSnapshot } from './externalReviewBatch.ts';

const library = 'example', noteId = 'fixture-definition', other = 'fixture-conditions', blockId = noteId + ':text';
const original = '甲负责采集，乙负责归档。';
const textAt = (state: ResearchNotebookState, id = noteId) => {
  const block = state.notes.find(note => note.id === id)!.blocks[0];
  return 'text' in block ? block.text : undefined;
};
const withText = (state: ResearchNotebookState, text: string) =>
  updateResearchNote(state, noteId, { blocks: [{ type: 'paragraph', id: blockId, text }] });
const base = withText(createNotebookFixture(), original);
function update(text: string, id = noteId) {
  return createNativeProposal(base, library, { action: 'block-update', noteId: id, blockId: id + ':text', fields: { text } });
}
function batch(proposals: AiSession['proposals'], time = 2000): ReviewSnapshot {
  const submittedAt = new Date(time).toISOString();
  return { revision: 'r' + time, session: { ...createAiSession(library), conversationId: 'c' + time, proposals,
    conversationTitle: '外部智能体修改建议 · ' + submittedAt, updatedAt: submittedAt } };
}
function selection(snapshots: ReviewSnapshot[]) {
  return reviewSelection(groupReviewBatches(snapshots.map(({ session, revision }) =>
    ({ ...session, reviewRevision: revision, review: summarizeExternalReview(session) }))).flat());
}
function expectConflict(operation: () => unknown) {
  try { operation(); } catch (error) {
    if (error instanceof ReviewConflict) return error;
    throw error;
  }
  throw new Error('Expected a conflict');
}
describe('external review version control', () => {
  it('does not turn a concurrently resized spacer into a page break or undo a later resize', () => {
    const spacer = (height: number) => updateResearchNote(base, noteId, { blocks: [{ id: blockId, type: 'decoration', kind: 'spacer', height }] });
    const initial = spacer(52);
    const replace = batch([createNativeProposal(initial, library, { action: 'block-update', noteId, blockId, fields: { kind: 'pageBreak' } })]);
    const requested = selection([replace]);
    expectConflict(() => planExternalApprovals(spacer(84), library, requested, [replace]));
    const applied = planExternalApprovals(initial, library, requested, [replace]);
    expectConflict(() => planExternalApprovals(spacer(84), library, requested, applied.updates, { action: 'undo' }));
    const reverted = planExternalApprovals(applied.notebook, library, requested, applied.updates, { action: 'undo' });
    expect(reverted.notebook.notes).toEqual(initial.notes);
    const replayed = planExternalApprovals(reverted.notebook, library, requested, reverted.updates);
    expect(replayed.notebook.notes.find(note => note.id === noteId)!.blocks).toEqual([{ id: blockId, type: 'decoration', kind: 'pageBreak' }]);
  });

  it('composes independent changes to one paragraph and preserves the original submission on disk', () => {
    const a = batch([update('甲负责记录，乙负责归档。')], 1000);
    const b = batch([update('甲负责采集，乙负责分析。')]);
    const result = planExternalApprovals(base, library, selection([b, a]), [b, a]);
    expect(textAt(result.notebook)).toBe('甲负责记录，乙负责分析。');
    const restored = restoreAiSessionSnapshot(library, JSON.parse(JSON.stringify(result.updates[1].session)))!;
    expect(restored.proposals[0]).toEqual(b.session.proposals[0]);
    expect(restored.changes).toHaveLength(1);
  });

  it('recognizes an identical suggestion already in the note without taking ownership of a manual change', () => {
    const entry = batch([update('当前已经相同')]);
    const current = withText(base, '当前已经相同');
    const result = planExternalApprovals(current, library, selection([entry]), [entry]);
    expect(result.notebook).toBe(current);
    expect(result.updates[0].session.changes).toHaveLength(0);
    expect(result.updates[0].session.mergedIds).toEqual([entry.session.proposals[0].id]);
    expect(summarizeExternalReview(result.updates[0].session)?.targets).toEqual([]);
  });


  it('isolates conflicting edits and only saves the explicitly selected independent remainder', () => {
    const a = batch([update('第一种说法'), update('另外一篇', other)], 1000);
    const b = batch([update('第二种说法')]);
    const entries = [a, b], requested = selection(entries);
    const conflict = expectConflict(() => planExternalApprovals(base, library, requested, entries));
    expect(conflict.problems.map(item => item.proposalId).sort()).toEqual([a.session.proposals[0].id, b.session.proposals[0].id].sort());
    expect(conflict.safe).toEqual([{ conversationId: 'c1000', revision: 'r1000', ids: [a.session.proposals[1].id] }]);
    const partial = planExternalApprovals(base, library, conflict.safe, [a]);
    expect(textAt(partial.notebook)).toBe(original);
    expect(textAt(partial.notebook, other)).toBe('另外一篇');
    expect(summarizeExternalReview(partial.updates[0].session)?.targets[0].ids).toEqual([a.session.proposals[0].id]);
  });

  it('can archive a conflict, restore it, manually resolve it, undo and apply it again after reopening', () => {
    const entry = batch([update('AI 稿')]);
    const id = entry.session.proposals[0].id;
    const current = withText(base, '当前稿');
    const requested = selection([entry]);
    const archived = planExternalApprovals(current, library, requested, [entry], { action: 'archive' });
    expect(archived.notebook).toBe(current);
    expect(summarizeExternalReview(archived.updates[0].session)?.targets).toEqual([]);
    const restored = planExternalApprovals(current, library, requested, archived.updates, { action: 'restore' });
    expect(selection(restored.updates)).toEqual(requested);
    const conflict = expectConflict(() => planExternalApprovals(current, library, requested, restored.updates));
    expect(conflict.problems[0]).toMatchObject({ noteId, proposalId: id });
    const merged = planExternalApprovals(current, library, requested, restored.updates, { action: 'resolve', text: { text: '综合稿' } });
    expect(textAt(merged.notebook)).toBe('综合稿');
    const reopened = { revision: entry.revision, session: restoreAiSessionSnapshot(library, JSON.parse(JSON.stringify(merged.updates[0].session)))! };
    const reverted = planExternalApprovals(merged.notebook, library, requested, [reopened], { action: 'undo' });
    expect(textAt(reverted.notebook)).toBe('当前稿');
    expect(reverted.updates[0].session.proposals[0]).toEqual(entry.session.proposals[0]);
    const replay = planExternalApprovals(reverted.notebook, library, requested, reverted.updates, { action: 'resolve' });
    expect(textAt(replay.notebook)).toBe('AI 稿');
    expect(replay.updates[0].session.externalReview?.events?.map(item => item.action)).toEqual(['archive','restore','resolve','undo','resolve']);
    expect(replay.updates[0].session.externalReview?.events?.[2]).toMatchObject({ before: { text: '当前稿' }, after: { text: '综合稿' } });
  });

  it('reverts only the chosen change, preserving later work on the same note and avoiding clobber on overlap', () => {
    const first = batch([update('甲负责记录，乙负责归档。')]);
    const requested = selection([first]);
    const accepted = planExternalApprovals(base, library, requested, [first]);
    const later = withText(accepted.notebook, '甲负责记录，乙负责分析。');
    const reverted = planExternalApprovals(later, library, requested, accepted.updates, { action: 'undo' });
    expect(textAt(reverted.notebook)).toBe('甲负责采集，乙负责分析。');
    const resumed = planExternalApprovals(reverted.notebook, library, requested, reverted.updates, { action: 'restore' });
    expect(selection(resumed.updates)).toEqual(requested);
    const applied = planExternalApprovals(resumed.notebook, library, requested, resumed.updates);
    expect(textAt(applied.notebook)).toBe('甲负责记录，乙负责分析。');
    const overlap = withText(later, '甲负责检查，乙负责分析。');
    expect(() => planExternalApprovals(overlap, library, requested, accepted.updates, { action: 'undo' })).toThrow(ReviewConflict);
    expect(textAt(overlap)).toBe('甲负责检查，乙负责分析。');
  });

  it('never recreates a deleted target or retargets by a title, even with explicit conflict resolution', () => {
    const entry = batch([update('旧内容')]);
    const missing = updateResearchNote(base, noteId, { blocks: [] });
    const requested = selection([entry]);
    expect(() => planExternalApprovals(missing, library, requested, [entry], { action: 'resolve' })).toThrow(ReviewConflict);
    const archived = planExternalApprovals(missing, library, requested, [entry], { action: 'archive' });
    expect(archived.notebook).toBe(missing);
    expect(archived.updates[0].session.rejectedIds).toEqual(requested[0].ids);
  });

  it('records the approval trace', () => {
    const entry = batch([update('可重试')]);
    const id = entry.session.proposals[0].id;
    const applied = planExternalApprovals(base, library, selection([entry]), [entry]);
    expect(applied.updates[0].session.appliedIds).toEqual([id]);
    expect(applied.updates[0].session.externalReview?.events?.[0]).toMatchObject({ action: 'apply', proposalId: id });
  });
  it('can resolve a later overlapping edit when reverting, with another durable before/after pair', () => {
    const entry = batch([update('归档')]), requested = selection([entry]);
    const applied = planExternalApprovals(base, library, requested, [entry]);
    const edited = withText(applied.notebook, '用户的归档修订');
    const reverted = planExternalApprovals(edited, library, requested, applied.updates,
      { action: 'undo', resolveUndo: true, text: { text: '按原计划采集，用户修订。' } });
    expect(textAt(reverted.notebook)).toBe('按原计划采集，用户修订。');
    expect(reverted.updates[0].session.externalReview?.events?.at(-1)).toMatchObject({
      action: 'undo', before: { text: '用户的归档修订' }, after: { text: textAt(reverted.notebook) },
    });
  });

  it('keeps a later sibling and does not duplicate a restored insertion or delete a modified insertion', () => {
    const proposal = createNativeProposal(base, library, { action: 'block-insert', noteId, blockType: 'paragraph', fields: { text: '新增' } });
    const entry = batch([proposal]), requested = selection([entry]);
    const accepted = planExternalApprovals(base, library, requested, [entry]);
    const note = accepted.notebook.notes.find(item => item.id === noteId)!;
    expect(planExternalApprovals(accepted.notebook, library, requested, [entry]).sameCount).toBe(1);
    const withMore = updateResearchNote(accepted.notebook, noteId, { blocks: [...note.blocks, { type: 'paragraph', id: 'other', text: '后来' }] });
    const undo = planExternalApprovals(withMore, library, requested, accepted.updates, { action: 'undo' });
    expect(undo.notebook.notes.find(item => item.id === noteId)!.blocks.map(item => item.id)).toEqual([blockId, 'other']);
    const shifted = updateResearchNote(withMore, noteId, { blocks: [{ type: 'paragraph', id: 'prefix', text: '前文' }, ...note.blocks] });
    const withoutInsert = planExternalApprovals(shifted, library, requested, accepted.updates, { action: 'undo' });
    expect(withoutInsert.notebook.notes.find(item => item.id === noteId)!.blocks.map(item => item.id)).toEqual(['prefix', blockId]);
    const moved = updateResearchNote(withMore, noteId, { blocks: [note.blocks[1], note.blocks[0]] });
    expect(() => planExternalApprovals(moved, library, requested, accepted.updates, { action: 'undo' })).toThrow(ReviewConflict);
    const edited = updateResearchNote(withMore, noteId, { blocks: [note.blocks[0], { type: 'paragraph', id: proposal.edit.generatedId, text: '另行编辑' }] });
    expect(() => planExternalApprovals(edited, library, requested, accepted.updates, { action: 'undo', resolveUndo: true })).toThrow(ReviewConflict);
  });

  it('keeps independent explanation changes selectable when two formulas disagree in one batch', () => {
    const math = updateResearchNote(base, noteId, { blocks: [{ type: 'formula', id: 'expr', tex: 'x=0', conditions: '原说明' }] });
    const change = (fields: Record<string, string>) => createNativeProposal(math, library, { action: 'block-update', noteId, blockId: 'expr', fields });
    const explanation = change({ conditions: '新的说明' });
    const entry = batch([change({ tex: 'x=1' }), explanation, change({ tex: 'x=2' })]);
    const conflict = expectConflict(() => planExternalApprovals(math, library, selection([entry]), [entry]));
    expect(conflict.safe[0].ids).toEqual([explanation.id]);
    const partial = planExternalApprovals(math, library, conflict.safe, [entry]);
    expect(partial.notebook.notes.find(item => item.id === noteId)!.blocks[0]).toMatchObject({ tex: 'x=0', conditions: '新的说明' });
  });

  it('keeps formula layout and structured expression consistent when only a caption changes', () => {
    const formula = { type: 'formula' as const, id: 'expr', tex: 'a=1', caption: '示例', layout: 'aligned' as const };
    const math = updateResearchNote(base, noteId, { blocks: [formula] });
    const entry = batch([createNativeProposal(math, library, { action: 'block-update', noteId, blockId: 'expr', fields: { tex: 'a=1', caption: '题注' } })]);
    const moved = updateResearchNote(math, noteId, { blocks: [{ ...formula, tex: 'a=2', layout: 'centered' }] });
    const result = planExternalApprovals(moved, library, selection([entry]), [entry]);
    expect(result.notebook.notes.find(item => item.id === noteId)!.blocks[0]).toMatchObject({ tex: 'a=2', layout: 'centered', caption: '题注' });
  });

  it('handles independent flow fields and step styles, including an added appearance on undo', () => {
    const flow = { type: 'flow' as const, title: '步骤', id: 'steps', edges: [], steps: [{ id: 'one', title: '步骤一', text: '内容', x: 0, y: 0 }] };
    const steps = updateResearchNote(base, noteId, { blocks: [flow] });
    const proposal = createNativeProposal(steps, library, { action: 'flow-step-update', noteId, blockId: 'steps', stepId: 'one',
      fields: { title: '更新标题', appearance: { borderColor: '#ff0000' } } });
    const entry = batch([proposal]), requested = selection([entry]);
    const accepted = planExternalApprovals(steps, library, requested, [entry]);
    const block = accepted.notebook.notes.find(note => note.id === noteId)!.blocks[0];
    if (block.type !== 'flow') throw new Error('expected a flow');
    expect(block.steps[0]).toMatchObject({ title: '更新标题', appearance: { borderColor: '#ff0000' } });
    const edited = updateResearchNote(accepted.notebook, noteId, { blocks: [{ ...block, steps: [{ ...block.steps[0], text: '独立内容' }] }] });
    const reverted = planExternalApprovals(edited, library, requested, accepted.updates, { action: 'undo' });
    const result = reverted.notebook.notes.find(note => note.id === noteId)!.blocks[0];
    if (result.type !== 'flow') throw new Error('expected a flow');
    expect(result.steps[0]).toMatchObject({ title: '步骤一', text: '独立内容' });
    expect(result.steps[0].appearance).toBeUndefined();
  });
});
