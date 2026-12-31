import { describe, expect, it } from "vitest";
import { deferredNote, isDeferredNote } from "./researchNoteCatalog.ts";
import type { ResearchNote, ResearchNotebookState } from "./researchNotebook.ts";
import {
  createFolder, deleteFolder, moveFolder, moveNotes, normalizeResearchFolders,
  orderedFolders, orderedNotes, renameFolder, type ResearchFolder,
} from "./researchFolders.ts";

const note = (id: string, extra: Partial<ResearchNote> = {}): ResearchNote => ({
  id, title: id, createdAt: "2026-01-01", updatedAt: "2026-01-02",
  reviewStatus: "reviewed", tags: ["课题/控制", "验证"], basisNoteIds: ["basis"],
  blocks: [{ id: id + "-p", type: "paragraph", text: "内容" }], ...extra,
});
const folder = (id: string, parentId: string | null = null, order = 0): ResearchFolder => ({
  id, name: id, library: "research", parentId, order,
});
const initial = (): ResearchNotebookState => ({
  version: 8, open: true, view: "notes", activeNoteId: "a", activeSymbolId: "", symbols: [],
  notes: [note("a"), note("b"), note("c"), note("basis", { library: "foundation" }), note("mewiki-manual-index")],
  noteFilters: { query: "隐藏", status: "pending", tag: "其他" },
});
const ids = (list: { id: string }[]) => list.map(item => item.id);

