import { useContext, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { BookmarkPlus, Pencil, Plus, Search, X } from "lucide-react";
import { t } from "../i18n/locale.ts";
import { useLocale } from "../i18n/react.ts";
import { citationDoiUrl, literatureDoiKey, literatureReferenceLabel, normalizeLiteratureEntry, searchLiterature, type ResearchCitationItem, type ResearchLiteratureEntry, type ResearchCitationBlock as CitationBlock } from "../domain/researchCitation.ts";
import { useLibraryWorkspace } from "../state/LibraryWorkspaceContext.ts";
import { useResearchContentLibrary } from "../state/ResearchContentLibraryContext.ts";
import { ResearchNoteLinkContext } from "./ResearchNoteLinkContext.ts";
import ResearchCitationBlock from "./ResearchCitationBlock.tsx";
import ResearchMarkdown from "./ResearchMarkdown.tsx";
import { ieeeLiteratureEntryMarkdown } from "../domain/researchCitation.ts";
import DeviceInspectorModal from "./DeviceInspectorModal.tsx";
import { ResearchMediaInlineLink } from "./ResearchMediaInline.tsx";
import { ResearchPdfWindowContext } from "./ResearchPdfWindowContext.ts";
import { useFormulaPopover } from "./useFormulaPopover.ts";
import "./ResearchLiterature.css";

export function ResearchBibliography({ numbers, entries }: {
  numbers: ReadonlyMap<string, number>;
  entries: readonly ResearchLiteratureEntry[];
}) {
  useLocale();
  if (!numbers.size) return null;
  const byId = new Map(entries.map(entry => [entry.id, entry]));
  const heading = t("参考文献");
  return <section className="research-bibliography research-markdown" aria-label={heading}>
    <h2>{heading}</h2>
    <ol>{[...numbers].map(([id, number]) => {
      const entry = byId.get(id);
      return <li key={id}>
        <span aria-hidden="true">[{number}]</span>
        <div>{entry ? <ResearchMarkdown text={ieeeLiteratureEntryMarkdown(entry)} inline /> : t("文献未收录")}</div>
      </li>;
    })}</ol>
  </section>;
}

function useSaveLiterature() {
  const { session } = useLibraryWorkspace();
  return (draft: ResearchLiteratureEntry, collect = false) => {
    const entry = normalizeLiteratureEntry(draft);
    if (!entry.title?.trim() && !entry.doi) throw new Error(t("请填写文献标题或 DOI。"));
    const live = session.controller.getSnapshot();
    if (live.busy || live.status === "loading") throw new Error(t("资料库正在加载，请稍后重试。"));
    const entries = live.notebook.literature ?? [];
    const doi = literatureDoiKey(entry.doi);
    if (collect && entries.some(item => item.id === entry.id)) return false;
    if (doi && entries.some(item => item.id !== entry.id && literatureDoiKey(item.doi) === doi)) {
      if (collect) return false;
      throw new Error(t("文献库已有该 DOI。"));
    }
    session.controller.setState(current => ({
      ...current,
      literature: entries.some(item => item.id === entry.id)
        ? entries.map(item => item.id === entry.id ? entry : item)
        : [...entries, entry],
    }));
    return true;
  };
}

export function CollectLiterature({ block }: { block: CitationBlock }) {
  const save = useSaveLiterature();
  const [status, setStatus] = useState("");
  const label = t("收录到文献库");
  return <>
    <button type="button" data-ui="icon-action" aria-label={label} title={label} onClick={() => {
      try {
        const entry = normalizeLiteratureEntry({ ...block, id: block.id });
        setStatus(save(entry, true) ? t("已收录到文献库") : t("该文献已收录。"));
      } catch (error) { setStatus(error instanceof Error ? error.message : String(error)); }
    }}><BookmarkPlus size={15} /></button>
    {status && <span className="research-literature-collect-status" role="status">{status}</span>}
  </>;
}

export default function ResearchLiterature() {
  useLocale();
  const { notebook, busy } = useResearchContentLibrary();
  const save = useSaveLiterature();
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<ResearchLiteratureEntry | null>(null);
  const [error, setError] = useState("");
  const entries = searchLiterature(notebook.literature ?? [], query);
  const opener = useRef<HTMLButtonElement | null>(null);
  const addButton = useRef<HTMLButtonElement | null>(null);
  const edit = (entry: ResearchLiteratureEntry, trigger: HTMLButtonElement) => {
    opener.current = trigger;
    setDraft(entry);
    setError("");
  };
  useLayoutEffect(() => {
    if (draft || !opener.current) return;
    // The portal unmounts without a native dialog.close(). Restore keyboard
    // focus after removal, even when an edited title no longer matches the filter.
    const target = opener.current.isConnected ? opener.current : addButton.current;
    opener.current = null;
    target?.focus({ preventScroll: true });
  }, [draft]);
  const close = () => setDraft(null);
  return <aside id="research-literature-sidebar" className="research-notebook-sidebar research-literature-sidebar" aria-label={t("文献库")}>
    <div className="research-literature-bar">
      <input type="search" aria-label={t("搜索文献")} placeholder={t("搜索文献")} value={query} onChange={event => setQuery(event.target.value)} />
      <button type="button" data-ui="icon-action" aria-label={t("新增文献")} title={t("新增文献")} disabled={busy}
        ref={addButton} onClick={event => edit({ id: crypto.randomUUID() }, event.currentTarget)}><Plus size={16} /></button>
    </div>
    <ul className="research-literature-list">
      {entries.map(entry => <li key={entry.id}><button type="button" onClick={event => edit(entry, event.currentTarget)} disabled={busy}>
        <span><strong>{entry.title || entry.doi}</strong><small>{[entry.authors, entry.year, entry.venue].filter(Boolean).join(" · ")}</small></span>
        <Pencil size={14} />
      </button></li>)}
    </ul>
    {!entries.length && <p role="status">{query.trim() ? t("未找到文献") : t("文献库为空")}</p>}
    {draft && createPortal(<DeviceInspectorModal open title={t("文献资料")} className="research-literature-dialog" onClose={close}>
      <ResearchCitationBlock block={{ ...draft, type: "citation" }} onPatch={patch => setDraft(current => current ? { ...current, ...patch } : current)} libraryEntry />
      {error && <p role="alert">{error}</p>}
      <footer><button type="button" onClick={close}>{t("取消")}</button>
        <button type="button" disabled={busy} onClick={() => {
          try { save(draft); close(); }
          catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
        }}>{t("保存")}</button></footer>
    </DeviceInspectorModal>, document.body)}
  </aside>;
}

export function ResearchLiteraturePicker({ entries, initial = [], popup, getAnchor, onCancel, onApply }: {
  entries: readonly ResearchLiteratureEntry[];
  initial?: readonly ResearchCitationItem[];
  popup: RefObject<HTMLDivElement | null>;
  getAnchor: () => { left: number; top: number; bottom: number };
  onCancel: (restore?: boolean, target?: EventTarget | null) => void;
  onApply: (items: ResearchCitationItem[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(() => new Map(initial.map(item => [item.id, item.page?.toString() ?? ""])));
  const results = searchLiterature(entries, query);
  const update = (id: string, page?: string) => setSelected(previous => {
    const next = new Map(previous);
    if (page === undefined) next.delete(id); else next.set(id, page);
    return next;
  });
  const invalid = [...selected.values()].some(page => page && (!/^[1-9]\d*$/.test(page) || !Number.isSafeInteger(Number(page))));
  useFormulaPopover({ ref: popup, getAnchor, onCancel });
  return <div ref={popup} popover="manual" role="dialog" aria-label={t("文献引用")} className="research-literature-popover research-literature-picker research-selection-popup">
    <header><label className="research-literature-search"><Search size={15} aria-hidden="true" /><input type="search" data-ui="search-input" autoFocus aria-label={t("搜索文献")} placeholder={t("搜索文献")} value={query} onChange={event => setQuery(event.target.value)} /></label>
      <button type="button" data-ui="icon-action" aria-label={t("关闭")} title={t("关闭")} onClick={() => onCancel(true)}><X size={15} /></button></header>
    <ul className="research-literature-results">
      {results.map(entry => <li key={entry.id}><label>
        <input type="checkbox" checked={selected.has(entry.id)} disabled={!selected.has(entry.id) && selected.size >= 100}
          onChange={event => update(entry.id, event.target.checked ? "" : undefined)} />
        <span><strong>{entry.title || entry.doi}</strong><small>{[entry.authors, entry.year, entry.venue].filter(Boolean).join(" · ")}</small></span>
      </label>{selected.has(entry.id) && <input type="number" min={1} step={1} aria-label={t("PDF 页码（可选）")} placeholder={t("页码")} value={selected.get(entry.id)}
        onChange={event => update(entry.id, event.target.value)} />}</li>)}
      {initial.filter(item => !entries.some(entry => entry.id === item.id)).map(item => <li key={item.id}><label>
        <input type="checkbox" checked={selected.has(item.id)} onChange={event => update(item.id, event.target.checked ? item.page?.toString() ?? "" : undefined)} />
        {t("文献未收录")}
      </label></li>)}
    </ul>
    {!results.length && <p className="research-literature-empty" role="status">{entries.length ? t("未找到文献") : t("文献库为空")}</p>}
    <footer><button type="button" className="research-literature-apply" disabled={invalid || !selected.size && !initial.length} onClick={() =>
      onApply([...selected].map(([id, page]) => ({ id, ...(page ? { page: Number(page) } : {}) })))}>
      {initial.length ? t("更新文献引用") : t("插入文献引用")} {selected.size || ""}
    </button></footer>
  </div>;
}

function LiteratureDetails({ items, target, onClose }: { items: ResearchCitationItem[]; target: HTMLElement; onClose: (restore?: boolean) => void }) {
  const context = useContext(ResearchNoteLinkContext);
  const openPdf = useContext(ResearchPdfWindowContext);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLElement>(target);
  useFormulaPopover({ ref, triggerRef, getAnchor: () => target.getBoundingClientRect(), onCancel: onClose });
  useLayoutEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);
  return <div ref={ref} tabIndex={-1} popover="manual" role="dialog" aria-label={t("引用的文献")} className="research-literature-popover research-literature-details research-selection-popup"
    onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(true); } }}>
    <ul className="research-literature-results">
      {items.map(({ id, page }) => {
        const entry = context?.state.literature?.find(item => item.id === id);
        const link = entry?.doi ? citationDoiUrl(entry.doi) : entry?.url;
        const pdf = entry?.pdf;
        return <li key={id}><div>
          <strong>{context?.citationNumbers?.get(id) ?? "?"}. {entry?.title || entry?.doi || t("文献未收录")}</strong>
          <small>{[entry?.authors, entry?.year, entry?.venue, page ? t("页码") + " " + page : undefined].filter(Boolean).join(" · ")}</small>
          <div className="research-literature-links">
            {link && <a href={link} target="_blank" rel="noopener noreferrer">{entry?.doi ? "DOI" : t("来源网页")}</a>}
            {pdf?.type === "asset" && <ResearchMediaInlineLink href={"webbench-asset:" + pdf.assetId + "#page=" + (page ?? 1)} pdfReturnFocus={target} onOpenPdf={() => onClose(true)}>{t("PDF 原文")}</ResearchMediaInlineLink>}
            {pdf?.type === "url" && <a href={pdf.url.split("#")[0] + "#page=" + (page ?? 1)} target="_blank" rel="noopener noreferrer" onClick={event => {
              if (!openPdf || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              openPdf({ source: pdf, name: entry?.pdfName || entry?.title || t("PDF 原文"), page: page ?? 1, returnFocus: target });
              onClose(true);
            }}>{t("PDF 原文")}</a>}
          </div>
        </div></li>;
      })}
    </ul>
  </div>;
}

export function ResearchLiteratureReference({ href, items, staticView }: { href?: string; items: ResearchCitationItem[]; staticView?: boolean }) {
  const context = useContext(ResearchNoteLinkContext);
  const [target, setTarget] = useState<HTMLButtonElement | null>(null);
  const label = literatureReferenceLabel(items, context?.citationNumbers ?? new Map(), t("页"));
  if (staticView) return <span>{label}</span>;
  return <>
    <button type="button" className="research-literature-reference" data-reference-href={href} aria-haspopup="dialog" aria-expanded={!!target}
      onClick={event => { event.stopPropagation(); setTarget(target ? null : event.currentTarget); }}>{label}</button>
    {target && createPortal(<LiteratureDetails items={items} target={target} onClose={restore => {
      if (restore) target.focus({ preventScroll: true });
      setTarget(null);
    }} />, target.closest("dialog") ?? document.body)}
  </>;
}
