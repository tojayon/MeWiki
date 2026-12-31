import { createFolder, moveNotes, orderedNotes } from "./researchFolders.ts";
import { matchesResearchTag, normalizeResearchTags } from "./researchTags.ts";
import type { ResearchNotebookState } from "./researchNotebook.ts";
import { type ResearchNoteLibrary } from "./researchNoteLibraries.ts";

export function folderImportRows(state: ResearchNotebookState, library: ResearchNoteLibrary, tag: string) {
  return orderedNotes(state, library, null).flatMap(note => {
    const paths = normalizeResearchTags(note.tags).filter(path => matchesResearchTag(path, tag));
    return paths.length ? [{ note, paths }] : [];
  });
}

// Re-check each assignment against the current, unfiled notes before committing the preview.
export function fileNotesByTag(state: ResearchNotebookState, library: ResearchNoteLibrary, tag: string, choices: Map<string, string>) {
  const groups = new Map<string, string[]>();
  for (const { note, paths } of folderImportRows(state, library, tag)) {
    const path = choices.get(note.id);
    if (path && paths.includes(path)) {
      const ids = groups.get(path) ?? [];
      ids.push(note.id);
      groups.set(path, ids);
    }
  }
  if ([...groups.values()].reduce((count, ids) => count + ids.length, 0) !== choices.size)
    throw new Error("笔记或标签已变化，请重新预览。");
  let next = state;
  for (const [path, ids] of groups) {
    let parent: string | null = null;
    for (const name of path.split("/")) {
      const existing = next.folders?.find(f => f.library === library && f.parentId === parent &&
        f.name.normalize().toLowerCase() === name.normalize().toLowerCase());
      if (existing) parent = existing.id;
      else {
        const result = createFolder(next, library, parent, name);
        next = result.state;
        parent = result.folder.id;
      }
    }
    next = moveNotes(next, library, ids, parent);
  }
  return next;
}
