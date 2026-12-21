import { ArrowUpRight, Link2, Plus, Settings2, Trash2, X } from "lucide-react";
import { memo, useContext, useEffect, useId, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { FormulaAddress } from "../domain/researchFormulaLinks.ts";
import type { FormulaDerivationReference, ResearchNotebookState } from "../domain/researchNotebook.ts";
import { noteEmbedSelectionError, resolveNoteEmbed } from "../domain/researchNoteEmbed.ts";
import { t } from "../i18n/locale.ts";
import { useLocale } from "../i18n/react.ts";
import { ResearchNoteContentPicker } from "./ResearchNoteEmbedPicker.tsx";
import { ResearchNoteLinkContext } from "./ResearchNoteLinkContext.ts";
import { ResearchReferenceBlocks } from "./ResearchReadOnlyContent.tsx";
import { useFormulaPopover } from "./useFormulaPopover.ts";
import "./FormulaDerivationReferences.css";

interface ReferenceProps {
  state: ResearchNotebookState;
  owner: FormulaAddress;
  references: FormulaDerivationReference[];
}

const DerivationSource = memo(function DerivationSource({ notes, sourceNoteId, blockIds }: Pick<ResearchNotebookState, "notes"> & Pick<FormulaDerivationReference, "sourceNoteId" | "blockIds">) {
  useLocale();
  const { note, items } = resolveNoteEmbed(notes, { sourceNoteId, blockIds });
  const missing = items.some(item => !item.block);
  return <span className={missing ? "is-missing" : undefined}>
    {missing ? t("来源笔记或所选内容已删除，请重新选择。")
      : t`${note?.title || t("未命名笔记")} · ${blockIds.length} 项`}
  </span>;
});

export const FormulaDerivationSettings = memo(function FormulaDerivationSettings({ state, owner, references, onChange, picking, onPick }: ReferenceProps & {
  onChange: (next: FormulaDerivationReference[]) => void;
  picking: number | null;
  onPick: (index: number | null) => void;
}) {
  useLocale();
  const list = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const initial = picking === null ? undefined : references[picking];
  const pick = (index: number, button: HTMLButtonElement) => {
    trigger.current = button;
    onPick(index);
  };
  const close = () => {
    onPick(null);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  };
  return <div className="formula-derivation-settings" role="group" aria-label={t("推导依据")} ref={list}>
    <button type="button" className="formula-derivation-add" onClick={event => pick(references.length, event.currentTarget)}>
      <Plus size={14} aria-hidden="true" />{t("添加推导依据")}
    </button>
    {references.map((reference, index) => {
      return <div className="formula-derivation-row" key={index}>
        <input type="text" aria-label={t`依据标题 ${index + 1}`} placeholder={t("依据标题")} maxLength={1000}
          value={reference.title} onChange={event => {
            const title = event.currentTarget.value;
            onChange(references.map((item, i) => i === index ? { ...item, title } : item));
          }} />
        <button type="button" data-ui="icon-action" aria-label={t`修改依据范围 ${index + 1}`} title={t("修改引用范围")}
          onClick={event => pick(index, event.currentTarget)}><Settings2 size={15} /></button>
        <button type="button" data-ui="icon-action" data-tone="danger" aria-label={t`移除推导依据 ${index + 1}`} title={t("移除引用")}
          onClick={() => onChange(references.filter((_, i) => i !== index))}><Trash2 size={14} /></button>
        <DerivationSource notes={state.notes} sourceNoteId={reference.sourceNoteId} blockIds={reference.blockIds} />
      </div>;
    })}
    {picking !== null && createPortal(<ResearchNoteContentPicker state={state} initial={initial}
      title={t("推导依据")} testId="formula-derivation-picker" actionLabel={t("确认选择")}
      validateSelection={selection => noteEmbedSelectionError(state.notes, { noteId: owner.noteId, blockId: owner.formulaId }, selection)}
      onClose={close} onSelect={({ sourceNoteId, blockIds, sourceTitle }) => {
        const next = [...references];
        const title = initial?.title ?? (sourceTitle?.trim() || t("未命名笔记")).slice(0, 1000);
        next[picking] = { title, sourceNoteId, blockIds };
        onChange(next);
        onPick(null);
        requestAnimationFrame(() => {
          const input = list.current?.querySelectorAll("input")[picking];
          input?.focus();
          input?.select();
        });
      }} />, document.body)}
  </div>;
});

function DerivationPreview({ state, owner, reference, triggerRef, id, onClose }: Omit<ReferenceProps, "references"> & {
  reference: FormulaDerivationReference;
  triggerRef: RefObject<HTMLButtonElement | null>;
  id: string;
  onClose: (restoreFocus?: boolean) => void;
}) {
  useLocale();
  const links = useContext(ResearchNoteLinkContext);
  const ref = useRef<HTMLDivElement>(null);
  const source = resolveNoteEmbed(state.notes, reference);
  const error = noteEmbedSelectionError(state.notes, { noteId: owner.noteId, blockId: owner.formulaId }, reference, false);
  useFormulaPopover({ ref, triggerRef, getAnchor: () => triggerRef.current!.getBoundingClientRect(), onCancel: onClose });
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
        disabled={!source.note || !links} onClick={() => openNote(reference.sourceNoteId, source.items.find(item => item.block)?.id)}>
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

export function FormulaDerivationReferences({ references, owner, state }: ReferenceProps) {
  useLocale();
  const [active, setActive] = useState<number | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const id = useId();
  const close = (restoreFocus = false) => {
    setActive(null);
    if (restoreFocus) triggerRef.current?.focus({ preventScroll: true });
  };
  return <div className="formula-derivation-links" role="group" aria-label={t("推导依据")}>
    {references.map(({ title }, index) => (
      <button key={index} type="button" title={title} aria-haspopup="dialog" aria-expanded={active === index}
        aria-controls={active === index ? id : undefined} onClick={event => {
          triggerRef.current = event.currentTarget;
          setActive(active === index ? null : index);
        }}>
        <Link2 size={14} aria-hidden="true" /><span>{title}</span>
      </button>
    ))}
    {active !== null && references[active] && <DerivationPreview key={active} id={id}
      state={state} owner={owner} reference={references[active]} triggerRef={triggerRef} onClose={close} />}
  </div>;
}
