import { isMeWikiManualNote } from "./meWikiManual.ts";
import { getNoteLibrary, type ResearchNoteLibrary } from "./researchNoteLibraries.ts";
import type { ResearchNotebookState } from "./researchNotebook.ts";

export interface ResearchFolder {
  id: string;
  library: ResearchNoteLibrary;
  parentId: string | null;
  name: string;
  order: number;
}

const nameKey = (name: string) => name.normalize().toLowerCase();
const reserved = new Set(["未归档", "unfiled"]);
const separators = /[\\/\r\n]/;

/** Unranked items follow the manually sorted ones, preserving their original array order. */
export function compareFolderOrder(a: { order?: number }, b: { order?: number }) {
  if (a.order === b.order) return 0;
  return (a.order ?? Infinity) - (b.order ?? Infinity);
}

/** Recover malformed trees during normalization. The strict file reader separately rejects repairs. */
export function normalizeResearchFolders(value: unknown): ResearchFolder[] {
  if (!Array.isArray(value)) return [];
  const index = new Map<string, ResearchFolder>();
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const { id, library, parentId, name, order } = item;
    if (typeof id !== "string" || !id.trim() || index.has(id) ||
        (library !== "foundation" && library !== "research") ||
        typeof name !== "string" || !name.trim() || separators.test(name)) continue;
    index.set(id, {
      id, library, name: name.trim(),
      parentId: typeof parentId === "string" ? parentId : null,
      order: Number.isSafeInteger(order) && order >= 0 ? order : 0,
    });
  }
  // Iterative traversal also handles deeply nested imports without exhausting the call stack.
  const done = new Set<string>();
  for (const folder of index.values()) {
    if (done.has(folder.id)) continue;
    const path = new Set<string>();
    let current = folder;
    while (!done.has(current.id)) {
      path.add(current.id);
      const parent = current.parentId === null ? undefined : index.get(current.parentId);
      if (!parent || parent.library !== current.library || path.has(parent.id)) {
        current.parentId = null;
        break;
      }
      current = parent;
    }
    for (const id of path) done.add(id);
  }
  // A repair or a merge can bring previously distinct siblings under the same parent.
  const names = new Map<string, Map<string, number>>();
  for (const folder of index.values()) {
    const key = folder.library + "/" + (folder.parentId ?? "");
    const used = names.get(key) ?? new Map<string, number>();
    const base = nameKey(folder.name);
    if (used.has(base) || (folder.parentId === null && reserved.has(base))) {
      let suffix = used.get(base) ?? 2;
      while (used.has(base + " (" + suffix + ")")) suffix++;
      folder.name += " (" + suffix + ")";
      used.set(base, suffix + 1);
    }
    used.set(nameKey(folder.name), 2);
    names.set(key, used);
  }
  return [...index.values()];
}

export function orderedFolders(state: ResearchNotebookState, library: ResearchNoteLibrary, parentId: string | null) {
  return (state.folders ?? []).filter(folder => folder.library === library && folder.parentId === parentId).sort(compareFolderOrder);
}

export function orderedNotes(state: ResearchNotebookState, library: ResearchNoteLibrary, folderId: string | null) {
  return state.notes.filter(note => getNoteLibrary(note) === library && !isMeWikiManualNote(note) &&
    (note.folderId ?? null) === folderId).sort(compareFolderOrder);
}

function requireFolder(state: ResearchNotebookState, library: ResearchNoteLibrary, id: string) {
  const folder = state.folders?.find(item => item.id === id && item.library === library);
  if (!folder) throw new Error("此目录已不存在或不在当前分区。");
  return folder;
}

function checkName(input: string, parentId: string | null, siblings: ResearchFolder[], exceptId?: string) {
  const name = input.trim();
  if (!name) throw new Error("请输入目录名称。");
  if (separators.test(input)) throw new Error("目录名称不能包含斜杠、反斜杠或换行。");
  const key = nameKey(name);
  if (parentId === null && reserved.has(key)) throw new Error("此名称已用于未归档笔记，请换一个名称。");
  if (siblings.some(item => item.id !== exceptId && nameKey(item.name) === key)) {
    throw new Error("同级已有此目录，请换一个名称。");
  }
  return name;
}

export function createFolder(
  state: ResearchNotebookState, library: ResearchNoteLibrary, parentId: string | null, name: string,
): { state: ResearchNotebookState; folder: ResearchFolder } {
  if (parentId !== null) requireFolder(state, library, parentId);
  const siblings = orderedFolders(state, library, parentId);
  const label = checkName(name, parentId, siblings);
  const folder: ResearchFolder = {
    id: globalThis.crypto?.randomUUID?.() ?? "folder-" + Date.now() + "-" + Math.random().toString(36).slice(2),
    library, parentId, name: label, order: Math.min((siblings.at(-1)?.order ?? -1) + 1, Number.MAX_SAFE_INTEGER),
  };
  return { state: { ...state, folders: [...(state.folders ?? []), folder] }, folder };
}