describe("research folders", () => {
  it("preserves empty folders, scope and identity across a rename", () => {
    const root = createFolder(initial(), "research", null, "  课题  ");
    const child = createFolder(root.state, "research", root.folder.id, "课题");
    const other = createFolder(child.state, "foundation", null, "课题");
    const renamed = renameFolder(other.state, "research", root.folder.id, "实验");
    expect(root.folder.name).toBe("课题");
    expect(orderedFolders(renamed, "research", null)).toEqual([{ ...root.folder, name: "实验" }]);
    expect(orderedFolders(renamed, "research", root.folder.id)).toEqual([child.folder]);
    expect(orderedFolders(renamed, "foundation", null)).toEqual([other.folder]);
    expect(renamed.notes).toBe(root.state.notes);
    expect(renameFolder(renamed, "research", root.folder.id, " 实验 ")).toBe(renamed);
    expect(normalizeResearchFolders(renamed.folders)).toEqual(renamed.folders);
  });

  it("rejects invalid names and sibling collisions, allowing case-only changes", () => {
    const { state, folder: first } = createFolder(initial(), "research", null, "lab");
    for (const name of [" ", "Lab", " lab ", "A/B", "A\\B", "A\nB", "未归档", "unFILED"]) {
      expect(() => createFolder(state, "research", null, name)).toThrow();
    }
    expect(renameFolder(state, "research", first.id, "LAB").folders?.[0].name).toBe("LAB");
    const next = createFolder(state, "research", null, "work");
    expect(() => renameFolder(next.state, "research", first.id, "work")).toThrow();
    expect(() => createFolder(state, "foundation", first.id, "child")).toThrow();
  });

  it("moves ordered subtrees, rejecting cycles, collisions, cross-section and stale anchors", () => {
    const state = { ...initial(), folders: [
      folder("A"), folder("B"), folder("C", "A"), folder("D", "C"), { ...folder("E"), library: "foundation" as const },
    ] };
    const moved = moveFolder(state, "research", "C", null, "B");
    expect(ids(orderedFolders(moved, "research", null))).toEqual(["A", "C", "B"]);
    const first = moveFolder(moved, "research", "B", null, "A");
    expect(ids(orderedFolders(first, "research", null))).toEqual(["B", "A", "C"]);
    expect(ids(orderedFolders(first, "research", "C"))).toEqual(["D"]);
    expect(moveFolder(first, "research", "B", null, "A")).toBe(first);
    expect(moveFolder(first, "research", "A", null, "A")).toBe(first);
    const conflict = createFolder(state, "research", "B", "c");
    expect(() => moveFolder(conflict.state, "research", "C", "B")).toThrow();
    for (const target of ["A", "C", "D", "E", "stale"]) {
      expect(() => moveFolder(state, "research", "A", target)).toThrow();
    }
    expect(() => moveFolder(state, "research", "B", null, "D")).toThrow();
    expect(() => deleteFolder(state, "research", "E")).toThrow();
    expect(state.folders[2].parentId).toBe("A");
  });

  it("orders unfiled notes independently of backing array, with manual and other section excluded", () => {
    const state = initial();
    expect(ids(orderedNotes(state, "research", null))).toEqual(["a", "b", "c"]);
    const sorted = moveNotes(state, "research", ["c"], null, "a");
    expect(ids(orderedNotes(sorted, "research", null))).toEqual(["c", "a", "b"]);
    expect(ids(sorted.notes)).toEqual(ids(state.notes));
    expect(sorted.notes[0]).toEqual({ ...state.notes[0], order: sorted.notes[0].order });
    expect(sorted.notes[0].blocks).toBe(state.notes[0].blocks);
    expect(sorted.notes[3]).toBe(state.notes[3]);
    expect(sorted.notes[4]).toBe(state.notes[4]);
    expect(moveNotes(sorted, "research", ["c"], null, "a")).toBe(sorted);
    const added = { ...sorted, notes: [note("d"), ...sorted.notes] };
    expect(ids(orderedNotes(added, "research", null))).toEqual(["c", "a", "b", "d"]);
    const tied = { ...initial(), notes: [note("x"), note("y", { order: 2 }), note("z", { order: 2 })] };
    expect(ids(orderedNotes(tied, "research", null))).toEqual(["y", "z", "x"]);
  });

  it("moves a selection atomically in caller order and retains deferred note bodies", () => {
    const deferred = deferredNote({
      note: note("lazy"), dependencies: { formulas: [], embeds: [], links: [], hasResults: false },
    });
    const base = initial();
    const { state, folder: target } = createFolder({ ...base, notes: [...base.notes, deferred] }, "research", null, "归档");
    const placed = moveNotes(state, "research", ["lazy", "a"], target.id);
    const next = moveNotes(placed, "research", ["c", "b"], target.id, "a");
    expect(ids(orderedNotes(next, "research", target.id))).toEqual(["lazy", "c", "b", "a"]);
    expect(isDeferredNote(next.notes.at(-1)!)).toBe(true);
    expect(next.noteFilters).toBe(base.noteFilters);
    expect(next.activeNoteId).toBe(base.activeNoteId);
    const back = moveNotes(next, "research", ["b", "lazy"], null);
    expect(ids(orderedNotes(back, "research", null))).toEqual(["b", "lazy"]);
    expect(back.notes[1].folderId).toBeUndefined();
    for (const other of ["no-note", "mewiki-manual-index", "basis"]) {
      expect(() => moveNotes(state, "research", ["a", other], target.id)).toThrow();
    }
    expect(() => moveNotes(state, "research", ["a"], target.id, "b")).toThrow();
    expect(() => moveNotes(state, "foundation", ["basis"], target.id)).toThrow();
    expect(() => moveNotes(state, "research", [], target.id)).toThrow();
    expect(state.notes[0].folderId).toBeUndefined();
  });

  it("promotes immediate descendants at the removed folder position and appends its notes", () => {
    const state = moveNotes({ ...initial(), folders: [
      folder("first"), folder("middle"), folder("last"), folder("sub", "middle", 3),
      folder("other", "middle", 1), folder("leaf", "sub"),
    ] }, "research", ["a"], "middle");
    const placed = moveNotes(state, "research", ["c"], "sub");
    const result = deleteFolder(placed, "research", "middle");
    expect(ids(orderedFolders(result, "research", null))).toEqual(["first", "other", "sub", "last"]);
    expect(ids(orderedFolders(result, "research", "sub"))).toEqual(["leaf"]);
    expect(ids(orderedNotes(result, "research", null))).toEqual(["b", "a"]);
    expect(result.notes[2]).toBe(placed.notes[2]);
    expect(result.notes[0].blocks).toBe(state.notes[0].blocks);
    expect(placed.folders?.find(f => f.id === "sub")?.parentId).toBe("middle");
    const conflict = createFolder(placed, "research", "middle", "FIRST");
    expect(() => deleteFolder(conflict.state, "research", "middle")).toThrow();
    const reserved = createFolder(placed, "research", "middle", "未归档");
    expect(() => deleteFolder(reserved.state, "research", "middle")).toThrow();
  });

  it("repairs broken parent chains without losing children or hanging on cycles", () => {
    expect(normalizeResearchFolders(undefined)).toEqual([]);
    const input = [
      folder("child", "A", 4), folder("A", "B"), folder("B", "A"), folder("C", "C"),
      folder("orphan", "stale"), { ...folder("other", "A"), library: "foundation" },
      folder("A"), null, { id: "empty" }, { ...folder("extra"), name: " ORPHAN " },
    ];
    const normalized = normalizeResearchFolders(input);
    expect(ids(normalized)).toEqual(["child", "A", "B", "C", "orphan", "other", "extra"]);
    expect(normalized[0]).toEqual(folder("child", "A", 4));
    expect(normalized[1].parentId === null || normalized[2].parentId === null).toBe(true);
    expect(normalized.slice(3).every(f => f.parentId === null)).toBe(true);
    expect(normalized.at(-1)?.name.toLowerCase()).not.toBe("orphan");
    expect(normalizeResearchFolders(normalized)).toEqual(normalized);
  });
});
