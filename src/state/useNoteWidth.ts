import { useEffect, useState } from "react";

export const minWidth = 80, maxWidth = 600;
export type NoteWidth = number | "full";

function readWidth(key: string): NoteWidth {
  try {
    const raw = localStorage.getItem(key);
    if (raw === "full") return raw;
    const width = Number(raw);
    if (Number.isInteger(width) && width >= minWidth && width <= maxWidth) return width;
  } catch { /* The default also works when browser storage is unavailable. */ }
  return 210;
}

export function useNoteWidth(libraryId: string) {
  const key = `mewiki:library:${encodeURIComponent(libraryId)}:note-width-mm:v1`;
  const [width, setWidth] = useState(() => readWidth(key));
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === key || event.key === null) setWidth(readWidth(key));
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key]);
  const change = (next: NoteWidth) => {
    setWidth(next);
    try { localStorage.setItem(key, String(next)); } catch { /* Keep the current window usable. */ }
  };
  return [width, change] as const;
}
