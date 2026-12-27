import { useContext, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { BookmarkPlus, Download, FileInput, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { localizeError, t } from "../i18n/locale.ts";
import { useLocale } from "../i18n/react.ts";
import { citationDoiUrl, literatureCitationKey, literatureDoiKey, literatureEntryInUse, literatureReferenceLabel, normalizeLiteratureEntry, searchLiterature, type ResearchCitationItem, type ResearchLiteratureEntry, type ResearchCitationBlock as CitationBlock } from "../domain/researchCitation.ts";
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
import { useDeleteConfirmation } from "./useDeleteConfirmation.ts";
import { exportLiterature, LITERATURE_IMPORT_MAX_CHARS, planLiteratureImport, mergeLiteratureImports, parseLiteratureImport, type LiteratureExchangeFormat, type LiteratureImportRow } from "../domain/literatureExchange.ts";
import { literatureTypeLabel } from "./literatureTypeLabel.ts";
import "./ResearchLiterature.css";

const emptyLiterature: readonly ResearchLiteratureEntry[] = [];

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
    const citationKey = literatureCitationKey(entry.citationKey);
    if (collect && entries.some(item => item.id === entry.id)) return false;
    if (doi && entries.some(item => item.id !== entry.id && literatureDoiKey(item.doi) === doi)) {
      if (collect) return false;
      throw new Error(t("文献库已有该 DOI。"));
    }
    const previous = entries.find(item => item.id === entry.id);
    if (citationKey && citationKey !== literatureCitationKey(previous?.citationKey) && entries.some(item => item.id !== entry.id && literatureCitationKey(item.citationKey) === citationKey)) {
      if (collect) return false;
      throw new Error(t("文献库已有该引用键。"));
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
  const { session } = useLibraryWorkspace();
  const { notebook, busy } = useResearchContentLibrary();
  const confirmDelete = useDeleteConfirmation();
  const save = useSaveLiterature();
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<ResearchLiteratureEntry | null>(null);
  const [error, setError] = useState("");
  const [exchangeOpen, setExchangeOpen] = useState(false);
  const allEntries = notebook.literature ?? emptyLiterature;
  const entries = useMemo(() => searchLiterature(allEntries, query), [allEntries, query]);
  const draftId = draft?.id;
  const referenced = useMemo(() => Boolean(draftId && literatureEntryInUse(notebook, draftId)), [draftId, notebook]);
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
  const removeDraft = () => {
    if (!draft) return;
    const current = session.controller.getSnapshot();
    const existing = current.notebook.literature?.find(item => item.id === draft.id);
    if (!existing || current.busy || current.status === "loading") return;
    confirmDelete({ title: t("删除文献"), description: t`确定删除文献“${existing.title || existing.doi || t("文献待填写")}”吗？`, focusOnCancel: document.activeElement instanceof HTMLElement ? document.activeElement : undefined }, async () => {
      try {
        const snapshot = session.controller.getSnapshot();
        const fullNotebook = await session.controller.completeNotebook();
        const latest = session.controller.getSnapshot();
        if (latest.busy || latest.status === "loading" || latest.notebook !== snapshot.notebook ||
            latest.notebook.literature?.find(item => item.id === existing.id) !== existing) {
          setError(t("资料已变化，请重新打开文献后再试。")); return;
        }
        if (literatureEntryInUse(fullNotebook, existing.id)) { setError(t("此文献仍被笔记引用。")); return; }
        session.controller.setState(state => ({ ...state, literature: (state.literature ?? []).filter(item => item.id !== existing.id) }));
        close();
      } catch (cause) { setError(cause instanceof Error ? localizeError(cause.message) : String(cause)); }
    });
  };
  const importEntries = (rows: readonly LiteratureImportRow[], selected: ReadonlySet<number>) => {
    if (busy) throw new Error(t("资料库正在加载，请稍后重试。"));
    const live = session.controller.getSnapshot();
    if (live.busy || live.status === "loading") throw new Error(t("资料库正在加载，请稍后重试。"));
    let result: { added: number; updated: number } | undefined;
    session.controller.setState(current => {
      const merged = mergeLiteratureImports(current.literature ?? [], rows, selected);
      result = { added: merged.added, updated: merged.updated };
      return { ...current, literature: merged.entries };
    });
    if (!result) throw new Error(t("文献导入未完成，请重试。"));
    return result;
  };
  return <aside id="research-literature-sidebar" className="research-notebook-sidebar research-literature-sidebar" aria-label={t("文献库")}>
    <div className="research-literature-bar">
      <input type="search" aria-label={t("搜索文献")} placeholder={t("搜索文献")} value={query} onChange={event => setQuery(event.target.value)} />
      <button type="button" data-ui="icon-action" aria-label={t("导入文献")} title={t("导入或导出文献库")} disabled={busy} onClick={() => setExchangeOpen(true)}><FileInput size={15} /></button>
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
      <footer>{notebook.literature?.some(entry => entry.id === draft.id) && <button type="button" className="research-literature-delete" disabled={busy || referenced} title={referenced ? t("此文献仍被笔记引用。") : t("删除文献")} onClick={removeDraft}><Trash2 size={14} aria-hidden="true" />{t("删除文献")}</button>}<button type="button" onClick={close}>{t("取消")}</button>
        <button type="button" disabled={busy} onClick={() => {
          try { save(draft); close(); }
          catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
        }}>{t("保存")}</button></footer>
    </DeviceInspectorModal>, document.body)}
    {exchangeOpen && <LiteratureExchangeDialog entries={allEntries} busy={busy} onClose={() => setExchangeOpen(false)} onImport={importEntries} />}
  </aside>;
}

