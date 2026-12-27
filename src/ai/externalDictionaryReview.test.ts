import { describe, expect, it } from 'vitest';
import { createNotebookFixture } from '../domain/testUtils/notebook.ts';
import { createTermEntry } from '../domain/researchTerms.ts';
import { ensureAiTheoryMaps, runNativeEdit } from './nativeEdits.ts';
import { createNativeProposal, type AiNativeProposal } from './nativeProposals.ts';
import { applyExternalEdit, undoExternalEdit, versionPair } from './reviewMerge.ts';
import { groupReviewBatches, planExternalApprovals, reviewSelection, ReviewConflict, summarizeExternalReview } from './externalReviewBatch.ts';
import { createAiSession, restoreAiSessionSnapshot } from './session.ts';

const library = 'dict-fixture';
function fixture() {
  const state = createNotebookFixture();
  state.terms = [createTermEntry({ name: '信号采样', aliases: [], meaning: '原始定义' }, 'example-input')];
  state.literature = [{ id: 'example-input', title: '采样研究' }];
  return state;
}
function batch(...proposals: AiNativeProposal[]) {
  const session = restoreAiSessionSnapshot(library, JSON.parse(JSON.stringify({ ...createAiSession(library),
    conversationId: crypto.randomUUID(), proposals,
    externalReview: { proposalIds: proposals.map(p => p.id), submittedAt: new Date().toISOString() },
  })))!;
  const groups = groupReviewBatches([{ ...session, review: summarizeExternalReview(session), reviewRevision: 'r' }]);
  return { groups, requests: reviewSelection(groups.flat()), snapshots: [{ session, revision: 'r' }] };
}

