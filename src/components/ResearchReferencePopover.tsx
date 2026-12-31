import { useNoteBody, useNoteCollection } from "../state/useIndexedNotes.ts";
import { useContext, useMemo, useRef, useState } from "react";
import { BookOpen, Check, ExternalLink, Trash2, X } from "lucide-react";
import { t, translate, localizeError } from "../i18n/locale.ts";
import { useLocale } from "../i18n/react.ts";
import { dictionaryReferenceBindings, dictionaryReferenceId, termForSymbol, termSymbolBindings, termReferenceMarkdown, termReferenceSelection } from "../domain/researchTerms.ts";
import { resolveSymbolEntry } from "../domain/researchDictionary.ts";
import { joinFormulaTex } from "../domain/formulaLatex.ts";
import { parseResearchNoteLink, researchNoteLinkMarkdown } from "../domain/researchNoteLinks.ts";
import { listResearchNoteAtoms, researchNoteAtomKey, researchNoteAtomLabels } from '../domain/researchNoteAtoms.ts';
import { flattenResearchBlocks } from "../domain/researchBlockTree.ts";
import { editedResearchSymbolReference, referenceAssetPattern, researchReferenceTokens, validatedInlineMathSource, type ResearchReferenceKind } from "../domain/researchReferenceEditor.ts";
import { ResearchNoteLinkContext } from "./ResearchNoteLinkContext.ts";
import { NoteReferenceLabel, NoteReferenceMode, ResearchNoteBlockOptions } from './ResearchNoteBlockOptions.tsx';
import { useNoteLinkBlocks } from './useNoteLinkBlocks.ts';
import ResearchSelectionField from "./ResearchSelectionField.tsx";
import { researchNoteChoice, researchSymbolChoice, researchTermChoice, type ResearchChoice } from "./researchChoices.ts";
import { useFormulaPopover } from "./useFormulaPopover.ts";
import { useResearchMediaSource } from "./useResearchMediaSource.ts";
import { ResearchMediaInlineLink } from "./ResearchMediaInline.tsx";
import ResearchMathText from "./ResearchMathText.tsx";
import { termReferenceFormOptions, termReferenceOptionValue } from "./researchTermReferenceForms.ts";
import { InlineSymbolDetailsContext, type InlineSymbolEdit } from "./ResearchInlineSymbolContext.ts";
import { ResearchTermReferenceSymbolPreview, ResearchTermReferenceSymbolToggle } from "./ResearchTermReferenceSymbol.tsx";

function FileSource({ href }: { href: string }) {
  const match = referenceAssetPattern.exec(href);
  const view = useResearchMediaSource(match ? { type: "asset", assetId: match[1] } : undefined);
  return <div className="research-reference-file-source"><p>{view.asset?.name ?? (view.loading ? t("正在读取") : t("附件未找到"))}</p>
    {view.error && <p role="status">{localizeError(view.error)}</p>}
    <ResearchMediaInlineLink href={href}>{t("打开引用来源")}</ResearchMediaInlineLink></div>;
}

type ReferenceTarget = { kind: ResearchReferenceKind; href: string; label: string }
  | { kind: "symbol"; inline: InlineSymbolEdit & { tex: string; source: string } };

