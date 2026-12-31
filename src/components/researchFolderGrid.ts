import { compareFolderOrder, type ResearchFolder } from "../domain/researchFolders.ts";
import type { ResearchNoteLibrary } from "../domain/researchNoteLibraries.ts";
import type { ResearchChoice } from "./researchChoices.ts";

export interface FolderBranch {
  id: string;
  path: string;
  name: string;
  parentId: string | null;
  children: FolderBranch[];
  items: ResearchChoice[];
}

export function folderGrid(folders: ResearchFolder[] = [], library: ResearchNoteLibrary, choices: ResearchChoice[], filtering: boolean, unfiled: string) {
  const byId = new Map<string, FolderBranch>();
  const roots: FolderBranch[] = [];
  for (const folder of folders.filter(f => f.library === library).sort(compareFolderOrder))
    byId.set(folder.id, { ...folder, children: [], items: [], path: "" });
  for (const branch of byId.values()) {
    const parent = branch.parentId && byId.get(branch.parentId);
    (parent ? parent.children : roots).push(branch);
  }
  const inbox: FolderBranch = { id: "", parentId: null, name: unfiled, path: unfiled, children: [], items: [] };
  roots.push(inbox);
  byId.set("", inbox);
  for (const choice of choices) (byId.get(choice.note?.folderId ?? "") ?? inbox).items.push(choice);
  const ordered: FolderBranch[] = [];
  const visit = (branch: FolderBranch, path = ""): boolean => {
    branch.path = path + branch.name;
    ordered.push(branch);
    branch.items.sort((a,b) => compareFolderOrder(a.note!, b.note!));
    const visible = branch.children.filter(child => visit(child, branch.path + "/"));
    if (filtering) branch.children = visible;
    return !filtering || branch.items.length > 0 || visible.length > 0;
  };
  const visible = roots.filter(branch => visit(branch));
  const ancestors = (id: string) => {
    const result: string[] = [];
    let branch = byId.get(id);
    while (branch) {
      result.push(branch.id);
      branch = branch.parentId ? byId.get(branch.parentId) : undefined;
    }
    return result;
  };
  return { byId, visible, ordered, ancestors };
}

export type FolderTarget = { folder: string } | { notes: string[] };
export type FolderDialog = {
  action: "menu" | "create" | "rename" | "delete" | "move" | "import";
  target: FolderTarget;
  trigger: HTMLButtonElement;
};
export type FolderGrid = ReturnType<typeof folderGrid>;