describe('external symbol and term review', () => {
  it('creates a linked symbol first, protects it against isolated undo, then reverses and replays the entire batch', () => {
    const state = fixture();
    const symbol = createNativeProposal(state, library, { action: 'symbol-save', fields: { name: '速度', notation: 'v', meaning: '位移变化率' } });
    const term = createNativeProposal(runNativeEdit(state, symbol.edit), library, { action: 'term-save',
      fields: { name: '平均速度', meaning: '位移与总时间之比', symbolId: symbol.targetId } });
    const { snapshots, requests, groups } = batch(term, symbol);
    expect(groups.map(group => group[0].targetType)).toEqual(['term', 'symbol']);
    expect(() => planExternalApprovals(state, library, reviewSelection(groups[0]), snapshots)).toThrow(ReviewConflict);
    const result = planExternalApprovals(state, library, requests, snapshots);
    expect(result.notebook.terms!.at(-1)).toMatchObject({ id: term.targetId, symbolId: symbol.targetId });
    const session = restoreAiSessionSnapshot(library, JSON.parse(JSON.stringify(result.updates[0].session)))!;
    expect(session.changes.map(change => change.target)).toEqual(['symbol', 'term']);
    expect(() => planExternalApprovals(result.notebook, library, reviewSelection(groups[1]), result.updates, { action: 'undo' })).toThrow(/关联/);
    const undone = planExternalApprovals(result.notebook, library, requests, [{ session, revision: 'r' }], { action: 'undo' });
    expect(undone.notebook.symbols).toEqual(state.symbols);
    expect(undone.notebook.terms).toEqual(state.terms);
    const replay = planExternalApprovals(undone.notebook, library, requests, undone.updates);
    expect(replay.notebook.terms).toEqual(result.notebook.terms);
    expect(replay.notebook.symbols).toEqual(result.notebook.symbols);
  });

  it('isolates matching IDs and preserves later unrelated fields on undo', () => {
    const state = fixture(), entryId = 'example-input';
    const edits = [
      createNativeProposal(state, library, { action: 'symbol-save', entryId, fields: { meaning: '符号定义' } }),
      createNativeProposal(state, library, { action: 'term-save', entryId, fields: { meaning: '术语定义' } }),
      createNativeProposal(state, library, { action: 'literature-save', entryId, fields: { title: '新标题' } }),
    ];
    const { groups, requests, snapshots } = batch(...edits);
    expect(groups).toHaveLength(3);
    const changed = structuredClone(state);
    changed.terms![0].englishName = 'Sampling';
    const approved = planExternalApprovals(changed, library, requests, snapshots);
    const after = structuredClone(approved.notebook);
    after.terms![0].tags = ['新增'];
    after.symbols.find(item => item.id === entryId)!.unit = 'V';
    after.literature![0].year = '2025';
    expect(versionPair(approved.updates[0].session.changes[1], edits[1].edit)).toMatchObject({
      before: { meaning: '原始定义', englishName: 'Sampling' }, after: { meaning: '术语定义', englishName: 'Sampling' },
    });
    const undone = planExternalApprovals(after, library, requests, approved.updates, { action: 'undo' }).notebook;
    expect(undone.terms![0]).toMatchObject({ ...state.terms![0], englishName: 'Sampling', tags: ['新增'] });
    expect(undone.symbols.find(item => item.id === entryId)).toEqual({ ...state.symbols.find(item => item.id === entryId), unit: 'V' });
    expect(undone.literature![0]).toEqual({ ...state.literature![0], year: '2025' });
  });

  it('detects competing edits and does not revert later note changes while undoing a symbol correction', () => {
    const state = fixture(), entryId = 'example-matrix';
    state.notes.find(note => note.id === 'fixture-application')!.reviewStatus = 'reviewed';
    const update = createNativeProposal(state, library, { action: 'symbol-save', entryId, fields: { meaning: '更正' } });
    const changed = structuredClone(state);
    changed.symbols.find(item => item.id === entryId)!.meaning = '手动更新';
    expect(() => applyExternalEdit(changed, update, library)).toThrow(/不同改动/);
    const { state: accepted, change } = applyExternalEdit(changed, update, library, true);
    const later = structuredClone(accepted);
    later.notes.find(note => note.id === 'fixture-application')!.title = '保留手写标题';
    const undone = undoExternalEdit(later, update, change!, library);
    expect(undone.notes).toEqual(later.notes);
    expect(undone.symbols).toEqual(changed.symbols);
    later.symbols.find(item => item.id === entryId)!.meaning = '再次修改';
    expect(() => undoExternalEdit(later, update, change!, library)).toThrow(/不同改动/);
  });

  it('rechecks links and board cards before deletion, restoring only if the identity is still free', () => {
    const state = fixture(), entryId = 'example-input';
    const removeTerm = createNativeProposal(state, library, { action: 'term-delete', entryId });
    const removeSymbol = createNativeProposal(state, library, { action: 'symbol-delete', entryId });
    const referenced = structuredClone(state);
    referenced.terms![0].symbolId = entryId;
    expect(() => applyExternalEdit(referenced, removeSymbol, library)).toThrow(/关联/);
    const quoted = structuredClone(state);
    quoted.notes[0].blocks.push({ type: 'paragraph', id: 'ref', text: '[采样](mewiki-term:example-input)' });
    expect(() => applyExternalEdit(quoted, removeTerm, library)).toThrow(/引用/);
    const mapped = ensureAiTheoryMaps(structuredClone(state));
    mapped.theoryMaps!.documents[0].cards = [{ id: 'term-card', type: 'term', termId: entryId }];
    expect(() => applyExternalEdit(mapped, removeTerm, library)).toThrow(/地图引用/);
    const { requests, snapshots } = batch(removeTerm, removeSymbol);
    const approved = planExternalApprovals(state, library, requests, snapshots);
    expect(approved.notebook.terms).toEqual([]);
    expect(approved.notebook.symbols.some(item => item.id === entryId)).toBe(false);
    const restored = planExternalApprovals(approved.notebook, library, requests, approved.updates, { action: 'undo' });
    expect(restored.notebook.terms).toEqual(state.terms);
    expect(restored.notebook.symbols).toEqual(state.symbols);
    const reused = { ...approved.notebook, terms: [createTermEntry({ name: '同名', aliases: [], meaning: '另一个对象' }, entryId)] };
    expect(() => planExternalApprovals(reused, library, requests, approved.updates, { action: 'undo' })).toThrow(ReviewConflict);
  });
});