function LiteratureExchangeDialog({ entries, busy, onClose, onImport }: {
  entries: readonly ResearchLiteratureEntry[]; busy: boolean; onClose: () => void;
  onImport: (rows: readonly LiteratureImportRow[], selected: ReadonlySet<number>) => { added: number; updated: number };
}) {
  const [format, setFormat] = useState<LiteratureExchangeFormat>("auto");
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState("");
  const fileRequest = useRef(0);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<"import" | "export">("import");
  const [exportFormat, setExportFormat] = useState<Exclude<LiteratureExchangeFormat, "auto">>("csl-json");
  const [result, setResult] = useState("");
  const parsed = useMemo(() => {
    try { return { rows: parseLiteratureImport(text, format), error: "" }; }
    catch (cause) { return { rows: [] as LiteratureImportRow[], error: cause instanceof Error ? cause.message : t("文献导入内容无效。") }; }
  }, [text, format]);
  const plan = useMemo(() => planLiteratureImport(entries, parsed.rows), [entries, parsed.rows]);
  const [selection, setSelection] = useState<{ plan: typeof plan; ids: Set<number> }>();
  const defaults = useMemo(() => new Set(plan.flatMap((row, index) => row.status === "add" ? [index] : [])), [plan]);
  const selected = selection?.plan === plan ? selection.ids : defaults;
  const setSelected = (ids: Set<number>) => setSelection({ plan, ids });
  const selectable = plan.flatMap((row, index) => row.status === "add" || row.status === "update" ? [index] : []);
  const validCount = selectable.length;
  const allSelected = selectable.length > 0 && selectable.every(index => selected.has(index));
  const toggle = (index: number, checked: boolean) => {
    const next = new Set(selected);
    if (checked) next.add(index); else next.delete(index);
    setSelected(next);
  };
  const [preview, setPreview] = useState<{ plan: typeof plan; limit: number }>();
  const previewLimit = preview?.plan === plan ? preview.limit : 100;
  const download = () => {
    const output = exportLiterature(entries, exportFormat), blob = new Blob([output], { type: exportFormat === "csl-json" ? "application/json" : "text/plain" });
    const href = URL.createObjectURL(blob), link = document.createElement("a");
    link.href = href; link.download = `mewiki-literature.${exportFormat === "csl-json" ? "json" : exportFormat === "bibtex" ? "bib" : "ris"}`;
    link.click(); setTimeout(() => URL.revokeObjectURL(href), 1000);
  };
  return createPortal(<DeviceInspectorModal open title={t("文献库导入与导出")} className="research-literature-import-dialog" onClose={onClose}>
    <nav className="research-literature-exchange-tabs" aria-label={t("文献库操作")}>
      <button type="button" aria-pressed={mode === "import"} onClick={() => { setMode("import"); setError(""); }}>{t("导入")}</button>
      <button type="button" aria-pressed={mode === "export"} onClick={() => { setMode("export"); setError(""); }}>{t("导出")}</button>
    </nav>
    {mode === "import" ? <>
      <div className="research-literature-exchange-controls">
        <label>{t("格式")}<select aria-label={t("导入格式")} value={format} onChange={event => { setFormat(event.target.value as LiteratureExchangeFormat); setResult(""); }}>
          <option value="auto">{t("自动识别")}</option><option value="bibtex">BibTeX</option><option value="ris">RIS</option><option value="csl-json">CSL-JSON</option>
        </select></label>
        <label className="research-literature-file-button">{t("选择文件")}<input type="file" accept=".bib,.bibtex,.ris,.json,.txt,application/json,text/plain" onChange={event => {
          const file = event.currentTarget.files?.[0]; if (!file) return;
          const request = ++fileRequest.current;
          event.currentTarget.value = "";
          setFileName(file.name); setText(""); setFormat("auto"); setError(""); setResult("");
          if (file.size > LITERATURE_IMPORT_MAX_CHARS) { setError(t("导入内容超过 5 MB，请拆分后再导入。")); return; }
          void file.text().then(value => { if (fileRequest.current === request) setText(value); })
            .catch(() => { if (fileRequest.current === request) setError(t("无法读取所选文献文件。")); });
        }} /></label>
        {fileName && <span className="research-literature-file-name">{fileName}</span>}
      </div>
      <label className="research-literature-import-source">{t("粘贴题录或 BibTeX、RIS、CSL-JSON 内容")}
        <textarea aria-label={t("文献导入内容")} value={text} onChange={event => { fileRequest.current++; setText(event.target.value); setFileName(""); setError(""); setResult(""); }} spellCheck={false} />
      </label>
      {parsed.error && <p className="research-literature-import-error" role="alert">{localizeError(parsed.error)}</p>}
      <div className="research-literature-preview-heading"><strong>{t("导入预览")}</strong><span>{parsed.rows.length ? t`${selected.size} / ${validCount} 条有效文献已选` : t("尚无文献")}</span>
        {selectable.length > 0 && <button type="button" className="research-literature-select-all" onClick={() => {
          const next = new Set(selected); if (allSelected) selectable.forEach(index => next.delete(index)); else selectable.forEach(index => next.add(index)); setSelected(next);
        }}>{allSelected ? t("取消全选") : t("全选可导入文献")}</button>}</div>
      {parsed.rows.length > 0 && <ul className="research-literature-import-preview">{parsed.rows.slice(0, previewLimit).map((row, index) => {
        const existingDuplicate = plan[index].status === "update";
        const incomingDuplicate = plan[index].status === "duplicate";
        const ambiguous = plan[index].status === "conflict";
        return <li key={index} data-error={!!row.error || ambiguous || undefined}>
          <input type="checkbox" aria-label={row.entry?.title || row.sourceId || t`第 ${index + 1} 条文献`} checked={selected.has(index)} disabled={!row.entry || !!row.error || incomingDuplicate || ambiguous || busy} onChange={event => toggle(index, event.currentTarget.checked)} />
          <span><strong>{row.entry?.title || t("文献未填写标题")}</strong><small>{row.entry ? [row.entry.itemType && literatureTypeLabel(row.entry.itemType), row.entry.authors, row.entry.year, row.entry.venue, row.entry.doi].filter(Boolean).join(" · ") : row.sourceId}</small>
            {(row.error || incomingDuplicate || ambiguous || existingDuplicate) && <em>{row.error ? localizeError(row.error) : (incomingDuplicate ? t("与导入文件中的文献标识重复，已跳过") : ambiguous ? t("DOI 与引用键分别匹配到不同条目，请先修正题录") : t("已有匹配文献，勾选后更新题录并保留原有引用与 PDF"))}</em>}
          </span>
        </li>;
      })}{parsed.rows.length > previewLimit && <li><button type="button" className="research-literature-select-all" onClick={() => setPreview({ plan, limit: previewLimit + 100 })}>{t("显示更多")}</button></li>}</ul>}
      {error && <p className="research-literature-import-error" role="alert">{error}</p>}
      {result && <p className="research-literature-import-result" role="status">{result}</p>}
      <footer><button type="button" onClick={onClose}>{t("关闭")}</button><button type="button" disabled={busy || !selected.size || validCount === 0} onClick={() => {
        try { const applied = onImport(parsed.rows, selected); setSelected(new Set()); setError(""); setResult(t`新增 ${applied.added} 条，更新 ${applied.updated} 条`); }
        catch (cause) { setError(cause instanceof Error ? cause.message : t("导入失败，请重试。")); }
      }}>{busy ? t("正在导入") : t`导入 ${selected.size} 条`}</button></footer>
    </> : <>
      <label className="research-literature-export-format">{t("导出格式")}<select aria-label={t("导出格式")} value={exportFormat} onChange={event => setExportFormat(event.target.value as Exclude<LiteratureExchangeFormat, "auto">)}>
        <option value="csl-json">CSL-JSON</option><option value="ris">RIS</option><option value="bibtex">BibTeX</option>
      </select></label>
      <p className="research-literature-export-count">{t`将导出 ${entries.length} 条文献`}</p>
      <footer><button type="button" onClick={onClose}>{t("关闭")}</button><button type="button" disabled={!entries.length} onClick={download}><Download size={14} aria-hidden="true" />{t("下载")}</button></footer>
    </>}
  </DeviceInspectorModal>, document.body);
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
