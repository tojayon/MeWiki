import { useContext, useEffect, useMemo, useState } from "react";
import { LibraryWorkspaceContext } from "./LibraryWorkspaceContext.ts";
import {
  deferredDependencies,
  isDeferredNote,
} from "../domain/researchNoteCatalog.ts";
import type { ResearchNote } from "../domain/researchNotebook.ts";
import type { ResearchNoteBacklink } from "../domain/researchNoteLinks.ts";

type Match = {
  key: string;
  error?: string;
  matches: Map<string, ResearchNoteBacklink | true>;
};

/** Query the saved revision, then overlay pending changes using the same domain functions. */
export function useIndexedNotes(
  kind: "search" | "backlinks",
  query: string,
  notes?: readonly ResearchNote[],
) {
  const controller = useContext(LibraryWorkspaceContext)?.session.controller;
  const revision = controller?.getSnapshot().revision;
  const directory = controller?.getSnapshot().directory;
  const [result, setResult] = useState<Match>();
  const key = JSON.stringify([directory, revision, kind, query]);
  const indexed =
    !!query && !!revision && !!controller?.query() && !!controller.client[kind];
  useEffect(() => {
    const binding = controller?.query();
    if (!indexed || !binding || !revision) return;
    let active = true;
    const lookup = async () => {
      const matches: Match["matches"] = new Map();
      if (kind === "search") {
        for (const id of await controller!.client.search!({
          ...binding,
          text: query,
        }))
          matches.set(id, true);
      } else {
        for (const item of await controller!.client.backlinks!({
          ...binding,
          target: query,
        }))
          matches.set(item.noteId, item);
      }
      if (active) setResult({ key, matches });
    };
    void lookup().catch((cause) => {
      if (active)
        setResult({
          key,
          matches: new Map(),
          error: cause instanceof Error ? cause.message : "读取索引失败。",
        });
    });
    return () => {
      active = false;
    };
  }, [controller, key, indexed, kind, revision, query]);
  return useMemo(() => {
    const ready = indexed && result?.key === key;
    const changed =
      indexed && notes ? new Set(controller!.changedNotes(notes)) : undefined;
    return {
      error: ready ? (result.error ?? "") : "",
      pending: indexed && !ready,
      match(note: ResearchNote) {
        if (!indexed || (changed?.has(note) && !isDeferredNote(note)))
          return undefined;
        if (!ready || result.error)
          return isDeferredNote(note) ? false : undefined;
        return result.matches.get(note.id) ?? false;
      },
    };
  }, [indexed, controller, key, notes, result]);
}

/** Only resolve unconnected formula definitions when their selector or inspector opens. */
export function useFormulaDefinitions(notes: readonly ResearchNote[]) {
  return useNoteCollection(notes, "formulas");
}

export function useNoteCollection(
  notes: readonly ResearchNote[] | undefined,
  scope: "all" | "formulas" = "all",
) {
  const controller = useContext(LibraryWorkspaceContext)?.session.controller;
  const missing = useMemo(
    () =>
      notes
        ?.filter((note) =>
          scope === "formulas"
            ? deferredDependencies(note)?.hasResults
            : isDeferredNote(note),
        )
        .map((note) => note.id) ?? [],
    [notes, scope],
  );
  useEffect(() => {
    if (controller && missing.length)
      void controller.loadNotes(missing).catch(() => {});
  }, [controller, missing]);
  return missing.length && controller
    ? (controller.getSnapshot().loadError ?? "正在读取本地资料库…")
    : undefined;
}

/** Selection panels can also be mounted on a frozen read-only surface. */
export function useNoteBody(note?: ResearchNote) {
  const controller = useContext(LibraryWorkspaceContext)?.session.controller;
  const pending = !!note && isDeferredNote(note);
  const id = note?.id;
  useEffect(() => {
    if (pending && id && controller)
      void controller.loadNotes([id]).catch(() => {});
  }, [controller, id, pending]);
  return pending
    ? (controller?.getSnapshot().loadError ?? "正在读取本地资料库…")
    : undefined;
}