export function renameFolder(
  state: ResearchNotebookState, library: ResearchNoteLibrary, id: string, name: string,
): ResearchNotebookState {
  const folder = requireFolder(state, library, id);
  const label = checkName(name, folder.parentId, orderedFolders(state, library, folder.parentId), id);
  if (label === folder.name) return state;
  return { ...state, folders: state.folders!.map(item => item === folder ? { ...item, name: label } : item) };
}

/** Keep the backing arrays in place. Only assign ranks to affected items in the destination. */
function insertRanks<T extends { id: string; order?: number }>(target: T[], moving: T[], beforeId?: string) {
  const ids = new Set(moving.map(item => item.id));
  const ranks = new Map<string, number>();
  if (beforeId !== undefined && !target.some(item => item.id === beforeId)) {
    throw new Error("目标位置已改变，请重新选择。");
  }
  if (beforeId !== undefined && ids.has(beforeId)) return ranks;
  const other = target.filter(item => !ids.has(item.id));
  const at = beforeId === undefined ? other.length : other.findIndex(item => item.id === beforeId);
  const result = [...other.slice(0, at), ...moving, ...other.slice(at)];
  if (result.length === target.length && result.every((item, i) => item === target[i])) return ranks;
  result.forEach((item, order) => {
    if (ids.has(item.id) || item.order !== order) ranks.set(item.id, order);
  });
  return ranks;
}

function placeFolders(state: ResearchNotebookState, parentId: string | null, ranks: Map<string, number>) {
  return state.folders!.map(item => {
    const order = ranks.get(item.id);
    return order === undefined ? item : { ...item, parentId, order };
  });
}

export function moveFolder(
  state: ResearchNotebookState, library: ResearchNoteLibrary, id: string, parentId: string | null, beforeId?: string,
): ResearchNotebookState {
  const moving = requireFolder(state, library, id);
  const parents = new Map(state.folders!.filter(item => item.library === library).map(item => [item.id, item.parentId]));
  const seen = new Set([id]);
  for (let cursor = parentId; cursor !== null; cursor = parents.get(cursor)!) {
    if (!parents.has(cursor)) throw new Error("此目录已不存在或不在当前分区。");
    if (seen.has(cursor)) throw new Error("不能将目录移入自身或其子目录。");
    seen.add(cursor);
  }
  const siblings = orderedFolders(state, library, parentId);
  checkName(moving.name, parentId, siblings, id);
  const ranks = insertRanks(siblings, [moving], beforeId);
  return ranks.size ? { ...state, folders: placeFolders(state, parentId, ranks) } : state;
}

export function moveNotes(
  state: ResearchNotebookState, library: ResearchNoteLibrary, ids: string[], folderId: string | null, beforeId?: string,
): ResearchNotebookState {
  if (!ids.length) throw new Error("请选择要移动的笔记。");
  if (folderId !== null) requireFolder(state, library, folderId);
  const notes = new Map(state.notes.map(note => [note.id, note]));
  const moving = [...new Set(ids)].map(id => {
    const note = notes.get(id);
    if (!note || getNoteLibrary(note) !== library || isMeWikiManualNote(note)) {
      throw new Error("部分笔记已不存在或不属于当前分区。");
    }
    return note;
  });
  const ranks = insertRanks(orderedNotes(state, library, folderId), moving, beforeId);
  if (!ranks.size) return state;
  return { ...state, notes: state.notes.map(note => {
    const order = ranks.get(note.id);
    if (order === undefined) return note;
    const updated = { ...note, order };
    if (folderId === null) delete updated.folderId;
    else updated.folderId = folderId;
    return updated;
  }) };
}

export function deleteFolder(
  state: ResearchNotebookState, library: ResearchNoteLibrary, id: string,
): ResearchNotebookState {
  const { parentId } = requireFolder(state, library, id);
  const siblings = orderedFolders(state, library, parentId);
  const children = orderedFolders(state, library, id);
  const taken = new Set(siblings.filter(item => item.id !== id).map(item => nameKey(item.name)));
  for (const child of children) {
    const name = nameKey(child.name);
    if (taken.has(name) || (parentId === null && reserved.has(name))) {
      throw new Error("移至上一级后目录名称会冲突，请先重命名。");
    }
  }
  const ranks = insertRanks(siblings, children, id);
  const folders = placeFolders(state, parentId, ranks).filter(item => item.id !== id);
  const noteIds = orderedNotes(state, library, id).map(note => note.id);
  const next = noteIds.length ? moveNotes(state, library, noteIds, parentId) : state;
  return { ...next, folders };
}
