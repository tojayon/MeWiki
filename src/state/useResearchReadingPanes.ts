import { useCallback, useLayoutEffect, useState, type Dispatch, type SetStateAction } from "react";
import { createReadingPanes, synchronizeReadingPanes, type ResearchReadingPanes } from "./researchReadingPanes.ts";
import { loadReadingPanes, saveReadingPanes } from "./researchReadingPanesStorage.ts";

export function useResearchReadingPanes(noteId: string, validIds: ReadonlySet<string>, scope: string | null, persistenceKey?: string) {
  const [session, setSession] = useState(() => ({
    scope, persistenceKey,
    reading: scope === null ? createReadingPanes(noteId) : loadReadingPanes(noteId, scope, undefined, persistenceKey),
  }));
  // A null scope means the library is still loading; do not prune or overwrite its saved layout.
  const changed = scope !== session.scope || persistenceKey !== session.persistenceKey;
  const restored = scope !== null && changed ? loadReadingPanes(noteId, scope, undefined, persistenceKey) : session.reading;
  const reading = scope === null ? restored : synchronizeReadingPanes(restored, noteId, validIds);
  if (scope !== null && (changed || reading !== session.reading)) setSession({ scope, persistenceKey, reading });

  useLayoutEffect(() => {
    if (scope !== null) saveReadingPanes(reading, scope, undefined, persistenceKey);
  }, [reading, scope, persistenceKey]);

  const setReading: Dispatch<SetStateAction<ResearchReadingPanes>> = useCallback(update => {
    setSession(current => {
      const reading = typeof update === "function" ? update(current.reading) : update;
      return reading === current.reading ? current : { ...current, reading };
    });
  }, []);
  return [reading, setReading] as const;
}
