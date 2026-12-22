import { createReadingPanes, type ResearchReadingPane, type ResearchReadingPanes } from "./researchReadingPanes.ts";
import { readResearchNoteAtomAddress } from '../domain/researchNoteAtoms.ts';

export const READING_PANES_STORAGE_KEY = "mewiki:research-reading-panes";

function readLayout(get: () => string | null): ResearchReadingPanes | undefined {
  try {
    const saved = JSON.parse(get() ?? "null");
    const reading = saved?.reading;
    if (saved?.version !== 1 || !reading || typeof reading.primaryNoteId !== "string" || !Array.isArray(reading.panes)) return;
    const panes: ResearchReadingPane[] = [];
    const byId = new Map<string, ResearchReadingPane>();
    const tabIds = new Set<string>();
    for (const pane of reading.panes) {
      if (!pane || typeof pane.id !== "string" || !pane.id || byId.has(pane.id)
        || typeof pane.noteId !== "string" || !pane.noteId
        || (pane.parentId !== null && !byId.has(pane.parentId))
        || (!panes.length && (pane.id !== "primary" || pane.parentId !== null || pane.noteId !== reading.primaryNoteId))) return;
      const beforePrimary = pane.beforePrimary === true;
      if ((!panes.length && beforePrimary) || (panes.at(-1)?.beforePrimary && !beforePrimary)
        || (pane.parentId && !!byId.get(pane.parentId)?.beforePrimary !== beforePrimary)) return;
      const readSource = (value: unknown): ResearchReadingPane["source"] | undefined => {
        const source = value as ResearchReadingPane["source"] | undefined;
        return source && typeof source.blockId === "string" && source.blockId && Number.isSafeInteger(source.linkIndex) && source.linkIndex >= 0
          ? { blockId: source.blockId, linkIndex: source.linkIndex } : undefined;
      };
      const source = readSource(pane.source);
      const atom = readResearchNoteAtomAddress(pane.atom);
      const tabId = typeof pane.tabId === "string" && pane.tabId && pane.id !== "primary" ? pane.tabId : pane.id;
      if (tabIds.has(tabId)) return;
      tabIds.add(tabId);
      const background: NonNullable<ResearchReadingPane["background"]> = [];
      if (pane.id !== "primary" && Array.isArray(pane.background)) {
        for (const tab of pane.background) {
          if (!tab || typeof tab.id !== "string" || !tab.id || tabIds.has(tab.id) || typeof tab.noteId !== "string" || !tab.noteId) continue;
          const address = readResearchNoteAtomAddress(tab.atom);
          const tabSource = readSource(tab.source);
          tabIds.add(tab.id);
          background.push({ id: tab.id, noteId: tab.noteId,
            ...(typeof tab.blockId === "string" && tab.blockId ? { blockId: tab.blockId } : {}),
            ...(address && address.blockId === tab.blockId ? { atom: address } : {}),
            ...(tabSource ? { source: tabSource } : {}) });
        }
      }
      const restored = {
        ...(tabId !== pane.id ? { tabId } : {}),
        ...(background.length ? { background } : {}),
        id: pane.id, noteId: pane.noteId, parentId: pane.parentId,
        ...(beforePrimary ? { beforePrimary: true } : {}),
        ...(typeof pane.blockId === "string" && pane.blockId ? { blockId: pane.blockId } : {}),
        ...(atom && atom.blockId === pane.blockId ? { atom } : {}),
        ...(source ? { source } : {}),
      };
      panes.push(restored);
      byId.set(pane.id, restored);
    }
    const order: unknown = reading.displayOrder;
    const displayOrder = Array.isArray(order) && order.length === panes.length && new Set(order).size === panes.length
      && order.every(id => typeof id === "string" && byId.has(id)) ? order as string[] : undefined;
    return { primaryNoteId: reading.primaryNoteId, panes, activeId: byId.has(reading.activeId) ? reading.activeId : panes[0]?.id ?? null,
      ...(displayOrder ? { displayOrder } : {}) };
  } catch {
    return;
  }
}

export function loadReadingPanes(noteId: string, scope: string, storage?: Pick<Storage, "getItem">, persistenceKey?: string): ResearchReadingPanes {
  const session = (key: string) => readLayout(() => (storage ?? sessionStorage).getItem(key));
  if (persistenceKey) {
    // Reloading this window must not pick up another window's more recent layout.
    const key = READING_PANES_STORAGE_KEY + ":workspace:" + persistenceKey;
    const saved = session(key) ?? readLayout(() => localStorage.getItem(key));
    if (saved) return saved;
  }
  return session(READING_PANES_STORAGE_KEY + ":" + scope) ?? createReadingPanes(noteId);
}

export function saveReadingPanes(reading: ResearchReadingPanes, scope: string, storage?: Pick<Storage, "setItem">, persistenceKey?: string): void {
  const key = READING_PANES_STORAGE_KEY + ":" + (persistenceKey ? "workspace:" + persistenceKey : scope);
  // Atom/source objects can originate in lookup results. Only retain their addresses.
  const raw = JSON.stringify({ version: 1, reading }, [
    "version", "reading", "primaryNoteId", "panes", "activeId", "id", "noteId", "parentId", "beforePrimary", "displayOrder",
    "blockId", "atom", "kind", "childId", "source", "linkIndex", "tabId", "background",
  ]);
  try {
    (storage ?? sessionStorage).setItem(key, raw);
  } catch {
    // Durable browser storage may still be available.
  }
  if (persistenceKey) {
    try { localStorage.setItem(key, raw); } catch { /* Keep the in-memory layout. */ }
  }
}
