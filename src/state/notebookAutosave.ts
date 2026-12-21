export interface NotebookAutosave {
  enabled: boolean;
  delayMs: number;
}

export const autosaveDelays = [600, 1000, 3000, 5000, 10000, 30000, 60000] as const;

export function normalizeNotebookAutosave(value?: Partial<NotebookAutosave> | null): NotebookAutosave {
  return {
    enabled: value?.enabled !== false,
    delayMs: autosaveDelays.find(delay => delay === value?.delayMs) ?? autosaveDelays[0],
  };
}

export function notebookAutosaveKey(libraryId: string) {
  return `mewiki:library:${encodeURIComponent(libraryId)}:notebook-autosave:v1`;
}

export function readNotebookAutosave(storage: Pick<Storage, "getItem"> | undefined, key: string): NotebookAutosave {
  try {
    return normalizeNotebookAutosave(JSON.parse(storage?.getItem(key) ?? "null"));
  } catch {
    return normalizeNotebookAutosave();
  }
}
