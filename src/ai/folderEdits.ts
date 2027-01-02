import { createFolder, deleteFolder, moveFolder, normalizeResearchFolders, renameFolder, type ResearchFolder } from '../domain/researchFolders.ts';
import { isMeWikiManualNote } from '../domain/meWikiManual.ts';
import { getNoteLibrary, type ResearchNoteLibrary } from '../domain/researchNoteLibraries.ts';
import type { ResearchNote, ResearchNotebookState } from '../domain/researchNotebook.ts';
import type { AiNativeEdit, AiNativeEffect } from './nativeEdits.ts';
import { AI_SNAPSHOT_CHAR_LIMIT } from './limits.ts';

interface Placement {
  id: string;
  library: ResearchNoteLibrary;
  folderId: string | null;
  order: number | null;
}
export type FolderEffect =
  | { collection: 'folders'; id: string; before: ResearchFolder | null; after: ResearchFolder | null; index: number }
  | { collection: 'notes'; placement: true; id: string; before: Placement; after: Placement; index: number };

const folderInfo = ({ id, library, name, parentId, order }: ResearchFolder) => ({ id, library, name, parentId, order });
const placement = (note: ResearchNote): Placement => ({
  id: note.id, library: getNoteLibrary(note), folderId: note.folderId ?? null, order: note.order ?? null,
});
const sameFolder = (a: ResearchFolder, b: ResearchFolder) => a.id === b.id && a.library === b.library &&
  a.name === b.name && a.parentId === b.parentId && a.order === b.order;
const samePlacement = (a: Placement, b: Placement) => a.id === b.id && a.library === b.library && a.folderId === b.folderId && a.order === b.order;
const unavailable = '此目录已不存在或不在当前分区。';
const invalidUndo = '目标内容或关联内容已变化，无法安全撤回。';

/** Keep ancestors and affected sibling lists. Deletion also changes the destinations of direct members. */
export function folderBaseline(state: ResearchNotebookState, edit: AiNativeEdit): string {
  const items = state.folders ?? [];
  const index = new Map(items.map(folder => [folder.id, folder]));
  const target = edit.folderId ? index.get(edit.folderId) : undefined;
  if (edit.action !== 'folder-create' && !target) throw new Error(unavailable);
  const library = target?.library ?? edit.fields.library;
  if (library !== 'research' && library !== 'foundation') throw new Error(unavailable);
  const parents = new Set<string | null>();
  if (target) parents.add(target.parentId);
  if (edit.action === 'folder-create' || edit.action === 'folder-move') parents.add(edit.fields.parentId as string || null);
  const deleting = edit.action === 'folder-delete';
  if (deleting) parents.add(target!.id);
  const ancestors = new Set<string>();
  for (const parent of parents) {
    for (let id = parent; id !== null && !ancestors.has(id);) {
      const entry = index.get(id);
      if (!entry || entry.library !== library) throw new Error(unavailable);
      ancestors.add(id);
      id = entry.parentId;
    }
  }
  const folders = items.filter(item => item.library === library && (parents.has(item.parentId) || ancestors.has(item.id))).map(folderInfo);
  const notes = deleting ? state.notes.filter(note => !isMeWikiManualNote(note) && getNoteLibrary(note) === library &&
    parents.has(note.folderId ?? null)).map(placement) : [];
  const encoded = JSON.stringify({ library, folders, notes });
  if (encoded.length > AI_SNAPSHOT_CHAR_LIMIT) throw new Error('内容过多，无法保存修改记录。');
  return encoded;
}

export function runFolderEdit(state: ResearchNotebookState, edit: AiNativeEdit): ResearchNotebookState {
  if (folderBaseline(state, edit) !== edit.folderBaseline) throw new Error('目录结构或笔记归属已变化，请重新生成建议。');
  const { name, parentId, beforeFolderId } = edit.fields as { name: string; parentId?: string; beforeFolderId?: string };
  if (edit.action === 'folder-create') {
    const library = edit.fields.library as ResearchNoteLibrary;
    if (!edit.generatedId || state.folders?.some(item => item.id === edit.generatedId)) throw new Error('相同编号的目录已存在，无法新建。');
    const { folder } = createFolder(state, library, parentId || null, name);
    const next = { ...state, folders: [...state.folders ?? [], { ...folder, id: edit.generatedId }] };
    return beforeFolderId ? moveFolder(next, library, edit.generatedId, parentId || null, beforeFolderId) : next;
  }
  const folder = state.folders?.find(item => item.id === edit.folderId);
  if (!folder) throw new Error(unavailable);
  if (edit.action === 'folder-rename') return renameFolder(state, folder.library, folder.id, name);
  if (edit.action === 'folder-move') return moveFolder(state, folder.library, folder.id, parentId || null, beforeFolderId);
  if (edit.action === 'folder-delete') return deleteFolder(state, folder.library, folder.id);
  throw new Error('AI 建议目标无效。');
}

