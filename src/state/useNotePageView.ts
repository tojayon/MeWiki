import { useLayoutEffect, useMemo, useRef, useSyncExternalStore, type RefObject } from "react";
import type { ResearchNote } from "../domain/researchNotebook.ts";
import { isResearchPageBreak } from "../domain/researchDecoration.ts";

const changeEvent = "mewiki:note-layout-change";

function subscribe(notify: () => void) {
  window.addEventListener("storage", notify);
  window.addEventListener(changeEvent, notify);
  return () => {
    window.removeEventListener("storage", notify);
    window.removeEventListener(changeEvent, notify);
  };
}

// A layout choice belongs to this reader, never to the note's revision.
const temporaryViews = new Map<string, string>();
export function useNotePageView(libraryId: string, note: ResearchNote, scroll: RefObject<HTMLDivElement | null>) {
  const key = `mewiki:library:${encodeURIComponent(libraryId)}:note-layout:v1:${encodeURIComponent(note.id)}`;
  const automatic = useMemo(() => note.blocks.some(isResearchPageBreak), [note.blocks]);
  const paged = useSyncExternalStore(subscribe, () => {
    let value = temporaryViews.get(key);
    try { value ??= localStorage.getItem(key) ?? undefined; } catch { /* local storage unavailable */ }
    return value === "paper" || (value !== "continuous" && automatic);
  }, () => automatic);
  // Layout changes can add an entire sheet of whitespace above the current passage.
  const anchor = useRef<{ key: string; id: string; offset: number } | null>(null);
  useLayoutEffect(() => {
    const previous = anchor.current;
    anchor.current = null;
    const viewport = scroll.current;
    if (!viewport || previous?.key !== key) return;
    const row = viewport.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(previous.id)}"]`);
    if (row) viewport.scrollBy({ top: row.getBoundingClientRect().top - viewport.getBoundingClientRect().top - previous.offset, behavior: "instant" });
  }, [paged, key, scroll]);
  const setPaged = (next: boolean) => {
    const viewport = scroll.current;
    if (viewport && viewport.scrollTop > 0 && next !== paged) {
      const bounds = viewport.getBoundingClientRect();
      for (const row of viewport.querySelectorAll<HTMLElement>(".research-note-blocks > [data-block-id]")) {
        const rect = row.getBoundingClientRect();
        if (rect.bottom <= bounds.top || row.querySelector(":scope > .research-decoration-break")) continue;
        anchor.current = { key, id: row.dataset.blockId!, offset: Math.min(rect.top - bounds.top, viewport.clientHeight / 2) };
        break;
      }
    }
    const value = next ? "paper" : "continuous";
    try {
      localStorage.setItem(key, value);
      temporaryViews.delete(key);
    } catch { temporaryViews.set(key, value); }
    window.dispatchEvent(new Event(changeEvent));
  };
  return [paged, setPaged] as const;
}
