import { expect, it } from 'vitest';
import { createResearchNote, type ResearchNotebookState } from '../src/domain/researchNotebook.ts';
import { createFolder, moveNotes, renameFolder } from '../src/domain/researchFolders.ts';
import { assembleNotebook, notebookEntities } from './researchCloudNotebook.ts';
import { planCloudMerge } from './researchCloudMerge.ts';

const note = createResearchNote('测试');
const source: ResearchNotebookState = {
  version: 8, open: true, view: 'notes', activeNoteId: note.id, activeSymbolId: '', notes: [note], symbols: [],
};

it('syncs both trees as shared settings while keeping note positions on the notes', () => {
  const folder = createFolder(source, 'research', null, '项目');
  const empty = createFolder(folder.state, 'foundation', null, '理论');
  const organized = moveNotes(empty.state, 'research', [note.id], folder.folder.id);
  const original = notebookEntities(organized);
  const local = renameFolder(organized, 'research', folder.folder.id, '新名称');
  const remote = { ...organized, notes: [{ ...organized.notes[0], title: '新标题' }] };
  const plan = planCloudMerge(original, notebookEntities(local), notebookEntities(remote));
  expect(plan.conflicts).toEqual([]);
  expect(plan.push.map(item => item.type)).toEqual(['settings']);
  const restored = assembleNotebook(plan.merged, source);
  expect(restored.folders).toEqual(local.folders);
  expect(restored.notes).toEqual(remote.notes);
});

it('keeps independently created folders and their notes on the first sync', () => {
  const another = createResearchNote('另一篇');
  const local = createFolder(source, 'research', null, '设备甲');
  const remote = createFolder({ ...source, notes: [another] }, 'research', null, '设备乙');
  const plan = planCloudMerge([],
    notebookEntities(moveNotes(local.state, 'research', [note.id], local.folder.id)),
    notebookEntities(moveNotes(remote.state, 'research', [another.id], remote.folder.id)));
  expect(plan.conflicts).toEqual([]);
  expect(plan.push.map(item => item.type)).toEqual(['note', 'settings']);
  const restored = assembleNotebook(plan.merged, source);
  expect(restored.folders).toEqual([local.folder, remote.folder]);
  expect(restored.notes.map(n => n.folderId)).toEqual([local.folder.id, remote.folder.id]);
  expect(planCloudMerge(plan.merged, notebookEntities(restored), plan.merged)).toMatchObject({ conflicts: [], push: [], pull: 0 });
});

it('requires a conflict decision for competing renames, sibling collisions and other settings', () => {
  const a = createFolder(source, 'research', null, '旧名称');
  const left = renameFolder(a.state, 'research', a.folder.id, '名称甲');
  const right = renameFolder(a.state, 'research', a.folder.id, '名称乙');
  const collision = createFolder(a.state, 'research', null, '名称甲');
  for (const other of [right, collision.state, { ...a.state, modelLibraryVersion: 42 }]) {
    const plan = planCloudMerge(notebookEntities(a.state), notebookEntities(left), notebookEntities(other));
    expect(plan.conflicts).toMatchObject([{ type: 'settings', id: 'library' }]);
  }
});
