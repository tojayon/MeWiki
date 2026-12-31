import { useMemo, useState } from "react";
import type { ResearchNoteLibrary } from "../domain/researchNoteLibraries.ts";
import type { ResearchNotebookState } from "../domain/researchNotebook.ts";

export function useNoteBrowseMode(scope: string, library: ResearchNoteLibrary, state: ResearchNotebookState) {
  const key = `mewiki:note-browse:v1:${scope}:${library}`;
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const saved = useMemo(() => {
    try { return localStorage.getItem(key); }
    catch { return null; }
  }, [key]);
  // Keep the existing tag grid on first opening an older library.
  const folders = overrides[key] ?? (saved === null ? !!state.folders?.some(f => f.library === library) : saved === 'folders');
  return { key, folders, select(value: boolean) {
    setOverrides(prev => ({ ...prev, [key]: value }));
    try { localStorage.setItem(key, value ? "folders" : "tags"); }
    catch { /* Session selection still works. */ }
  }};
}
