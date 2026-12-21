import { isDeferredNote } from "../domain/researchNoteCatalog.ts";
import type {
  ResearchNote,
  ResearchNotebookState,
} from "../domain/researchNotebook.ts";
import { assertResearchLibraryNotebook } from "./researchLibraryFile.ts";

export const collections = [
  "notes",
  "symbols",
  "terms",
  "literature",
  "imageLibrary",
  "maps",
] as const;
export type Collection = (typeof collections)[number];
export type Entity = ReturnType<typeof collection>[number];
export type LibraryFormat = "json" | "sqlite";
export interface LibraryStamp {
  revision: string;
  savedAt: string;
}
export interface LibraryWriteReceipt extends LibraryStamp {
  directory: string;
  bytes: number;
  elapsedMs: number;
}
export interface LibraryChange {
  kind: Collection;
  put: Entity[];
  remove: string[];
  order?: string[];
}
export interface LibraryDelta {
  settings?: ResearchNotebookState;
  changes: LibraryChange[];
  noteHeaders?: Omit<ResearchNote, "blocks">[];
}
export interface LibraryDeltaWrite {
  directory: string;
  baseRevision: string;
  delta: LibraryDelta;
}
export interface LibraryQuery {
  directory: string;
  baseRevision: string;
}

export function collection(state: ResearchNotebookState, kind: Collection) {
  return kind === "maps"
    ? (state.theoryMaps?.documents ?? [])
    : (state[kind] ?? []);
}
export function entityId(kind: Collection, item: Entity): string {
  return kind === "imageLibrary"
    ? (item as { assetId: string }).assetId
    : (item as { id: string }).id;
}

/** Leave empty arrays in place to retain missing vs. empty collections and unknown v8 fields. */
export function librarySettings(
  state: ResearchNotebookState,
): ResearchNotebookState {
  const result = { ...state };
  for (const kind of collections) {
    if (kind === "maps") {
      if (state.theoryMaps)
        result.theoryMaps = { ...state.theoryMaps, documents: [] };
    } else if (state[kind] !== undefined) result[kind] = [];
  }
  return result;
}

export function withCollections(
  settings: ResearchNotebookState,
  get: (kind: Collection) => Entity[],
) {
  const state = { ...settings };
  for (const kind of collections) {
    const values = get(kind);
    if (kind === "maps" ? !state.theoryMaps : state[kind] === undefined) {
      if (values.length) throw new Error("资料库集合与设置不一致。");
    } else if (kind === "maps") {
      state.theoryMaps = {
        ...state.theoryMaps!,
        documents: values as NonNullable<
          ResearchNotebookState["theoryMaps"]
        >["documents"],
      };
    } else Object.assign(state, { [kind]: values });
  }
  return state;
}
// Materializing the body places "blocks" after the metadata. JSON key order is
// immaterial, including when we reconcile a write whose response was lost.
function equal(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object")
    return false;
  if (Array.isArray(left))
    return (
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((item, i) => equal(item, right[i]))
    );
  if (Array.isArray(right)) return false;
  const a = left as Record<string, unknown>,
    b = right as Record<string, unknown>;
  return (
    Object.keys(a).every(
      (key) =>
        (a[key] === undefined && !Object.hasOwn(b, key)) ||
        (Object.hasOwn(b, key) && equal(a[key], b[key])),
    ) &&
    Object.keys(b).every((key) => b[key] === undefined || Object.hasOwn(a, key))
  );
}

/** Controller states are immutable. Only inspect values for changed references. */
export function libraryDelta(
  before: ResearchNotebookState | undefined,
  after: ResearchNotebookState,
): LibraryDelta | undefined {
  if (before === after) return;
  const changes: LibraryChange[] = [];
  const settings = librarySettings(after);
  const previous = before && librarySettings(before);
  if (previous) previous.open = settings.open;
  for (const kind of collections) {
    const current = collection(after, kind);
    const old = before ? collection(before, kind) : [];
    if (old === current || (!current.length && !old.length)) continue;
    const ordered =
      current.length === old.length &&
      current.every(
        (item, i) => entityId(kind, item) === entityId(kind, old[i]),
      );
    if (ordered) {
      const put = current.filter((item, i) => !equal(item, old[i]));
      if (put.length) changes.push({ kind, put, remove: [] });
      continue;
    }
    const map = new Map(old.map((item) => [entityId(kind, item), item]));
    const order = current.map((item) => entityId(kind, item));
    const put = current.filter((item) => {
      const id = entityId(kind, item);
      const original = map.get(id);
      map.delete(id);
      return !equal(item, original);
    });
    changes.push({ kind, put, remove: [...map.keys()], order });
  }
  const settingsChanged = !equal(settings, previous);
  if (!changes.length && !settingsChanged) return;
  const delta: LibraryDelta = {
    changes,
    ...(settingsChanged ? { settings } : {}),
  };
  const notes = changes.find((change) => change.kind === "notes");
  if (notes) {
    const headers: Omit<ResearchNote, "blocks">[] = [];
    const originals = new Map(before?.notes.map((note) => [note.id, note]));
    notes.put = notes.put.filter((item) => {
      const note = item as ResearchNote;
      const original = originals.get(note.id);
      if (
        !isDeferredNote(note) &&
        (!original ||
          isDeferredNote(original) ||
          !equal(note.blocks, original.blocks))
      )
        return true;
      const { blocks: _blocks, ...metadata } = note;
      headers.push(metadata);
      return false;
    });
    if (headers.length) delta.noteHeaders = headers;
  }
  return delta;
}

