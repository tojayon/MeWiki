const MAX_POSITIONS = 200;

function readPositions(storage: () => Storage, key: string) {
  try {
    const entries: unknown = JSON.parse(storage().getItem(key) ?? 'null');
    if (!Array.isArray(entries)) return;
    const positions = new Map<string, number>();
    for (const entry of entries.slice(-MAX_POSITIONS)) {
      if (Array.isArray(entry) && typeof entry[0] === 'string' && Number.isFinite(entry[1]) && entry[1] >= 0) {
        positions.set(entry[0], entry[1]);
      }
    }
    return positions;
  } catch { /* Storage may be blocked or the saved data incomplete. */ }
}

// Prefer this window's history on reload, falling back to the last session
// when a library opens in a new window. Never store note text or titles.
export function workspaceScrollHistory(scope: string) {
  const key = 'mewiki:workspace-scroll:v1:' + scope;
  const positions = new Map(readPositions(() => sessionStorage, key) ?? readPositions(() => localStorage, key) ?? []);
  const windowBaseline = new Map(positions);
  let dirty = false;
  return {
    get(id: string) { return positions.get(id); },
    record(id: string, top: number) {
      if (positions.get(id) === top || !Number.isFinite(top) || top < 0) return;
      positions.delete(id);
      positions.set(id, top);
      if (positions.size > MAX_POSITIONS) positions.delete(positions.keys().next().value!);
      dirty = true;
    },
    flush() {
      if (!dirty) return;
      dirty = false;
      try { sessionStorage.setItem(key, JSON.stringify([...positions])); } catch { /* The history remains available in memory. */ }
      try {
        const latest = readPositions(() => localStorage, key);
        const merged = new Map(latest);
        // Shared storage is a fallback for a new window. Do not overwrite
        // another window's newer view for a page this window did not visit.
        for (const [id, top] of positions) if (windowBaseline.get(id) !== top) merged.set(id, top);
        const entries = [...merged].slice(-MAX_POSITIONS);
        localStorage.setItem(key, JSON.stringify(entries));
      } catch { /* The history remains available in memory. */ }
    },
  };
}
