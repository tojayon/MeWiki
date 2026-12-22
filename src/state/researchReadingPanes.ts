import type { ResearchNoteAtomAddress } from '../domain/researchNoteAtoms.ts';

export interface ResearchReadingSource { blockId: string; linkIndex: number }
export interface ReadingTab {
  id: string;
  noteId: string;
  blockId?: string;
  atom?: ResearchNoteAtomAddress;
  source?: ResearchReadingSource;
}
export interface ResearchReadingPane {
  // A single legacy pane uses its own ID as the original tab's ID.
  tabId?: string;
  background?: ReadingTab[];
  id: string;
  noteId: string;
  parentId: string | null;
  blockId?: string;
  atom?: ResearchNoteAtomAddress;
  source?: ResearchReadingSource;
  beforePrimary?: boolean;
}
export interface ResearchReadingPanes {
  primaryNoteId: string;
  panes: ResearchReadingPane[];
  activeId: string | null;
  displayOrder?: string[];
}

export function createReadingPanes(noteId: string): ResearchReadingPanes {
  return { primaryNoteId: noteId, panes: noteId ? [{ id: "primary", noteId, parentId: null }] : [], activeId: noteId ? "primary" : null };
}
function descendants(panes: ResearchReadingPane[], sourceId: string): Set<string> {
  const result = new Set([sourceId]);
  for (const pane of panes) if (pane.parentId && result.has(pane.parentId)) result.add(pane.id);
  return result;
}
// Keep the reference tree in parent-first order, independently of screen position.
function defaultDisplayOrder(panes: ResearchReadingPane[]): string[] {
  return [...panes.filter(pane => pane.beforePrimary), ...panes.filter(pane => !pane.beforePrimary)].map(pane => pane.id);
}
export function readingPanesInView(state: ResearchReadingPanes): ResearchReadingPane[] {
  const panes = new Map(state.panes.map(pane => [pane.id, pane]));
  return (state.displayOrder ?? defaultDisplayOrder(state.panes)).flatMap(id => {
    const pane = panes.get(id);
    return pane ? [pane] : [];
  });
}
function withDisplayOrder(state: ResearchReadingPanes, order: string[]): ResearchReadingPanes {
  const defaultOrder = defaultDisplayOrder(state.panes);
  const requested = new Set(order);
  const known = new Set(defaultOrder);
  const displayOrder = [...requested].filter(id => known.has(id)).concat(defaultOrder.filter(id => !requested.has(id)));
  if (displayOrder.every((id, index) => id === defaultOrder[index])) {
    const { displayOrder: _, ...rest } = state;
    return rest;
  }
  return { ...state, displayOrder };
}
export function readingTabs(pane: ResearchReadingPane): ReadingTab[] {
  const { noteId, blockId, atom } = pane;
  return [{ id: pane.tabId ?? pane.id, noteId, ...(blockId ? { blockId } : {}), ...(atom ? { atom } : {}), ...(pane.source ? { source: pane.source } : {}) }, ...pane.background ?? []];
}

// Explicitly regrouped screens are independent. A reference must never close
// a different tab that has since been put in its source or destination.
export function setPaneTabs(state: ResearchReadingPanes, paneId: string, tabs: ReadingTab[], selected?: string): ResearchReadingPanes {
  const active = tabs.find(tab => tab.id === selected) ?? tabs[0];
  const panes = state.panes.flatMap((pane): ResearchReadingPane[] => {
    if (pane.id !== paneId) return [pane.parentId === paneId && !active ? { ...pane, parentId: null, source: undefined } : pane];
    if (!active) return [];
    const background = tabs.filter(tab => tab.id !== active.id);
    return [{
      id: pane.id, parentId: pane.parentId, noteId: active.noteId,
      ...(active.source ? { source: active.source } : pane.tabId === active.id || pane.id === active.id ? pane.source ? { source: pane.source } : {} : {}),
      ...(pane.beforePrimary ? { beforePrimary: true } : {}),
      ...(active.id !== paneId ? { tabId: active.id } : {}),
      ...(active.blockId ? { blockId: active.blockId } : {}),
      ...(active.atom ? { atom: active.atom } : {}),
      ...(background.length ? { background } : {}),
    }];
  });
  const next = { ...state, panes, activeId: !active && state.activeId === paneId ? 'primary' : state.activeId };
  return state.displayOrder ? withDisplayOrder(next, state.displayOrder) : next;
}