export function assertChangeSet(
  delta: LibraryDelta,
  settings: ResearchNotebookState,
) {
  const invalid = () => {
    throw new Error("资料库增量格式无效。");
  };
  if (
    !delta ||
    !Array.isArray(delta.changes) ||
    delta.changes.length > collections.length
  )
    invalid();
  const seen = new Set<Collection>();
  for (const change of delta.changes) {
    if (
      !change ||
      !collections.includes(change.kind) ||
      seen.has(change.kind) ||
      !Array.isArray(change.put) ||
      !Array.isArray(change.remove)
    )
      invalid();
    seen.add(change.kind);
    for (const ids of [
      change.remove,
      ...(change.order === undefined ? [] : [change.order]),
    ]) {
      if (
        !Array.isArray(ids) ||
        ids.some((id) => typeof id !== "string" || !id) ||
        new Set(ids).size !== ids.length
      )
        invalid();
    }
    const removed = new Set(change.remove);
    if (
      change.put.some(
        (entry) => !entry || removed.has(entityId(change.kind, entry)),
      )
    )
      invalid();
  }
  assertResearchLibraryNotebook(settings);
  if (collections.some((kind) => collection(settings, kind).length)) invalid();
  assertResearchLibraryNotebook(
    withCollections(
      settings,
      (kind) => delta.changes.find((change) => change.kind === kind)?.put ?? [],
    ),
  );
}

export function materializeHeaders(
  delta: LibraryDelta,
  read: (id: string) => ResearchNote,
) {
  if (delta?.noteHeaders === undefined) return delta;
  const change = delta.changes.find((item) => item.kind === "notes");
  if (!change || !Array.isArray(delta.noteHeaders))
    throw new Error("笔记目录变更无效。");
  const notes = delta.noteHeaders.map((item) => {
    if (!item || !item.id || typeof item.id !== "string" || "blocks" in item)
      throw new Error("笔记目录变更无效。");
    return { ...item, blocks: read(item.id).blocks };
  });
  return {
    settings: delta.settings,
    changes: delta.changes.map((item) =>
      item === change ? { ...item, put: [...item.put, ...notes] } : item,
    ),
  };
}

export function applyLibraryDelta(
  base: ResearchNotebookState,
  patch: LibraryDelta,
) {
  const index = new Map(base.notes.map((note) => [note.id, note]));
  const delta = materializeHeaders(patch, (id) => index.get(id)!);
  const partial = base.notes.some(isDeferredNote);
  const settings = delta.settings ?? librarySettings(base);
  if (partial) {
    // Validate the draft payload before reattaching the directory's deferred bodies.
    assertChangeSet(patch, settings);
    for (const header of patch.noteHeaders ?? []) {
      if (!index.has(header.id)) throw new Error("笔记目录变更无效。");
    }
  } else assertChangeSet(delta, settings);
  const next = withCollections(settings, (kind) => {
    const items = collection(base, kind);
    const change = delta.changes.find((item) => item.kind === kind);
    if (!change) return items;
    const map = new Map(items.map((item) => [entityId(kind, item), item]));
    for (const id of change.remove) map.delete(id);
    for (const item of change.put) map.set(entityId(kind, item), item);
    if (!change.order) return [...map.values()];
    if (
      change.order.length !== map.size ||
      change.order.some((id) => !map.has(id))
    )
      throw new Error("资料库顺序与内容不一致。");
    return change.order.map((id) => map.get(id)!);
  });
  assertResearchLibraryNotebook(
    partial
      ? {
          ...next,
          notes: next.notes.map((note) =>
            isDeferredNote(note) ? { ...note, blocks: [] } : note,
          ),
        }
      : next,
  );
  return next;
}

export interface NotePage extends LibraryStamp {
  notes: ResearchNote[];
}
