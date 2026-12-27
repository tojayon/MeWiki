import { describe, expect, it } from 'vitest';
import { findResearchBlock } from '../domain/researchBlockTree.ts';
import type { ResearchNotebookState } from '../domain/researchNotebook.ts';
import { createNotebookFixture } from '../domain/testUtils/notebook.ts';
import { planExternalApprovals, ReviewConflict, type ReviewSnapshot } from './externalReviewBatch.ts';
import { createNativeProposal } from './nativeProposals.ts';
import { applyExternalEdit, reviewAddresses, undoExternalEdit } from './reviewMerge.ts';
import { createAiSession, restoreAiSessionSnapshot } from './session.ts';

const library = 'structure-test', noteId = 'fixture-definition';
const note = (state: ResearchNotebookState) => state.notes.find(item => item.id === noteId)!;
const paragraph = (id: string) => ({ id, type: 'paragraph' as const, text: id });
function fixture() {
  const state = createNotebookFixture();
  note(state).blocks = [paragraph('first'), paragraph('second'), {
    type: 'examples', id: 'tabs', tabs: ['a', 'b', 'c'].map(id => ({ id, title: id, blocks: [paragraph('child-' + id)] })),
  }, paragraph('last')];
  return state;
}
function batch(state: ResearchNotebookState, ...edits: object[]) {
  const proposals = edits.map(edit => createNativeProposal(state, library, { ...edit, noteId }));
  const ids = proposals.map(item => item.id);
  const conversationId = 'structure', submittedAt = new Date().toISOString();
  const session = { ...createAiSession(library), proposals, conversationId, externalReview: { proposalIds: ids, submittedAt } };
  const snapshots = [{ session, revision: 'rev' }];
  const decide = (current: ResearchNotebookState, rows: ReviewSnapshot[] = snapshots, action: 'apply' | 'undo' = 'apply') =>
    planExternalApprovals(current, library, [{ conversationId, ids }], rows.map(row => {
      const session = restoreAiSessionSnapshot(library, JSON.parse(JSON.stringify(row.session)));
      expect(session).toBeTruthy();
      return { ...row, session: session! };
    }), { action });
  return { decide, proposals };
}

