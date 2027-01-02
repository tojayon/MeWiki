import { describe, expect, it } from 'vitest';
import { createNotebookFixture } from '../domain/testUtils/notebook.ts';
import { orderedFolders, type ResearchFolder } from '../domain/researchFolders.ts';
import { groupReviewBatches, planExternalApprovals, ReviewConflict, reviewSelection, summarizeExternalReview } from './externalReviewBatch.ts';
import { createNativeProposal, type AiNativeProposal } from './nativeProposals.ts';
import { proposalDependencies, withProposalDependencies } from './proposalDependencies.ts';
import { applyAiProposalGroup } from './proposalGroup.ts';
import { applyAiProposal } from './proposals.ts';
import { createAiSession, restoreAiSessionSnapshot, type AiSession } from './session.ts';

const library = 'folder-review', conversationId = 'test', noteId = 'fixture-definition';
const select = (...items: AiNativeProposal[]) => [{ conversationId, ids: items.map(item => item.id) }];
const restore = (session: AiSession) => restoreAiSessionSnapshot(library, JSON.parse(JSON.stringify(session)))!;
function stage(state = createNotebookFixture()) {
  let draft = state;
  const proposals: AiNativeProposal[] = [];
  const add = (input: unknown) => {
    const proposal = createNativeProposal(draft, library, input);
    draft = applyAiProposal(draft, proposal, library).state;
    proposals.push(proposal);
    return proposal;
  };
  const submit = () => {
    const session = restore({ ...createAiSession(library), conversationId, proposals,
      externalReview: { submittedAt: new Date().toISOString(), proposalIds: proposals.map(item => item.id) } });
    expect(session.proposals).toHaveLength(proposals.length);
    return [{ session, revision: 'revision' }];
  };
  return { state, add, proposals, submit };
}

