import { createContext, useContext, useLayoutEffect, useMemo } from "react";
import { countMarkdownWords } from "../domain/researchWordCount.ts";

// Only the footer subscribes. Typing must not invalidate the whole notebook.
export function createDraftCounter(noteId: string) {
  const listeners = new Set<() => void>();
  let delta = 0;
  return {
    noteId,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    read: () => delta,
    adjust(change: number) {
      if (!change) return;
      delta += change;
      listeners.forEach(listener => listener());
    },
  };
}

export const DraftContext = createContext<ReturnType<typeof createDraftCounter> | null>(null);

// Read the active field on a short timer, including programmatic edits, undo,
// and paste. Once the editor closes, the committed document owns the count.
export function useWordCountDraft(original?: string) {
  const counter = useContext(DraftContext);
  const draft = useMemo(() => {
    if (!counter || original === undefined) return;
    let initial: number | undefined, delta = 0, timer: number | undefined;
    return {
      update(read: () => string) {
        if (timer !== undefined) return;
        timer = window.setTimeout(() => {
          timer = undefined;
          initial ??= countMarkdownWords(original);
          const next = countMarkdownWords(read()) - initial;
          counter.adjust(next - delta);
          delta = next;
        }, 100);
      },
      clear() {
        window.clearTimeout(timer);
        timer = undefined;
        counter.adjust(-delta);
        delta = 0;
      },
    };
  }, [counter, original]);
  useLayoutEffect(() => draft?.clear, [draft]);
  return draft?.update;
}
