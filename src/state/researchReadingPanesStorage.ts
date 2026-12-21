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
    for (const pane of reading.panes) {
      if (!pane || typeof pane.id !== "string" || !pane.id || byId.has(pane.id)
        || typeof pane.noteId !== "string" || !pane.noteId
        || (pane.parentId !== null && !byId.has(pane.parentId))
        || (!panes.length && (pane.id !== "primary" || pane.parentId !== null || pane.noteId !== reading.primaryNoteId))) return;
      const beforePrimary = pane.beforePrimary === true;
      if ((!panes.length && beforePrimary) || (panes.at(-1)?.beforePrimary && !beforePrimary)
        || (pane.parentId && !!byId.get(pane.parentId)?.beforePrimary !== beforePrimary)) return;
      const source = pane.source;
      const atom = readResearchNoteAtomAddress(pane.atom);
      const restored = {
        id: pane.id, noteId: pane.noteId, parentId: pane.parentId,
        ...(beforePrimary ? { beforePrimary: true } : {}),
        ...(typeof pane.blockId === "string" && pane.blockId ? { blockId: pane.blockId } : {}),
        ...(atom && atom.blockId === pane.blockId ? { atom } : {}),
        ...(source && typeof source.blockId === "string" && source.blockId && Number.isSafeInteger(source.linkIndex) && source.linkIndex >= 0
          ? { source: { blockId: source.blockId, linkIndex: source.linkIndex } } : {}),
      };
      panes.push(restored);
      byId.set(pane.id, restored);
    }
    return { primaryNoteId: reading.primaryNoteId, panes, activeId: byId.has(reading.activeId) ? reading.activeId : panes[0]?.id ?? null };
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
    "version", "reading", "primaryNoteId", "panes", "activeId", "id", "noteId", "parentId", "beforePrimary",
    "blockId", "atom", "kind", "childId", "source", "linkIndex",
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
