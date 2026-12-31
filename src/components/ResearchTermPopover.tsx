import { useContext, useLayoutEffect, useRef, useState } from "react";
import { BookOpen, Check, Eye, X } from "lucide-react";
import { researchTermAtoms, resolveTermReferenceSymbol, termReferenceMarkdown, type ResearchTermEntry, type TermReferenceSelection } from "../domain/researchTerms.ts";
import { t } from "../i18n/locale.ts";
import { useLocale } from "../i18n/react.ts";
import ResearchMathText from "./ResearchMathText.tsx";
import { useFormulaPopover } from "./useFormulaPopover.ts";
import { termReferenceFormOptions, termReferenceOptionValue } from "./researchTermReferenceForms.ts";
import { ResearchNoteLinkContext } from "./ResearchNoteLinkContext.ts";
import { ResearchTermReferenceSymbolPreview, ResearchTermReferenceSymbolToggle, ResearchTermSymbolLink } from "./ResearchTermReferenceSymbol.tsx";
import "./ResearchNotebook.css";

export default function ResearchTermPopover({ entry, target, onCancel, selection, onApplyDisplay }: {
  entry: ResearchTermEntry;
  target: HTMLElement;
  onCancel: (restoreFocus?: boolean, nextTarget?: EventTarget | null) => void;
  selection?: TermReferenceSelection;
  onApplyDisplay?: (replacement: string) => boolean;
}) {
  useLocale();
  const symbols = useContext(ResearchNoteLinkContext)?.symbols ?? [];
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef(target);
  const displayButton = useRef<HTMLButtonElement>(null), displaySelect = useRef<HTMLSelectElement>(null);
  const [draft, setDraft] = useState<string | null>(null), [failed, setFailed] = useState(false);
  const [symbolId, setSymbolId] = useState(selection?.symbolId);
  const editing = draft !== null;
  const current = termReferenceOptionValue(selection ?? { form: "name" });
  const forms = onApplyDisplay ? termReferenceFormOptions(entry) : [];
  const selected = forms.find(option => option.value === (draft ?? current) && !option.disabled) ?? forms[0];
  const pinned = symbolId === selection?.symbolId ? selection?.symbolBindings : undefined;
  const dirty = selected?.value !== current || symbolId !== selection?.symbolId;
  const atoms = researchTermAtoms(entry);
  const visibleSymbolId = selection?.symbolId ?? entry.symbolId;
  const visibleSymbol = resolveTermReferenceSymbol({ form: "name", symbolId: visibleSymbolId, symbolBindings: selection?.symbolId ? selection.symbolBindings : entry.symbolBindings }, symbols);
  useFormulaPopover({ ref, triggerRef, getAnchor: () => target.getBoundingClientRect(), onCancel });
  useLayoutEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  }, []);
  useLayoutEffect(() => { if (editing) displaySelect.current?.focus({ preventScroll: true }); }, [editing]);
  return <div ref={ref} className="research-formula-inline-editor research-term-popover" popover="manual" role="dialog" tabIndex={-1} aria-label={t("术语解释")}>
    <header className="research-reference-action-heading">
      <h2 className="research-term-popover-title">{entry.name}</h2>
      <div className="research-reference-actions">
        {onApplyDisplay && <>
          <button ref={displayButton} type="button" className="research-reference-action" aria-expanded={editing} aria-label={t("显示形式")} title={t("术语引用形式")} onClick={() => {
            setDraft(editing ? null : current); setSymbolId(selection?.symbolId); setFailed(false);
          }}><Eye size={14} aria-hidden="true" />{t("显示")}</button>
          <ResearchTermReferenceSymbolToggle term={entry} symbolId={symbolId} onChange={next => {
            setDraft(draft ?? current); setSymbolId(next); setFailed(false);
          }} />
        </>}
        <button type="button" className="research-reference-action" aria-label={t("打开词典词条")} title={t("打开词典词条")}
          onClick={() => { onCancel(); window.dispatchEvent(new CustomEvent("research-dictionary-open", { detail: { kind: "term", id: entry.id } })); }}><BookOpen size={14} aria-hidden="true" />{t("词条")}</button>
      </div>
    </header>
    <p className="research-term-popover-meaning"><ResearchMathText text={entry.meaning} /></p>
    {onApplyDisplay && <>
      {editing && selected && <form className="research-term-display-form" onSubmit={event => {
        event.preventDefault();
        if (dirty) setFailed(!onApplyDisplay(termReferenceMarkdown(entry, { ...selected.selection, symbolId, symbolBindings: pinned })));
      }}>
        <label className="research-reference-field"><span>{t("术语引用形式")}</span>
          <select ref={displaySelect} value={selected.value} onChange={event => { setDraft(event.target.value); setFailed(false); }}>
            {forms.map(option => <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>)}
          </select>
        </label>
        <ResearchTermReferenceSymbolPreview term={entry} selection={{ ...selected.selection, symbolBindings: pinned }} symbolId={symbolId} />
        {failed && <p role="status">{t("无法保存此处引用，请关闭面板后重试。")}</p>}
        <div className="research-reference-actions">
          <button type="button" className="research-reference-action" title={t("取消")} onClick={() => { displayButton.current?.focus({ preventScroll: true }); setDraft(null); setSymbolId(selection?.symbolId); setFailed(false); }}><X size={14} aria-hidden="true" />{t("取消")}</button>
          <button type="submit" className="research-reference-action is-primary" aria-label={t("应用引用修改")} title={t("应用引用修改")} disabled={!dirty}><Check size={14} aria-hidden="true" />{t("保存")}</button>
        </div>
      </form>}
    </>}
    <section className="research-term-popover-atoms" aria-label={t("原子词汇解释")}>
      <h3>{t("原子词汇解释")}</h3>
      {atoms.map(atom => <article className="research-term-popover-atom" key={atom.id}>
        <h4>{atom.text}</h4>
        <p>{atom.meaning}</p>
      </article>)}
    </section>
    {(entry.englishName || entry.englishAbbreviation || entry.chineseAbbreviation || entry.aliases.length > 0 || entry.scope || visibleSymbolId) && <dl className="research-term-popover-meta">
      {visibleSymbolId && <><dt>{selection?.symbolId ? t("此处引用的符号") : t("关联符号")}</dt><dd>{visibleSymbol
        ? <ResearchTermSymbolLink symbol={visibleSymbol} onOpen={() => { onCancel(); window.dispatchEvent(new CustomEvent("research-dictionary-open", { detail: { kind: "symbol", id: visibleSymbol.entry.id } })); }} />
        : t("词典符号已移除")}</dd></>}
      {entry.englishName && <><dt>{t("英文名称")}</dt><dd>{entry.englishName}</dd></>}
      {entry.englishAbbreviation && <><dt>{t("英文缩写")}</dt><dd>{entry.englishAbbreviation}</dd></>}
      {entry.chineseAbbreviation && <><dt>{t("中文缩写")}</dt><dd>{entry.chineseAbbreviation}</dd></>}
      {entry.aliases.length > 0 && <><dt>{t("别名")}</dt><dd>{entry.aliases.join("、")}</dd></>}
      {entry.scope && <><dt>{t("适用范围")}</dt><dd className="research-term-scope">{entry.scope}</dd></>}
    </dl>}
  </div>;
}