/** A folder operation never owns a note body, even when deletion reranks many notes. */
export function folderEffects(before: ResearchNotebookState, after: ResearchNotebookState): FolderEffect[] {
  const effects: FolderEffect[] = [];
  const remaining = new Map((after.folders ?? []).map(folder => [folder.id, folder]));
  before.folders?.forEach((folder, index) => {
    const next = remaining.get(folder.id);
    remaining.delete(folder.id);
    if (!next || !sameFolder(folder, next)) effects.push({
      collection: 'folders', id: folder.id, index, before: folderInfo(folder), after: next ? folderInfo(next) : null,
    });
  });
  for (const folder of remaining.values()) effects.push({ collection: 'folders', id: folder.id, index: 0, before: null, after: folderInfo(folder) });
  if (before.notes !== after.notes) before.notes.forEach((note, index) => {
    if (note === after.notes[index]) return;
    const prior = placement(note), current = placement(after.notes[index]);
    if (!samePlacement(prior, current)) effects.push({ collection: 'notes', placement: true, id: note.id, index, before: prior, after: current });
  });
  if (effects.length > 1000 || effects.some(effect => effect.index > 10000)) throw new Error('内容过多，无法保存修改记录。');
  return effects;
}

function validateTree(folders: ResearchFolder[], notes: ResearchNote[]) {
  const normalized = normalizeResearchFolders(folders);
  if (normalized.length !== folders.length || normalized.some((item, i) => !sameFolder(item, folders[i]))) throw new Error(invalidUndo);
  const libraries = new Map(folders.map(item => [item.id, item.library]));
  if (notes.some(note => note.folderId && libraries.get(note.folderId) !== getNoteLibrary(note))) throw new Error(invalidUndo);
}

/** Reconstruct only the reviewed placements so recovery can verify every stored effect. */
export function replayStoredFolderEdit(edit: AiNativeEdit): FolderEffect[] {
  if (typeof edit.folderBaseline !== 'string' || edit.folderBaseline.length > AI_SNAPSHOT_CHAR_LIMIT) throw new Error(invalidUndo);
  const data: { folders: ResearchFolder[]; notes: Placement[] } = JSON.parse(edit.folderBaseline);
  const notes = data.notes.map(({ id, library, folderId, order }) => {
    if (!id.trim() || isMeWikiManualNote({ id }) || (order !== null && (!Number.isSafeInteger(order) || order < 0))) throw new Error(invalidUndo);
    return { id, library, folderId: folderId ?? undefined, order: order ?? undefined, title: '', blocks: [], createdAt: '', updatedAt: '' };
  });
  if (new Set(notes.map(note => note.id)).size !== notes.length) throw new Error(invalidUndo);
  validateTree(data.folders, notes);
  const state: ResearchNotebookState = { version: 8, open: false, view: 'notes', activeNoteId: '', activeSymbolId: '', symbols: [], folders: data.folders, notes };
  return folderEffects(state, runFolderEdit(state, edit));
}

export function restoreFolderEffects(state: ResearchNotebookState, effects: AiNativeEffect[]): ResearchNotebookState {
  const folders = new Map((state.folders ?? []).map(item => [item.id, item]));
  const notes = new Map(state.notes.map(item => [item.id, item]));
  const insertions: { index: number; folder: ResearchFolder }[] = [];
  for (const effect of effects) {
    if (effect.collection === 'folders') {
      const current = folders.get(effect.id);
      if (effect.after ? !current || !sameFolder(effect.after, current) : current) throw new Error(invalidUndo);
      if (!effect.before) folders.delete(effect.id);
      else if (!current) insertions.push({ index: effect.index, folder: folderInfo(effect.before) });
      else folders.set(effect.id, folderInfo(effect.before));
    } else if ('placement' in effect) {
      const note = notes.get(effect.id);
      if (!note || isMeWikiManualNote(note) || !samePlacement(placement(note), effect.after)) throw new Error(invalidUndo);
      const restored = { ...note };
      if (effect.before.folderId === null) delete restored.folderId;
      else restored.folderId = effect.before.folderId;
      if (effect.before.order === null) delete restored.order;
      else restored.order = effect.before.order;
      notes.set(note.id, restored);
    } else throw new Error(invalidUndo);
  }
  const restored = [...folders.values()];
  for (const entry of insertions) restored.splice(entry.index, 0, entry.folder);
  const result = { ...state, folders: restored, notes: [...notes.values()] };
  validateTree(restored, result.notes);
  return result;
}