export default function ResearchReferencePopover({ reference, target, onApply, onDelete, onConvert, onCancel }: {
  reference: ReferenceTarget; target: HTMLElement; onApply: (source: string) => void; onDelete?: () => void; onConvert?: (tex: string) => void; onCancel: (restore?: boolean, nextTarget?: EventTarget | null) => void;
}) {
  const locale = useLocale();
  const context = useContext(ResearchNoteLinkContext), ref = useRef<HTMLDivElement>(null), triggerRef = useRef(target);
  const kind = reference.kind, inline = "inline" in reference ? reference.inline : undefined;
  const href = "href" in reference ? reference.href : "", originalLabel = "label" in reference ? reference.label : "";
  const originalLink = kind === 'note' ? parseResearchNoteLink(href) : null;
  const originalId = inline?.entryId ?? (kind === "note" ? originalLink?.noteId ?? "" : kind === "file" ? referenceAssetPattern.exec(href)?.[1] ?? "" : dictionaryReferenceId(href) ?? "");
  const originalPage = referenceAssetPattern.exec(href)?.[2] ?? "";
  const [selected, setSelected] = useState(originalId), [form, setForm] = useState(() => termReferenceOptionValue(termReferenceSelection(href)));
  const [termSymbolId, setTermSymbolId] = useState(() => termReferenceSelection(href).symbolId);
  const [bindings, setBindings] = useState(() => inline?.bindings ?? dictionaryReferenceBindings(href));
  const [page, setPage] = useState(originalPage);
  const [multiple, setMultiple] = useState(!!originalLink?.blockIds);
  const [noteLabel, setNoteLabel] = useState(originalLink?.customLabel ? originalLabel : '');
  const [atomKey, setAtomKey] = useState(originalLink?.atom ? researchNoteAtomKey(originalLink.atom) : '');
  const term = context?.terms.find(item => item.id === selected), symbol = context?.symbols.find(item => item.id === selected), note = context?.notes.find(item => item.id === selected);
  const readingNote = useNoteBody(kind === "note" ? note : undefined);
  const readingFiles = useNoteCollection(kind === "file" ? context?.notes : undefined);
  const loading = readingNote || readingFiles;
  const atoms = kind === 'note' && note ? listResearchNoteAtoms(note.blocks) : [];
  const atom = atoms.find(item => researchNoteAtomKey(item) === atomKey);
  const selection = useNoteLinkBlocks(kind === 'note' ? note : undefined, originalLink?.blockIds);
  const files = useMemo(() => {
    const result = new Map<string, ResearchChoice>();
    if (kind !== "file") return result;
    for (const owner of context?.notes ?? []) for (const block of flattenResearchBlocks(owner.blocks)) {
      if (block.type === "media" && block.source?.type === "asset") result.set(block.source.assetId, { id: block.source.assetId, label: block.caption || block.alt || owner.title || translate("附件", [], locale), searchText: [owner.title, block.caption, block.alt].join(" "), tags: owner.tags });
      const texts = "text" in block && typeof block.text === "string" ? [block.text] : block.type === "list" ? block.items : [];
      for (const text of texts) for (const token of researchReferenceTokens(text)) {
        if (token.kind !== "file") continue;
        const assetId = referenceAssetPattern.exec(token.href)![1];
        if (!result.has(assetId)) result.set(assetId, { id: assetId, label: token.label, searchText: [owner.title, token.label].join(" "), tags: owner.tags });
      }
    }
    if (!result.has(originalId)) result.set(originalId, { id: originalId, label: originalLabel, searchText: originalLabel });
    return result;
  }, [context?.notes, kind, originalId, originalLabel, locale]);
  const choices = kind === "term" ? (context?.terms ?? []).map(researchTermChoice) : kind === "symbol" ? (context?.symbols ?? []).map(researchSymbolChoice) : kind === "note" ? (context?.notes ?? []).map(item => researchNoteChoice(item)) : [...files.values()];
  const formats = term ? termReferenceFormOptions(term) : [];
  const selectedForm = formats.find(item => item.value === form && !item.disabled)?.selection ?? { form: "name" as const };
  const pinned = selected === originalId && termSymbolId === termReferenceSelection(href).symbolId ? termReferenceSelection(href).symbolBindings : undefined;
  const symbolTex = symbol && resolveSymbolEntry(symbol, { ...Object.fromEntries(symbol.slots.map(slot => [slot.key, slot.defaultValue])), ...bindings }).tex;
  let inlineSource: string | null = null;
  if (inline && symbol && symbolTex) {
    if (selected === inline.entryId && symbol.slots.every(slot => (bindings[slot.key] ?? slot.defaultValue) === inline.bindings[slot.key])) {
      inlineSource = inline.source;
    } else if (validatedInlineMathSource(symbolTex)) {
      inlineSource = validatedInlineMathSource(joinFormulaTex([inline.tex.slice(0, inline.start), symbolTex, inline.tex.slice(inline.end)]), inline);
    }
  }
  const selectedHref = kind === "file" ? `webbench-asset:${selected}${page ? `#page=${page}` : ""}` : href;
  const validPage = !page || /^[1-9]\d*$/.test(page) && Number.isSafeInteger(Number(page));
  const canApply = !loading && (kind === "term" ? !!term : kind === "symbol" ? !!symbol && (!inline || inlineSource !== null) : kind === "note" ? !!note && (multiple ? selection.valid : !atomKey || !!atom) : !!selected && validPage);
  const apply = () => {
    if (!canApply) return;
    if (kind === "term" && term) onApply(termReferenceMarkdown(term, { ...selectedForm, symbolId: termSymbolId, symbolBindings: pinned }));
    else if (kind === "symbol" && symbol) onApply(inlineSource ?? editedResearchSymbolReference(symbol, bindings));
    else if (kind === "note" && note) onApply(researchNoteLinkMarkdown(note, multiple ? undefined : atom, { label: noteLabel, blockIds: multiple ? selection.selected : undefined }));
    else {
      let label = selected === originalId ? originalLabel : files.get(selected)?.label ?? originalLabel;
      if (selected !== originalId || page !== originalPage) {
        label = label.replace(/(?:\s*·\s*)?(?:第\s*\d+\s*页|\bPage\s+\d+)$/i, "").trimEnd() || t("附件");
        if (page) label += t` · 第 ${page} 页`;
      }
      onApply(`[${label.replace(/[\\[\]]/g, "\\$&")}](${selectedHref})`);
    }
  };
  useFormulaPopover({ ref, triggerRef, getAnchor: () => target.getBoundingClientRect(), onCancel: (restore = false, nextTarget) => {
    // A nested classified picker is part of this editing session.
    if (!restore && document.querySelector('.research-selection-popup:popover-open, .research-media-preview-dialog')) return;
    onCancel(restore, nextTarget);
  } });
  return <div ref={ref} className="research-reference-popover" data-note-editor={kind === 'note' ? multiple ? 'multiple' : 'single' : undefined}
    role="dialog" aria-label={t("编辑引用")} popover="manual"
    onPointerDown={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
    {loading && <p role="status">{t(loading)}</p>}
    <header><strong>{t("编辑引用")}</strong><button type="button" data-ui="icon-action" aria-label={t("关闭引用编辑")} onClick={() => onCancel(true)}><X size={15} /></button></header>
    <div className="research-reference-popover-body">
      <label className="research-reference-field"><span>{t("引用来源")}</span><ResearchSelectionField label={t("更换引用来源")} choices={choices} value={selected} storageKey={`mewiki:reference-${kind}-folds`} onChange={id => { if (id !== selected) { setBindings({}); setAtomKey(''); selection.setIds([]); setTermSymbolId(undefined); } setSelected(id); }} /></label>
      {kind === "term" && term && <>
        <p className="research-reference-description"><ResearchMathText text={term.meaning} /></p>
        {term.atoms?.map(atom => <p className="research-reference-atom-description" key={atom.id}><strong>{atom.text}</strong>{atom.meaning}</p>)}
        <label className="research-reference-field"><span>{t("术语引用形式")}</span><select aria-label={t("术语引用形式")} value={termReferenceOptionValue(selectedForm)} onChange={event => {
          setForm(event.target.value);
        }}>{formats.map(item => <option key={item.value} value={item.value} disabled={item.disabled}>{item.label}</option>)}</select></label>
        <div className="research-reference-actions"><ResearchTermReferenceSymbolToggle term={term} symbolId={termSymbolId} onChange={setTermSymbolId} /></div>
        <ResearchTermReferenceSymbolPreview term={term} selection={{ ...selectedForm, symbolBindings: pinned }} symbolId={termSymbolId} />
        <p className="research-reference-description">{t("不同位置可引用同一术语并分别选择显示形式；缺少的名称请在词典中填写。")}</p>
      </>}
      {kind === "symbol" && symbol && <><p className="research-reference-description"><ResearchMathText text={termForSymbol(context?.terms, symbol.id, termSymbolBindings(symbol, bindings))?.meaning ?? symbol.meaning} /></p>
        {symbol.slots.map(slot => <label className="research-reference-field" key={slot.key}><span>{slot.label}{slot.description ? ` · ${slot.description}` : ""}</span><input aria-label={t`本次引用：${slot.label}`} value={bindings[slot.key] ?? slot.defaultValue} onChange={event => setBindings(previous => ({ ...previous, [slot.key]: event.target.value }))} /></label>)}
        <p className="research-reference-preview"><InlineSymbolDetailsContext.Provider value={false}><ResearchMathText text={`$${symbolTex}$`} /></InlineSymbolDetailsContext.Provider></p>
        {inline && !inlineSource && <p role="status">{t("LaTeX 无法显示，请检查命令、括号和角标。")}</p>}
        {symbolTex && onConvert && <button type="button" className="research-reference-source-action" onClick={() => onConvert(symbolTex)}>{t("转为行内公式")}</button>}
      </>}
      {kind === 'note' && note && <>
        <NoteReferenceLabel value={noteLabel} onChange={setNoteLabel} onEnter={apply} />
        {!loading && (note.blocks.length > 0 || multiple || atomKey) && <div className="research-note-range">
          <div>
            <span>{t('引用内容')}</span>
            {multiple && <span aria-live="polite">{t`已选 ${selection.selected.length} 项`}</span>}
            <NoteReferenceMode active={multiple} onToggle={() => {
              if (!multiple && atom && !atom.childId && !selection.selected.length) selection.setIds([atom.blockId]);
              setMultiple(!multiple);
            }} />
          </div>
          {multiple ? <ResearchNoteBlockOptions key={note.id} note={note} selection={selection} onConfirm={apply} />
            : <div className="research-reference-field">
              <select aria-label={t('引用内容')} value={atomKey} onChange={event => { setAtomKey(event.target.value); selection.setIds([]); }}>
                <option value="">{t('引用整篇笔记')}</option>
                {atomKey && !atom && <option value={atomKey} disabled>{t('引用内容已移除')}</option>}
                {atoms.map(item => <option key={researchNoteAtomKey(item)} value={researchNoteAtomKey(item)}>{[...item.parentTitles, item.title, t(researchNoteAtomLabels[item.kind])].join(' · ')}</option>)}
              </select>
            </div>}
        </div>}
      </>}
      {kind === "file" && <><label className="research-reference-field"><span>{t("PDF 页码（可选）")}</span><input aria-label={t("PDF 页码（可选）")} type="number" min="1" step="1" value={page} aria-invalid={!validPage || undefined} onChange={event => setPage(event.target.value)} /></label><FileSource href={selectedHref} /></>}
      {kind !== "file" && !canApply && !(inline && symbol) && !(kind === 'note' && note && (multiple || loading)) && <p role="status">{t("引用来源已移除")}</p>}
      {(kind === "term" && term || kind === "symbol" && symbol) && <button type="button" className="research-reference-source-action" onClick={() => { onCancel(); window.dispatchEvent(new CustomEvent("research-dictionary-open", { detail: { kind, id: selected } })); }}><BookOpen size={14} />{t("打开词典词条")}</button>}
      {kind === "note" && note && <button type="button" className="research-reference-source-action" disabled={!canApply} onClick={() => { onCancel(); context?.openNote(note.id, multiple ? selection.selected[0] : atom?.blockId, target, multiple ? undefined : atom); }}><ExternalLink size={14} />{t("打开引用来源")}</button>}
    </div>
    <footer className="research-reference-actions">
      {onDelete && <button type="button" className="research-reference-action research-reference-remove" onClick={onDelete}><Trash2 size={14} />{t("删除此引用")}</button>}
      <span />
      <button type="button" className="research-reference-action" onClick={() => onCancel(true)}>{t("取消")}</button>
      <button type="button" className="research-reference-action is-primary" disabled={!canApply} onClick={apply}><Check size={14} aria-hidden="true" />{t("应用引用修改")}</button>
    </footer>
  </div>;
}