describe('external structural edits', () => {
  it('approves a new title with adjacent deletions, including a complete subtree, then replays after an unrelated edit', () => {
    const state = fixture();
    const { decide } = batch(state, { action: 'note-update', fields: { title: '改名', tags: ['新标签'] } },
      ...['second', 'tabs'].map(blockId => ({ action: 'block-delete', blockId })));
    const result = decide(state);
    expect(note(result.notebook)).toMatchObject({ title: '改名', tags: ['新标签'], blocks: [paragraph('first'), paragraph('last')] });
    expect(result.updates[0].session.externalReview?.events).toMatchObject([
      { before: { title: note(state).title }, after: { title: '改名' } }, { before: { block: paragraph('second') }, after: {} },
      { before: { block: note(state).blocks[2] }, after: {} },
    ]);
    expect(decide(result.notebook).sameCount).toBe(3);
    const changed = structuredClone(result.notebook);
    note(changed).blocks[0] = { ...paragraph('first'), text: '手工修改' };
    const undone = decide(changed, result.updates, 'undo');
    expect(note(undone.notebook)).toMatchObject({ title: note(state).title, tags: [], blocks: [note(changed).blocks[0], ...note(state).blocks.slice(1)] });
    expect(note(decide(undone.notebook, undone.updates).notebook)).toMatchObject({ title: '改名', blocks: note(changed).blocks });
  });

  it('separates two tab deletions and restores their original content next to a later changed tab', () => {
    const state = fixture();
    const { decide, proposals } = batch(state, ...['a', 'b'].map(tabId => ({ action: 'tab-delete', blockId: 'tabs', tabId })));
    expect(reviewAddresses(proposals[0].edit)).not.toEqual(reviewAddresses(proposals[1].edit));
    const result = decide(state);
    const changed = structuredClone(result.notebook);
    const tabs = note(changed).blocks[2];
    if (tabs.type !== 'examples') throw new Error('fixture');
    expect(tabs.tabs.map(tab => tab.id)).toEqual(['c']);
    tabs.tabs[0].title = '用户改名';
    const restored = decide(changed, result.updates, 'undo');
    expect(note(restored.notebook).blocks[2]).toMatchObject({ tabs: [{ id: 'a' }, { id: 'b' }, { id: 'c', title: '用户改名' }] });
  });

  it('retains changes to moved content when reverting a tab reorder and a nested block move', () => {
    const state = fixture();
    const { decide } = batch(state, { action: 'tab-move', blockId: 'tabs', tabId: 'a' },
      { action: 'block-move', blockId: 'second', container: { exampleBlockId: 'tabs', tabId: 'b' }, beforeBlockId: 'child-b' });
    const result = decide(state);
    expect(note(result.notebook).blocks[1]).toMatchObject({ tabs: [
      { id: 'b', blocks: [paragraph('second'), paragraph('child-b')] }, { id: 'c' }, { id: 'a' },
    ] });
    expect(decide(result.notebook).sameCount).toBe(2);
    const changed = structuredClone(result.notebook);
    Object.assign(findResearchBlock(note(changed).blocks, 'second')!.block, { text: '编辑后的文字' });
    const restored = decide(changed, result.updates, 'undo');
    expect(note(restored.notebook).blocks).toEqual([paragraph('first'), { ...paragraph('second'), text: '编辑后的文字' }, ...note(state).blocks.slice(2)]);
  });

  it('rejects destructive stale changes even in conflict resolution and detects competing titles', () => {
    const state = fixture(), changed = structuredClone(state);
    note(changed).title = '用户标题';
    Object.assign(findResearchBlock(note(changed).blocks, 'child-a')!.block, { text: '用户的内容' });
    for (const edit of [{ action: 'note-delete' }, { action: 'block-delete', blockId: 'tabs' }, { action: 'tab-delete', blockId: 'tabs', tabId: 'a' }]) {
      const { decide, proposals } = batch(state, edit);
      expect(() => decide(changed)).toThrow(ReviewConflict);
      expect(() => applyExternalEdit(changed, proposals[0], library, true)).toThrow();
    }
    const title = batch(state, { action: 'note-update', fields: { title: '建议标题' } });
    expect(() => title.decide(changed)).toThrow(ReviewConflict);
    expect(note(applyExternalEdit(changed, title.proposals[0], library, true, { title: '合并后的标题' }).state).title).toBe('合并后的标题');
  });

  it('undoes and reapplies deletion of a note after session restoration without replacing a reused ID', () => {
    const state = fixture();
    const { decide, proposals } = batch(state, { action: 'note-delete' });
    const result = decide(state);
    expect(note(result.notebook)).toBeUndefined();
    const restored = decide(result.notebook, result.updates, 'undo');
    expect(note(restored.notebook)).toEqual(note(state));
    expect(note(decide(restored.notebook, restored.updates).notebook)).toBeUndefined();
    const collision = structuredClone(state);
    note(collision).title = '重用标识';
    expect(() => undoExternalEdit(collision, proposals[0], result.updates[0].session.changes[0], library)).toThrow();
  });

  it('keeps a subtree deletion and a competing child update out of the safe subset while retaining unrelated edits', () => {
    const state = fixture();
    const { decide, proposals } = batch(state, { action: 'block-delete', blockId: 'tabs' },
      { action: 'block-update', blockId: 'child-a', fields: { text: '重写' } },
      { action: 'note-update', fields: { title: '其他改动' } });
    expect(() => decide(state)).toThrow(expect.objectContaining({
      safe: [{ conversationId: 'structure', ids: [proposals[2].id] }],
    }));
  });
});
