import { describe, expect, it } from 'vitest';
import { createResearchNote, type ResearchNotebookState } from '../domain/researchNotebook.ts';
import { orderedFolders, renameFolder } from '../domain/researchFolders.ts';
import { createNotebookFixture } from '../domain/testUtils/notebook.ts';
import { createNativeProposal, applyNativeProposal } from './nativeProposals.ts';
import { restoreNativeEffects, runNativeEdit } from './nativeEdits.ts';
import { createAiSession, restoreAiSessionSnapshot } from './session.ts';

function fixture(): ResearchNotebookState {
  return { ...createNotebookFixture(), folders: [
    { id: 'theory', library: 'foundation', name: '基础', parentId: null, order: 0 },
    { id: 'a', library: 'research', name: '甲', parentId: null, order: 0 },
    { id: 'b', library: 'research', name: '乙', parentId: null, order: 1 },
    { id: 'c', library: 'research', name: '丙', parentId: 'a', order: 0 },
    { id: 'd', library: 'research', name: '丁', parentId: 'c', order: 0 },
  ], notes: [
    { ...createResearchNote('基础笔记'), id: 'other', library: 'foundation' },
    { ...createResearchNote('正文不会写入目录建议'), id: 'note', folderId: 'a' },
    { ...createResearchNote('未归档'), id: 'unfiled' },
    { ...createResearchNote('孙目录'), id: 'nested', folderId: 'd' },
  ] };
}
const remove = { action: 'folder-delete', folderId: 'a' };

function approve(input: unknown) {
  const state = fixture(), proposal = createNativeProposal(state, 'lib', input);
  expect(proposal.target).toBe('folder');
  const draft = { ...createAiSession('lib'), proposals: [proposal] };
  expect(restoreAiSessionSnapshot('lib', draft)).toEqual(draft);
  const { state: next, change } = applyNativeProposal(state, proposal, 'lib');
  const session = { ...draft, changes: [change], appliedIds: [proposal.id] };
  expect(restoreAiSessionSnapshot('lib', JSON.parse(JSON.stringify(session)))).toEqual(session);
  expect(restoreNativeEffects(next, change.effects)).toEqual(state);
  return { state, proposal, next, change, session };
}

describe('native folder review and recovery', () => {
  it('freezes generated IDs and sibling order, including when other sections change', () => {
    const { state, proposal, next } = approve({ action: 'folder-create', fields: { name: ' 新建 ', beforeFolderId: 'b' } });
    expect(proposal.edit.fields).toEqual({ name: '新建', library: 'research', parentId: '', beforeFolderId: 'b' });
    expect(orderedFolders(next, 'research', null).map(item => item.id)).toEqual(['a', proposal.targetId, 'b']);
    expect(runNativeEdit(state, proposal.edit)).toEqual(next);
    const changed = renameFolder(state, 'foundation', 'theory', '修改');
    expect(runNativeEdit(changed, proposal.edit).folders?.at(-1)?.id).toBe(proposal.targetId);
    expect(() => runNativeEdit(renameFolder(state, 'research', 'b', '修改'), proposal.edit)).toThrow(/已变化/);
  });

  it('renames and moves folders, preserving lower levels and note identities', () => {
    const renamed = approve({ action: 'folder-rename', folderId: 'a', fields: { name: '已重命名' } });
    expect(renamed.next.folders?.find(item => item.id === 'a')?.name).toBe('已重命名');
    const { state, next } = approve({ action: 'folder-move', folderId: 'c', fields: { parentId: '', beforeFolderId: 'a' } });
    expect(orderedFolders(next, 'research', null).map(item => item.id)).toEqual(['c', 'a', 'b']);
    expect(next.folders?.find(item => item.id === 'd')?.parentId).toBe('c');
    expect(next.notes).toBe(state.notes);
  });

  it('lifts only direct children and retains subsequent text edits through undo', () => {
    const { state, next, change, session } = approve(remove);
    expect(next.folders?.find(item => item.id === 'c')?.parentId).toBeNull();
    expect(next.folders?.find(item => item.id === 'd')?.parentId).toBe('c');
    expect(next.notes.map(note => note.folderId)).toEqual([undefined, undefined, undefined, 'd']);
    expect(JSON.stringify(session)).not.toContain('正文不会写入目录建议');
    next.notes[1] = { ...next.notes[1], blocks: [{ id: 'new', type: 'paragraph', text: '审批后新写的正文' }] };
    const restored = restoreNativeEffects(next, change.effects);
    expect(restored.notes[1]).toEqual({ ...state.notes[1], blocks: next.notes[1].blocks });
    next.notes[1].folderId = 'b';
    expect(() => restoreNativeEffects(next, change.effects)).toThrow(/变化/);
  });

  it('rejects unreviewed additions, invalid undo, cross-section parents, cycles, and extra fields', () => {
    const { state, proposal } = approve(remove);
    state.notes.push({ ...createResearchNote(), folderId: 'a' });
    expect(() => applyNativeProposal(state, proposal, 'lib')).toThrow(/已变化/);
    const created = approve({ action: 'folder-create', fields: { name: '新建', library: 'foundation', parentId: 'theory' } });
    created.next.notes.push({ ...createResearchNote(), library: 'foundation', folderId: created.proposal.targetId });
    expect(() => restoreNativeEffects(created.next, created.change.effects)).toThrow(/撤回/);
    for (const input of [
      { action: 'folder-create', folderId: 'b', fields: { name: '新建' } },
      { action: 'folder-rename', folderId: 'a', fields: { name: '乙' } },
      { action: 'folder-move', folderId: 'a', fields: { parentId: 'd' } },
      { action: 'folder-move', folderId: 'a', fields: { parentId: 'theory' } },
      { action: 'folder-move', folderId: 'a', fields: { parentId: '', beforeFolderId: 'c' } },
      { action: 'folder-move', folderId: 'a', fields: {} },
      { ...remove, fields: { name: '非法' } }, { ...remove, folderBaseline: '{}' },
    ]) expect(() => createNativeProposal(state, 'lib', input)).toThrow();
  });

  it('rejects tampered replay data and forged folder or note effects', () => {
    const { session } = approve(remove);
    const copy = structuredClone(session);
    copy.proposals[0].edit.folderBaseline = '{}';
    expect(restoreAiSessionSnapshot('lib', copy)).toBeNull();
    for (const collection of ['folders', 'notes']) {
      const tampered = structuredClone(session);
      const effect = tampered.changes[0].effects.find(item => item.collection === collection && item.after)!;
      Object.assign(effect.after!, { name: '未授权修改' });
      expect(restoreAiSessionSnapshot('lib', tampered)).toBeNull();
    }
    session.changes[0].effects.pop();
    expect(restoreAiSessionSnapshot('lib', session)).toBeNull();
  });
});
