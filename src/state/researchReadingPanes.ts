import type { ResearchNoteAtomAddress } from '../domain/researchNoteAtoms.ts';

export interface ResearchReadingSource { blockId: string; linkIndex: number }
export interface ResearchReadingPane {
  id: string;
  noteId: string;
  parentId: string | null;
  blockId?: string;
  atom?: ResearchNoteAtomAddress;
  source?: ResearchReadingSource;
  beforePrimary?: boolean;
}
export interface ResearchReadingPanes { primaryNoteId: string; panes: ResearchReadingPane[]; activeId: string | null }

export function createReadingPanes(noteId: string): ResearchReadingPanes {
  return { primaryNoteId: noteId, panes: noteId ? [{ id: "primary", noteId, parentId: null }] : [], activeId: noteId ? "primary" : null };
}
function descendants(panes: ResearchReadingPane[], sourceId: string): Set<string> {
  const result = new Set([sourceId]);
  for (const pane of panes) if (pane.parentId && result.has(pane.parentId)) result.add(pane.id);
  return result;
}
// The primary stays at index zero. After it come the right panes and then
// the left panes, each in reading order with parents before their children.
export function readingPaneOrder(state: ResearchReadingPanes, id: string): number {
  const index = state.panes.findIndex(pane => pane.id === id);
  if (index <= 0) return 0;
  return state.panes[index].beforePrimary ? index - state.panes.length : index;
}
export function splitReadingPane(
  state: ResearchReadingPanes,
  pane: Pick<ResearchReadingPane, "id" | "noteId" | "blockId">,
  side: "left" | "right",
): ResearchReadingPanes {
  if (!state.panes.length || !pane.id || !pane.noteId || pane.id === "primary") return state;
  const branch = descendants(state.panes, pane.id);
  const panes = state.panes.filter(item => !branch.has(item.id));
  const moved = state.panes.filter(item => branch.has(item.id));
  if (moved.length) {
    moved[0] = { ...moved[0], parentId: null, source: undefined };
  } else {
    moved.push({ id: pane.id, noteId: pane.noteId, parentId: null, ...(pane.blockId ? { blockId: pane.blockId } : {}) });
  }
  // The boundary between right and left is the outer edge of both groups.
  const boundary = panes.findIndex(item => item.beforePrimary);
  panes.splice(boundary < 0 ? panes.length : boundary, 0, ...moved.map(item => ({ ...item, beforePrimary: side === "left" || undefined })));
  return { ...state, panes, activeId: pane.id };
}
function promote(state: ResearchReadingPanes, panes: ResearchReadingPane[], activeId: string | null): ResearchReadingPanes {
  const first = panes[0];
  if (first && first.id !== "primary") {
    const id = first.id;
    panes = panes.map(pane => ({
      ...pane, id: pane.id === id ? "primary" : pane.id, parentId: pane.parentId === id ? "primary" : pane.parentId,
      // When only left panes remain, the leftmost one becomes primary.
      beforePrimary: first.beforePrimary ? undefined : pane.beforePrimary,
    }));
    if (activeId === id) activeId = "primary";
  }
  return { primaryNoteId: first?.noteId ?? state.primaryNoteId, panes, activeId: panes.some(pane => pane.id === activeId) ? activeId : panes[0]?.id ?? null };
}
export function closeReadingPane(state: ResearchReadingPanes, id: string): ResearchReadingPanes {
  const removed = descendants(state.panes, id);
  const source = state.panes.find(pane => pane.id === id);
  const activeId = removed.has(state.activeId ?? "") ? source?.parentId ?? null : state.activeId;
  return promote(state, state.panes.filter(pane => !removed.has(pane.id)), activeId);
}
export function detachReadingPane(state: ResearchReadingPanes, id: string): ResearchReadingPanes {
  return { ...state, panes: state.panes.map(pane => pane.id === id ? { ...pane, parentId: null, source: undefined } : pane) };
}
export function openReadingPane(state: ResearchReadingPanes, sourceId: string, noteId: string, id: string, blockId?: string, reference?: ResearchReadingSource, atom?: ResearchNoteAtomAddress): ResearchReadingPanes {
  const source = state.panes.find(pane => pane.id === sourceId);
  if (!source) return state;
  // References always open to this pane's right, including notes already in
  // its ancestry. Unique pane IDs keep the layout acyclic when notes repeat.
  const child = state.panes.find(pane => pane.parentId === sourceId);
  if (child?.noteId === noteId) return { ...state, activeId: child.id, panes: blockId || reference || child.atom ? state.panes.map(pane => {
    if (pane.id !== child.id) return pane;
    const { atom: previousAtom, blockId: previousBlock, ...rest } = pane;
    const nextBlock = blockId ?? (previousAtom ? undefined : previousBlock);
    return { ...rest, ...(nextBlock ? { blockId: nextBlock } : {}), ...(atom ? { atom } : {}), ...(reference ? { source: reference } : {}) };
  }) : state.panes };
  const removed = child ? descendants(state.panes, child.id) : new Set<string>();
  const panes = state.panes.filter(pane => !removed.has(pane.id));
  panes.splice(panes.findIndex(pane => pane.id === sourceId) + 1, 0, {
    id, noteId, parentId: sourceId, ...(source.beforePrimary ? { beforePrimary: true } : {}),
    ...(blockId ? { blockId } : {}), ...(atom ? { atom } : {}), ...(reference ? { source: reference } : {}),
  });
  return { ...state, panes, activeId: id };
}
export function selectReadingPrimary(state: ResearchReadingPanes, noteId: string): ResearchReadingPanes {
  if (state.primaryNoteId === noteId && state.panes[0]?.id === "primary") return { ...state, activeId: "primary" };
  const removed = descendants(state.panes, "primary");
  return { primaryNoteId: noteId, panes: [{ id: "primary", noteId, parentId: null }, ...state.panes.filter(pane => !removed.has(pane.id))], activeId: "primary" };
}
export function synchronizeReadingPanes(state: ResearchReadingPanes, noteId: string, validIds: ReadonlySet<string>): ResearchReadingPanes {
  let next = state.primaryNoteId !== noteId ? selectReadingPrimary(state, noteId) : state;
  const removed = new Set<string>();
  for (const pane of next.panes) if (!validIds.has(pane.noteId) || (pane.parentId && removed.has(pane.parentId))) removed.add(pane.id);
  if (removed.size) next = promote(next, next.panes.filter(pane => !removed.has(pane.id)), next.activeId);
  return next;
}