describe('folder proposal review', () => {
  it('requires the parent and destination before filing new and existing notes, and undoes the batch in reverse', () => {
    const { state, add, proposals, submit } = stage();
    const root = add({ action: 'folder-create', fields: { name: '总目' } });
    const other = add({ action: 'folder-create', fields: { name: '理论', library: 'foundation' } });
    const child = add({ action: 'folder-create', fields: { name: '实验', parentId: root.targetId } });
    const created = add({ action: 'note-create', fields: { title: '新笔记', folderId: child.targetId } });
    const filed = add({ action: 'note-update', noteId, fields: { folderId: child.targetId } });
    expect(withProposalDependencies(proposals, [filed])).toEqual([root, child, filed]);
    expect(withProposalDependencies(proposals, [created])).toEqual([root, child, created]);
    expect(proposalDependencies(proposals).get(other.id)).toEqual([]);
    expect(applyAiProposalGroup(state, proposals, library).state.notes.find(n => n.id === noteId)?.folderId).toBe(child.targetId);
    const snapshots = submit();
    for (const item of [created, filed, child])
      expect(() => planExternalApprovals(state, library, select(item), snapshots)).toThrow(ReviewConflict);
    const first = planExternalApprovals(state, library, select(root), snapshots);
    const applied = planExternalApprovals(first.notebook, library, select(filed, created, child), first.updates);
    expect(applied.notebook.notes.filter(n => n.folderId === child.targetId)).toHaveLength(2);
    expect(summarizeExternalReview(applied.updates[0].session)?.targets).toEqual([
      expect.objectContaining({ targetType: 'folder', createIn: 'foundation', ids: [other.id] }),
    ]);
    const saved = applied.updates.map(row => ({ ...row, session: restore(row.session) }));
    expect(() => planExternalApprovals(applied.notebook, library, select(child), saved, { action: 'undo', resolveUndo: true })).toThrow(ReviewConflict);
    const undone = planExternalApprovals(applied.notebook, library, select(root, child, filed, created), saved, { action: 'undo' });
    expect(undone.notebook.folders ?? []).toEqual(state.folders ?? []);
    expect(undone.notebook.notes).toEqual(state.notes);
  });

  it('preserves sibling order across target grouping and records the actual before and after versions', () => {
    const { state, add, proposals, submit } = stage();
    const a = add({ action: 'folder-create', fields: { name: '甲' } });
    const b = add({ action: 'folder-create', fields: { name: '乙' } });
    const rename = add({ action: 'folder-rename', folderId: a.targetId, fields: { name: '丙' } });
    const move = add({ action: 'folder-move', folderId: b.targetId, fields: { parentId: '', beforeFolderId: a.targetId } });
    expect(withProposalDependencies(proposals, [move])).toEqual(proposals);
    const snapshots = submit();
    const session = snapshots[0].session;
    const selection = reviewSelection(groupReviewBatches([{ ...session, review: summarizeExternalReview(session) }]).flat());
    expect(selection).toEqual(select(a, rename, b, move));
    const applied = planExternalApprovals(state, library, selection, snapshots);
    expect(orderedFolders(applied.notebook, 'research', null).map(f => f.name)).toEqual(['乙', '丙']);
    expect(applied.updates[0].session.externalReview?.events?.slice(-2)).toMatchObject([
      { proposalId: rename.id, before: { name: '甲' }, after: { name: '丙' } },
      { proposalId: move.id, before: { order: 1 }, after: { order: 0, parentId: '' } },
    ]);
    const undone = planExternalApprovals(applied.notebook, library, selection, applied.updates, { action: 'undo' });
    expect(undone.notebook.folders ?? []).toEqual(state.folders ?? []);
  });

  it('keeps skipped or conflicting folder creations out of the safe subset, including ID collisions', () => {
    const { state, add, proposals, submit } = stage();
    const root = add({ action: 'folder-create', fields: { name: '待审' } });
    const filed = add({ action: 'note-update', noteId, fields: { folderId: root.targetId } });
    const other = add({ action: 'folder-create', fields: { name: '理论', library: 'foundation' } });
    const snapshots = submit();
    const concurrent = { ...state, folders: [{ id: root.targetId, library: 'research' as const, name: '手动', order: 0, parentId: null }] };
    expect(() => planExternalApprovals(concurrent, library, select(filed), snapshots, { action: 'resolve' })).toThrow(ReviewConflict);
    try {
      planExternalApprovals(concurrent, library, select(...proposals), snapshots);
      expect.fail('A conflicting creation must block filing');
    } catch (error) {
      expect(error).toBeInstanceOf(ReviewConflict);
      expect((error as ReviewConflict).safe).toEqual(select(other));
    }
  });

  it('promotes direct children only and prevents forced deletion when membership changed', () => {
    const folders: ResearchFolder[] = [
      { id: noteId, library: 'research', name: '原目录', parentId: null, order: 0 },
      { id: 'child', library: 'research', name: '子目录', parentId: noteId, order: 0 },
    ];
    const state = { ...createNotebookFixture(), folders };
    state.notes.find(n => n.id === noteId)!.folderId = noteId;
    const { add, submit } = stage(state);
    const remove = add({ action: 'folder-delete', folderId: noteId });
    const snapshots = submit(), selected = select(remove);
    const concurrent = structuredClone(state);
    concurrent.notes.find(n => n.id === 'fixture-conditions')!.folderId = noteId;
    expect(() => planExternalApprovals(concurrent, library, selected, snapshots, { action: 'resolve' })).toThrow(ReviewConflict);
    const applied = planExternalApprovals(state, library, selected, snapshots);
    expect(applied.notebook.folders).toMatchObject([{ id: 'child', parentId: null }]);
    expect(applied.notebook.notes.find(n => n.id === noteId)?.folderId).toBeUndefined();
    expect(applied.updates[0].session.externalReview?.events?.[0]).toMatchObject({ before: { name: '原目录' }, after: {} });
    const undone = planExternalApprovals(applied.notebook, library, selected, applied.updates, { action: 'undo' });
    expect(undone.notebook.folders).toEqual(folders);
    expect(undone.notebook.notes).toEqual(state.notes);
  });

  it('orders a prior change of note partition before deleting its former folder', () => {
    const state = createNotebookFixture();
    state.folders = [{ id: 'old', library: 'research', name: '已整理', parentId: null, order: 0 }];
    state.notes.find(n => n.id === noteId)!.folderId = 'old';
    const { add, proposals, submit } = stage(state);
    const transfer = add({ action: 'note-update', noteId, fields: { library: 'foundation' } });
    const remove = add({ action: 'folder-delete', folderId: 'old' });
    expect(proposalDependencies(proposals).get(remove.id)).toEqual([transfer.id]);
    const snapshots = submit(), selected = select(remove, transfer);
    expect(() => planExternalApprovals(state, library, select(remove), snapshots)).toThrow(ReviewConflict);
    const applied = planExternalApprovals(state, library, selected, snapshots);
    expect(applied.notebook.notes.find(n => n.id === noteId)?.library).toEqual('foundation');
    expect(applied.notebook.folders ?? []).toEqual([]);
    const undone = planExternalApprovals(applied.notebook, library, selected, applied.updates, { action: 'undo' });
    expect(undone.notebook.folders).toEqual(state.folders);
    expect(undone.notebook.notes).toEqual(state.notes);
  });

  it('uses the promoted placement as the baseline when filing a note after a deletion', () => {
    const state = createNotebookFixture();
    state.folders = [{ id: 'old', library: 'research', name: '旧目录', parentId: null, order: 0 },
      { id: 'new', library: 'research', name: '新目录', parentId: null, order: 1 }];
    state.notes.find(n => n.id === noteId)!.folderId = 'old';
    const { add, proposals, submit } = stage(state);
    const remove = add({ action: 'folder-delete', folderId: 'old' });
    const transfer = add({ action: 'note-update', noteId, fields: { folderId: 'new' } });
    expect(proposalDependencies(proposals).get(transfer.id)).toEqual([remove.id]);
    expect(applyAiProposalGroup(state, proposals, library).state.notes.find(n => n.id === noteId)?.folderId).toBe('new');
    const selected = select(transfer, remove);
    const applied = planExternalApprovals(state, library, selected, submit());
    expect(applied.notebook.notes.find(n => n.id === noteId)?.folderId).toBe('new');
    const undone = planExternalApprovals(applied.notebook, library, selected, applied.updates, { action: 'undo' });
    expect(undone.notebook.folders).toEqual(state.folders);
    expect(undone.notebook.notes).toEqual(state.notes);
  });
});
