import { expect, it } from 'vitest';
import { createNotebookFixture } from './testUtils/notebook.ts';
import { createResearchNote } from './researchNotebook.ts';
import { createFolder, moveNotes, orderedNotes } from './researchFolders.ts';
import { fileNotesByTag, folderImportRows } from './researchFolderImport.ts';

it('previews only matching unfiled notes and reuses existing folders without changing tags or the other section', () => {
  const base = createNotebookFixture();
  base.notes = [
    { ...createResearchNote('A'), id: 'a', tags: ['主题/方法', '进度/完成'] },
    { ...createResearchNote('B'), id: 'b', tags: ['主题/方法'] },
    { ...createResearchNote('C'), id: 'c', tags: ['主题/方法'], library: 'foundation' },
    { ...createResearchNote('D'), id: 'd', tags: ['主题/方法'] },
  ];
  const {state, folder} = createFolder(base, 'research', null, '主题');
  const existing = moveNotes(state, 'research', ['d'], folder.id);
  expect(folderImportRows(existing,'research','').map(row => row.paths.length)).toEqual([2, 1]);
  expect(folderImportRows(existing,'research','主题').map(row => row.paths)).toEqual([['主题/方法'], ['主题/方法']]);
  const result = fileNotesByTag(existing, 'research', '主题', new Map([['a','主题/方法'], ['b','主题/方法']]));
  expect(result.folders).toHaveLength(2);
  const method = result.folders!.find(item => item.name === '方法')!;
  expect(method.parentId).toBe(folder.id);
  expect(orderedNotes(result,'research',method.id).map(n => n.id)).toEqual(['a','b']);
  expect(result.notes[0].tags).toBe(existing.notes[0].tags);
  expect(result.notes[2]).toBe(existing.notes[2]);
  expect(result.notes[3]).toBe(existing.notes[3]);
  expect(() => fileNotesByTag(result, 'research','',new Map([['a','进度/完成']]))).toThrow('重新预览');
});

it('does not create a partial tree if a later tag path is not a valid folder name', () => {
  const state = createNotebookFixture();
  state.notes = [{...createResearchNote('A'), id:'a', tags:['模型/一般']}, {...createResearchNote('B'), id:'b', tags:['未归档/冲突']}];
  const snapshot = JSON.stringify(state);
  expect(() => fileNotesByTag(state,'research','', new Map([['a','模型/一般'],['b','未归档/冲突']]))).toThrow('换一个名称');
  expect(JSON.stringify(state)).toBe(snapshot);
});
