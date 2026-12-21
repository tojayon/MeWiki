import { assertResearchLibraryNotebook } from "./researchLibraryFile.ts";
import { ResearchLibraryClient } from "./researchLibraryClient.ts";
import {
  ResearchLibraryController,
  type LibraryPendingRecovery,
} from "./researchLibraryController.ts";
import {
  LEGACY_RESEARCH_NOTEBOOK_STORAGE_KEY,
  loadResearchNotebook,
} from "./researchNotebookStorage.ts";
import { prepareBrowserMediaMigration } from "./researchMediaStorage.ts";
import { libraryCacheKey } from "./researchLibraryCatalog.ts";
import { notebookAutosaveKey, readNotebookAutosave } from "./notebookAutosave.ts";
import { cloudSyncEvent, requestCloudSync } from "./researchCloudSync.ts";

export function createLibrarySession(libraryId: string) {
  let browserStorage: Storage | undefined;
  try {
    browserStorage = localStorage;
  } catch {
    /* Durable libraries remain available without browser storage. */
  }
  const cacheKey = libraryCacheKey(libraryId);
  const autosaveKey = notebookAutosaveKey(libraryId);
  const notificationKey =
    libraryId === "default"
      ? "mewiki:research-library-commit"
      : `mewiki:library:${libraryId}:commit`;
  const recoveryKey =
    libraryId === "default"
      ? "mewiki:research-library-pending"
      : `mewiki:library:${libraryId}:pending`;

  function rawBrowserData() {
    return {
      current: localStorage.getItem(cacheKey),
      legacy:
        libraryId === "default"
          ? localStorage.getItem(LEGACY_RESEARCH_NOTEBOOK_STORAGE_KEY)
          : null,
      pending: sessionStorage.getItem(recoveryKey),
    };
  }
  function pendingRecovery(): LibraryPendingRecovery | undefined {
    try {
      const value = JSON.parse(
        sessionStorage.getItem(recoveryKey) ?? "null",
      ) as LibraryPendingRecovery | null;
      if (
        !value ||
        typeof value.directory !== "string" ||
        typeof value.baseRevision !== "string"
      )
        return;
      if (value.delta && typeof value.delta === "object") {
        if (!Array.isArray(value.delta.changes)) return;
      } else assertResearchLibraryNotebook(value.notebook);
      return value;
    } catch {
      return;
    }
  }

  const recovery = pendingRecovery();
  let original: unknown;
  try {
    original = rawBrowserData();
  } catch {
    original = null;
  }
  const controller = new ResearchLibraryController({
    state: recovery?.notebook ?? loadResearchNotebook(browserStorage, cacheKey),
    recovery,
    autosave: readNotebookAutosave(browserStorage, autosaveKey),
    persistAutosave: value => localStorage.setItem(autosaveKey, JSON.stringify(value)),
    client: new ResearchLibraryClient(undefined, libraryId),
    prepareMedia: (directory, notebook, sourceDirectory) => prepareBrowserMediaMigration(directory, notebook, sourceDirectory, libraryId),
    cache: {
      read: () => loadResearchNotebook(browserStorage, cacheKey),
      write(state) {
        localStorage.setItem(cacheKey, JSON.stringify(state));
      },
      original: () => ({ initial: original, current: rawBrowserData() }),
      preserve(state) {
        sessionStorage.setItem(
          `mewiki:library:${libraryId}:before-reload`,
          JSON.stringify(state),
        );
      },
      pending(value) {
        if (value) sessionStorage.setItem(recoveryKey, JSON.stringify(value.delta
          ? { directory:value.directory, baseRevision:value.baseRevision, delta:value.delta }
          : value));
        else sessionStorage.removeItem(recoveryKey);
      },
    },
    notify(location) {
      try {
        localStorage.setItem(
          notificationKey,
          JSON.stringify({
            directory: location.directory,
            revision: location.file?.revision,
            at: Date.now(),
          }),
        );
      } catch {
        /* Durable files remain saved when a browser notification is unavailable. */
      }
    },
  });
  const refreshAutosave = () => {
    if (browserStorage) controller.setAutosave(readNotebookAutosave(browserStorage, autosaveKey), "storage");
  };
  const storage = (event: StorageEvent) => {
    if (event.key === autosaveKey || event.key === null) {
      refreshAutosave();
    } else if (event.key === notificationKey) {
      commitActiveText();
      void controller.synchronize();
    } else if (event.key === cacheKey && !controller.getSnapshot().directory)
      controller.acceptBrowserState(
        loadResearchNotebook(browserStorage, cacheKey),
      );
  };
  const focus = () => {
    commitActiveText();
    void controller.synchronize();
  };
  const commitActiveText = () => {
    const active = document.activeElement;
    if (
      active instanceof HTMLElement &&
      (active.isContentEditable ||
        active instanceof HTMLTextAreaElement ||
        active.hasAttribute("data-research-commit-on-blur") ||
        active.hasAttribute("data-research-text-picker-search")) &&
      active.closest('[data-testid="research-notebook"]')
    )
      active.blur();
    controller.commitSettingsDrafts();
  };
  const visibility = () => {
    if (document.hidden) {
      commitActiveText();
      void controller.flush("automatic").catch(() => {});
    } else {
      commitActiveText();
      void controller.synchronize();
    }
  };
  const beforeUnload = (event: BeforeUnloadEvent) => {
    commitActiveText();
    if (controller.hasUnsavedChanges()) {
      event.preventDefault();
      event.returnValue = "";
    }
  };
  let listening = false;
  let syncTimer: ReturnType<typeof setInterval> | undefined;
  let syncing = false;
  const syncCloud = async () => {
    const local = controller.getSnapshot();
    if (!listening || syncing || document.hidden || local.busy || local.status !== "saved" || !local.directory || controller.hasUnsavedChanges()) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && (active.isContentEditable || active.matches("textarea, input"))) return;
    syncing = true;
    try {
      if ((await requestCloudSync(libraryId, "status")).phase !== "bound" || !listening) return;
      const status = await requestCloudSync(libraryId, "sync");
      if (listening && !controller.hasUnsavedChanges()) await controller.synchronize();
      window.dispatchEvent(new CustomEvent(cloudSyncEvent, { detail: { id: libraryId, status } }));
    } catch (cause) {
      window.dispatchEvent(new CustomEvent(cloudSyncEvent, { detail: { id: libraryId, error: cause instanceof Error ? cause.message : undefined } }));
    } finally { syncing = false; }
  };
  let watchingBrowser = false;
  const watchBrowser = () => {
    if (watchingBrowser) return;
    watchingBrowser = true;
    window.addEventListener("storage", storage);
    // Inactive sessions do not receive changes from other windows.
    refreshAutosave();
  };
  const start = () => {
    if (listening) return;
    listening = true;
    watchBrowser();
    window.addEventListener("focus", focus);
    window.addEventListener("beforeunload", beforeUnload);
    window.addEventListener("pagehide", commitActiveText);
    document.addEventListener("visibilitychange", visibility);
    syncTimer = setInterval(() => void syncCloud(), 15000);
  };
  const stop = () => {
    listening = false;
    watchingBrowser = false;
    clearInterval(syncTimer);
    window.removeEventListener("storage", storage);
    window.removeEventListener("focus", focus);
    window.removeEventListener("beforeunload", beforeUnload);
    window.removeEventListener("pagehide", commitActiveText);
    document.removeEventListener("visibilitychange", visibility);
  };
  const refreshBrowser = () => {
    if (!controller.getSnapshot().directory)
      controller.acceptBrowserState(
        loadResearchNotebook(browserStorage, cacheKey),
      );
  };
  return {
    controller,
    start,
    stop,
    watchBrowser,
    refreshBrowser,
    dispose() {
      stop();
      controller.dispose();
    },
  };
}
export type LibrarySession = ReturnType<typeof createLibrarySession>;
