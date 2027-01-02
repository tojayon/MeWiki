import type { ResearchFolder } from '../domain/researchFolders.ts';
import type { ResearchNote, ResearchNotebookState } from '../domain/researchNotebook.ts';
import { getNoteLibrary } from '../domain/researchNoteLibraries.ts';
import { isMeWikiManualNote } from '../domain/meWikiManual.ts';
import type { AiToolContext } from './tools.ts';

export function canManageFolders(ctx: AiToolContext) {
  return !ctx.selection && !ctx.editTask && !ctx.support?.references.some(ref => ref.kind === 'block') &&
    (ctx.support?.scope === 'library' || !!ctx.allNoteFolders) &&
    ctx.state.notes.every(note => isMeWikiManualNote(note) || ctx.noteIds.has(note.id));
}

/** A referenced note reveals its ancestry, never siblings, descendants or other roots. */
export function readableNoteFolders(ctx: AiToolContext) {
  const folders = new Map((ctx.state.folders ?? []).map(folder => [folder.id, folder]));
  if (canManageFolders(ctx)) return folders;
  const permitted = new Map<string, ResearchFolder>();
  for (const note of ctx.state.notes) {
    if (!ctx.noteIds.has(note.id) || !note.folderId || isMeWikiManualNote(note)) continue;
    let folder = folders.get(note.folderId);
    while (folder && folder.library === getNoteLibrary(note) && !permitted.has(folder.id)) {
      permitted.set(folder.id, folder);
      folder = folder.parentId ? folders.get(folder.parentId) : undefined;
    }
  }
  return permitted;
}

export function noteFolderPath(folders: ReadonlyMap<string, ResearchFolder>, id: string): string {
  const names = [];
  let folder = folders.get(id);
  while (folder && names.length < folders.size) {
    names.push(folder.name);
    folder = folder.parentId ? folders.get(folder.parentId) : undefined;
  }
  return names.reverse().join(' / ');
}

export function noteFolderInfo(folders: ReadonlyMap<string, ResearchFolder>, note: ResearchNote) {
  if (!note.folderId || folders.get(note.folderId)?.library !== getNoteLibrary(note)) return {};
  return { folderId: note.folderId, folderPath: noteFolderPath(folders, note.folderId).slice(0, 1000) };
}

/** Repeat on approval and undo. The destination may have been deleted after staging. */
export function validateNoteFolder(state: ResearchNotebookState, note: ResearchNote) {
  if (note.folderId && !state.folders?.some(folder => folder.id === note.folderId && folder.library === getNoteLibrary(note)))
    throw new Error('目标目录不存在或不在笔记所属分区，请重新选择目录。');
}
