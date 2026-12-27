import { useContext, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { countNoteWords } from "../domain/researchWordCount.ts";
import type { ResearchNote } from "../domain/researchNotebook.ts";
import { formatNumber, t } from "../i18n/locale.ts";
import { useLocale } from "../i18n/react.ts";
import { createDraftCounter, DraftContext } from "./useWordCountDraft.ts";

export function WordCountScope({ noteId, children }: { noteId: string; children: ReactNode }) {
  const counter = useMemo(() => createDraftCounter(noteId), [noteId]);
  return <DraftContext.Provider value={counter}>{children}</DraftContext.Provider>;
}

export function ResearchWordCount({ note }: { note: ResearchNote }) {
  useLocale();
  const counter = useContext(DraftContext)!;
  const delta = useSyncExternalStore(counter.subscribe, counter.read, counter.read);
  const words = useMemo(() => countNoteWords(note.blocks), [note.blocks]);
  const count = formatNumber(Math.max(0, words + (counter.noteId === note.id ? delta : 0)));
  return <span className="research-note-word-count" data-testid="research-note-word-count"
    title={t("正文字数，汉字按字，英文和数字按词统计")}>{t`${count} 字`}</span>;
}