export function mergeIntoPrimary(state: ResearchReadingPanes, targetId: string): ResearchReadingPanes {
  const target = state.panes.find(pane => pane.id === targetId);
  if (!target) return state;
  const tabs = readingTabs(target);
  const active = tabs[0];
  const primary = { id: 'primary', noteId: active.noteId, parentId: null,
    ...(active.id !== 'primary' ? { tabId: active.id } : {}),
    ...(active.blockId ? { blockId: active.blockId } : {}),
    ...(active.atom ? { atom: active.atom } : {}),
    ...(active.source ? { source: active.source } : {}),
    ...(tabs.length > 1 ? { background: tabs.slice(1) } : {}) } satisfies ResearchReadingPane;
  const panes = [primary, ...state.panes.filter(pane => pane.id !== 'primary' && pane.id !== targetId).map(pane => ({
    ...pane,
    ...(pane.parentId === 'primary' ? { parentId: null, source: undefined } : {}),
    ...(pane.parentId === targetId ? { parentId: 'primary' } : {}),
  }))];
  const order = readingPanesInView(state).flatMap(pane => pane.id === 'primary' ? [] : [pane.id === targetId ? 'primary' : pane.id]);
  return withDisplayOrder({ ...state, primaryNoteId: active.noteId, panes, activeId: 'primary' }, order);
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
  const next = { ...state, panes, activeId: pane.id };
  if (!state.displayOrder) return next;
  const remaining = state.displayOrder.filter(id => !branch.has(id));
  const movedIds = moved.map(item => item.id);
  return withDisplayOrder(next, side === "left" ? [...movedIds, ...remaining] : [...remaining, ...movedIds]);
}
function promote(state: ResearchReadingPanes, panes: ResearchReadingPane[], activeId: string | null): ResearchReadingPanes {
  const first = panes[0];
  let order = state.displayOrder;
  if (first && first.id !== "primary") {
    const id = first.id;
    order = order?.filter(item => item !== "primary").map(item => item === id ? "primary" : item);
    panes = panes.map(pane => ({
      ...pane, id: pane.id === id ? "primary" : pane.id, parentId: pane.parentId === id ? "primary" : pane.parentId,
      // When only left panes remain, the leftmost one becomes primary.
      beforePrimary: first.beforePrimary ? undefined : pane.beforePrimary,
    }));
    if (activeId === id) activeId = "primary";
  }
  const next = { primaryNoteId: first?.noteId ?? state.primaryNoteId, panes, activeId: panes.some(pane => pane.id === activeId) ? activeId : panes[0]?.id ?? null };
  return order ? withDisplayOrder(next, order) : next;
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
  const next = { ...state, panes, activeId: id };
  if (!state.displayOrder) return next;
  const order = state.displayOrder.filter(paneId => !removed.has(paneId));
  order.splice(order.indexOf(sourceId) + 1, 0, id);
  return withDisplayOrder(next, order);
}
export function selectReadingPrimary(state: ResearchReadingPanes, noteId: string): ResearchReadingPanes {
  if (state.primaryNoteId === noteId && state.panes[0]?.id === "primary") return { ...state, activeId: "primary" };
  const removed = descendants(state.panes, "primary");
  const next = { primaryNoteId: noteId, panes: [{ id: "primary", noteId, parentId: null }, ...state.panes.filter(pane => !removed.has(pane.id))], activeId: "primary" };
  return state.displayOrder ? withDisplayOrder(next, state.displayOrder) : next;
}
export function synchronizeReadingPanes(state: ResearchReadingPanes, noteId: string, validIds: ReadonlySet<string>): ResearchReadingPanes {
  let next = state.primaryNoteId !== noteId ? selectReadingPrimary(state, noteId) : state;
  const removed = new Set<string>();
  for (const pane of next.panes) if (!validIds.has(pane.noteId) || (pane.parentId && removed.has(pane.parentId))) removed.add(pane.id);
  for (const pane of next.panes) {
    if (!pane.background?.length) continue;
    const valid = readingTabs(pane).filter(tab => validIds.has(tab.noteId));
    if (valid.length === pane.background.length + 1) continue;
    next = setPaneTabs(next, pane.id, valid);
    if (valid.length) removed.delete(pane.id);
  }
  if (removed.size) next = promote(next, next.panes.filter(pane => !removed.has(pane.id)), next.activeId);
  return next;
}
