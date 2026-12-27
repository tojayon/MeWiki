import { ArrowUpRight, X } from "lucide-react";
import { useContext, useEffect, useRef, type RefObject } from "react";
import type { FormulaDerivationReference, ResearchNotebookState } from "../domain/researchNotebook.ts";
import { noteEmbedSelectionError, resolveNoteEmbed } from "../domain/researchNoteEmbed.ts";
import { t } from "../i18n/locale.ts";
import { useLocale } from "../i18n/react.ts";
import { useNoteBody } from "../state/useIndexedNotes.ts";
import { ResearchNoteLinkContext } from "./ResearchNoteLinkContext.ts";
import { ResearchReferenceBlocks } from "./ResearchReadOnlyContent.tsx";
import { useFormulaPopover } from "./useFormulaPopover.ts";
import "./FormulaDerivationReferences.css";

export default function ResearchNoteContentPreview({ state, owner, reference, triggerRef, id, onClose }: {
  state: ResearchNotebookState;
  owner?: { noteId: string; blockId: string };
  reference: FormulaDerivationReference;
  triggerRef: RefObject<HTMLElement | null>;
  id: string;
  onClose: (restoreFocus?: boolean) => void;
}) {
  useLocale();
  const links = useContext(ResearchNoteLinkContext);
  const ref = useRef<HTMLDivElement>(null);
  const source = resolveNoteEmbed(state.notes, reference);
  const loading = useNoteBody(source.note);
  const error = loading ?? noteEmbedSelectionError(state.notes, owner, reference, false);
  useFormulaPopover({ ref, triggerRef, getAnchor: () => triggerRef.current?.getBoundingClientRect() ?? { left: 0, top: 0, bottom: 0 }, onCancel: onClose });
  useEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);
  const openNote = (noteId: string, blockId?: string) => {
    links?.openNote(noteId, blockId, triggerRef.current ?? undefined);
    onClose();
  };
  return <div ref={ref} className="formula-derivation-preview" id={id} popover="manual" role="dialog"
    aria-label={reference.title} tabIndex={-1}>
    <header>
      <strong>{source.note?.title || t("来源笔记")}</strong>
      <button type="button" data-ui="icon-action" aria-label={t("打开来源")} title={t("打开来源")}
        disabled={!source.note || !links || !!loading} onClick={() => openNote(reference.sourceNoteId, source.items.find(item => item.block)?.id)}>
        <ArrowUpRight size={16} />
      </button>
      <button type="button" data-ui="icon-action" aria-label={t("关闭")} title={t("关闭")} onClick={() => onClose(true)}>
        <X size={15} />
      </button>
    </header>
    <div className="formula-derivation-content is-readonly">
      <ResearchReferenceBlocks source={source} error={error} state={state} onOpenNote={openNote} />
    </div>
  </div>;
}
