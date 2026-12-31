import { useLocale } from "../i18n/react.ts";
import { t } from "../i18n/locale.ts";
import { Children, createElement, isValidElement, memo, useContext, useEffect, useId, useMemo, useRef, useState, type ClipboardEvent as ReactClipboardEvent, type ComponentProps, type MouseEvent as ReactMouseEvent } from "react";
import { createPortal } from "react-dom";
import Markdown, { defaultUrlTransform, type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { remarkMarkdownHighlights } from "../domain/researchMarkdownHighlight.ts";
import remarkMath from "remark-math";
import rehypeHighlight from "rehype-highlight";
import { Check, Copy, Terminal } from "lucide-react";
import { Formula } from "./Formula.tsx";
import ResearchInlineFormula from "./ResearchInlineFormula.tsx";
import { EditInlineSymbolContext, InlineSymbolDetailsContext } from "./ResearchInlineSymbolContext.ts";
import { remarkTableCellBreaks } from "../domain/researchTable.ts";
import type { ResearchOutlineHeading } from "../domain/researchOutline.ts";
import "highlight.js/styles/github-dark.css";
import "./ResearchMarkdown.css";
import "./ResearchNoteLinks.css";
import { ResearchNoteLinkContext } from "./ResearchNoteLinkContext.ts";
import { parseResearchNoteLink, researchNoteLinkTitle } from "../domain/researchNoteLinks.ts";
import { isLocationHref } from "../domain/researchLocation.ts";
import ResearchNoteLinkPreview from './ResearchNoteLinkPreview.tsx';
import { ResearchNoteReferenceIcon } from './ResearchNoteReferenceIcon.tsx';
import { aiProductModuleId } from '../ai/productCatalog.ts';
import { dictionaryReferenceKind, resolveDictionaryReference, formatTermReference, resolveTermReferenceSymbol, termForSymbol, termReferenceSelection, type ResearchTermEntry, type TermReferenceSelection } from "../domain/researchTerms.ts";
import { resolveSymbolEntry, type ResearchSymbolEntry } from "../domain/researchDictionary.ts";
import { ResearchMediaInlineImage, ResearchMediaInlineLink } from "./ResearchMediaInline.tsx";
import ResearchTermPopover from "./ResearchTermPopover.tsx";
import { ResearchTableSwapControls } from "./ResearchTableSwapControls.tsx";
import { ResearchTermDisplayContext } from "./ResearchTermDisplayContext.ts";
import { FormulaSymbolPopover } from "./ResearchFormulaRelations.tsx";
import { remarkResearchMarkdownChanges, type ResearchMarkdownChanges } from '../domain/researchMarkdownChanges.ts';
import { standaloneResearchReferenceSource, writeResearchReferenceClipboard } from "../domain/researchReferenceEditor.ts";
import { LibraryWorkspaceContext } from "../state/LibraryWorkspaceContext.ts";
import { parseLiteratureReference } from "../domain/researchCitation.ts";
import { ResearchLiteratureReference } from "./ResearchLiterature.tsx";

function selectDictionaryReference(target: HTMLElement) {
  const range = target.ownerDocument.createRange();
  range.selectNodeContents(target);
  const selection = target.ownerDocument.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function copyDictionaryReference(event: ReactClipboardEvent<HTMLElement>, source: string, readable: string, library: string | undefined) {
  const target = event.currentTarget;
  const selection = target.ownerDocument.getSelection();
  if (!source || !selection || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  if (range.startContainer !== target || range.startOffset !== 0 ||
      range.endContainer !== target || range.endOffset !== target.childNodes.length) return;
  event.preventDefault();
  writeResearchReferenceClipboard(event.clipboardData, source, readable, library, true);
}

function ResearchTermReference({ entry, href, source, selection }: { entry: ResearchTermEntry; href?: string; source: string; selection: TermReferenceSelection }) {
  useLocale();
  const changeDisplay = useContext(ResearchTermDisplayContext);
  const context = useContext(ResearchNoteLinkContext);
  const workspace = useContext(LibraryWorkspaceContext);
  const root = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [trigger, setTrigger] = useState<HTMLSpanElement | null>(null);
  const label = formatTermReference(entry, selection);
  const symbol = resolveTermReferenceSymbol(selection, context?.symbols ?? []);
  const openDetails = (target: HTMLSpanElement) => {
    window.dispatchEvent(new CustomEvent("research-term-reference-inspect", { detail: target }));
    setTrigger(target);
    setOpen(true);
  };
  const selectionClick = (event: ReactMouseEvent<HTMLSpanElement>) => {
    event.preventDefault();
    event.stopPropagation();
    selectDictionaryReference(event.currentTarget);
  };
  useEffect(() => {
    if (!open) return;
    const dismissOther = (event: Event) => { if ((event as CustomEvent).detail !== root.current) setOpen(false); };
    window.addEventListener("research-term-reference-inspect", dismissOther);
    return () => window.removeEventListener("research-term-reference-inspect", dismissOther);
  }, [open]);
  const close = (restore = false) => {
    if (restore) root.current?.focus({ preventScroll: true });
    setOpen(false);
    setTrigger(null);
  };
  return <>
    <span ref={root} role="button" tabIndex={0} data-reference-href={href} className="research-dictionary-term-reference" aria-label={t`术语：${label}` + (symbol ? ` · ${symbol.entry.name}` : "")} title={t`术语：${entry.name} · ${entry.meaning}`} aria-haspopup="dialog" aria-expanded={open}
      onKeyDown={event => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault(); event.stopPropagation(); openDetails(event.currentTarget);
      }}
      onClick={selectionClick}
      onCopy={event => copyDictionaryReference(event, source, symbol?.tex ? `${label} $${symbol.tex}$` : label, workspace?.profile.id)}
      onDoubleClick={event => {
        event.preventDefault();
        event.stopPropagation();
        openDetails(event.currentTarget);
      }}
      >{label}{symbol?.tex && <> <Formula tex={symbol.tex} className="research-term-attached-symbol" /></>}</span>
    {open && trigger && createPortal(<ResearchTermDisplayContext.Provider value={null}>
      <ResearchTermPopover entry={entry} target={trigger} onCancel={close} selection={selection}
        onApplyDisplay={changeDisplay ? replacement => {
          if (!changeDisplay(trigger, replacement)) return false;
          close(true);
          return true;
        } : undefined} />
    </ResearchTermDisplayContext.Provider>, trigger.closest(".research-note-content-preview, dialog") ?? document.body)}
  </>;
}

function ResearchSymbolReference({ href, source, entry, bindings }: { href?: string; source: string; entry: ResearchSymbolEntry; bindings: Record<string, string> }) {
  useLocale();
  const context = useContext(ResearchNoteLinkContext);
  const workspace = useContext(LibraryWorkspaceContext);
  const root = useRef<HTMLButtonElement>(null);
  const edit = useContext(EditInlineSymbolContext);
  const [inspection, setInspection] = useState<{ target: HTMLButtonElement; sourceNoteId?: string } | null>(null);
  const target = inspection?.sourceNoteId === context?.sourceNoteId ? inspection?.target : undefined;
  useEffect(() => {
    if (!target) return;
    const dismissOther = (event: Event) => { if ((event as CustomEvent).detail !== root.current) setInspection(null); };
    window.addEventListener("research-inline-symbol-inspect", dismissOther);
    return () => window.removeEventListener("research-inline-symbol-inspect", dismissOther);
  }, [target]);
  const close = (restore = false) => {
    if (restore) root.current?.focus({ preventScroll: true });
    setInspection(null);
  };
  const openDetails = (target: HTMLButtonElement) => {
    window.dispatchEvent(new CustomEvent("research-inline-symbol-inspect", { detail: root.current }));
    setInspection({ target, sourceNoteId: context?.sourceNoteId });
  };
  const tex = resolveSymbolEntry(entry, bindings).tex;
  return <>
    <button ref={root} type="button" data-reference-href={href} className="research-dictionary-symbol-reference" aria-label={t`符号：${entry.name}`} title={t`符号：${entry.name} · ${termForSymbol(context?.terms, entry.id, bindings)?.meaning ?? entry.meaning}`} aria-haspopup="dialog" aria-expanded={Boolean(target)}
      onCopy={event => copyDictionaryReference(event, source, tex, workspace?.profile.id)} onClick={event => {
      event.preventDefault(); event.stopPropagation();
      selectDictionaryReference(event.currentTarget);
    }} onDoubleClick={event => {
      event.preventDefault(); event.stopPropagation(); openDetails(event.currentTarget);
    }} onKeyDown={event => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault(); event.stopPropagation(); openDetails(event.currentTarget);
    }}>
      <InlineSymbolDetailsContext.Provider value={false}><ResearchInlineFormula tex={tex} /></InlineSymbolDetailsContext.Provider>
    </button>
    {target && context && createPortal(<FormulaSymbolPopover state={context.state} part={{ type: "symbol", entryId: entry.id, bindings }} target={target} onCancel={close}
      onEdit={edit ? () => { close(); edit(target); } : undefined}
      onOpenFormula={address => { close(); context.openNote(address.noteId, address.formulaId, target); }} />, target.closest(".research-note-content-preview, dialog") ?? document.body)}
  </>;
}

type AnchorProps = ComponentProps<"a"> & { raw: string };

function NoteAnchor({ href, children, raw, ...props }: AnchorProps) {
  if (isLocationHref(href)) return <a {...props} href={href} data-reference-href={href} className="research-location-link"
    target="_blank" rel="noopener noreferrer" onClick={event => {
      event.stopPropagation();
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        window.open(href, "_blank", "noopener,noreferrer");
      }
    }}>{children}</a>;
  if (href?.startsWith("webbench-asset:")) return <ResearchMediaInlineLink href={href}>{children}</ResearchMediaInlineLink>;
  // Ordinary URLs have no dependency on the current notebook snapshot.
  const link = parseResearchNoteLink(href);
  const citations = parseLiteratureReference(href);
  const moduleId = href && aiProductModuleId(href);
  if (!link && !citations && !moduleId && !dictionaryReferenceKind(href)) {
    return <a {...props} href={href} target={href?.startsWith("#") ? undefined : "_blank"} rel="noopener noreferrer">{children}</a>;
  }
  return <NotebookAnchor {...props} href={href} raw={raw} link={link} citations={citations} moduleId={moduleId}>{children}</NotebookAnchor>;
}

function NotebookAnchor({ href, children, raw, link, citations, moduleId, ...props }: AnchorProps & {
  link: ReturnType<typeof parseResearchNoteLink>;
  citations: ReturnType<typeof parseLiteratureReference>;
  moduleId?: string | null;
}) {
  useLocale();
  const context = useContext(ResearchNoteLinkContext);
  const note = link ? context?.notes.find(note => note.id === link.noteId) : undefined;
  const sourceTitle = link && researchNoteLinkTitle(link, note);
  if (citations) return <ResearchLiteratureReference href={href} items={citations} staticView={context?.staticCitations} />;
  if (moduleId) return <a {...props} href={href} onClick={event => { event.preventDefault(); event.stopPropagation(); context?.openProductModule?.(moduleId); }} aria-disabled={!context?.openProductModule || undefined}>{children}</a>;
  const dictionary = resolveDictionaryReference(href, context?.symbols ?? [], context?.terms ?? []);
  if (dictionary.kind === "term") {
    const entry = dictionary.entry as ResearchTermEntry | undefined;
    if (!entry) return <span data-reference-href={href} className="research-dictionary-term-reference is-missing" title={t("词典术语已移除")}>{children}</span>;
    const selection = termReferenceSelection(href);
    const source = standaloneResearchReferenceSource(raw, formatTermReference(entry, selection), href!);
    return <ResearchTermReference entry={entry} href={href} source={source} selection={selection} />;
  }
  if (dictionary.kind === "symbol") {
    const entry = dictionary.entry && "notation" in dictionary.entry ? dictionary.entry : undefined;
    if (!entry) return <span data-reference-href={href} className="research-dictionary-symbol-reference is-missing" title={t("词典符号已移除")}>{children}</span>;
    const bindings = { ...Object.fromEntries(entry.slots.map(slot => [slot.key, slot.defaultValue])), ...dictionary.bindings };
    const source = standaloneResearchReferenceSource(raw, `$${resolveSymbolEntry(entry, bindings).tex}$`, href!);
    return <ResearchSymbolReference href={href} source={source} entry={entry} bindings={bindings} />;
  }
  if (!link) return <>{children}</>;
  const label = link.customLabel ? children : sourceTitle || children;
  const noteTitle = note?.title || t('未命名笔记');
  const title = sourceTitle ? link.blockIds ? sourceTitle : t`在右侧打开：${link.atom ? `${noteTitle} · ${sourceTitle}` : noteTitle}`
    : note ? t('引用内容已移除') : t("目标笔记已移除");
  return <NoteLinkAnchor {...props} href={href} title={title} link={link} available={!!sourceTitle}>{label}</NoteLinkAnchor>;
}

function NoteLinkAnchor({ href, children, link, available, ...props }: ComponentProps<"a"> & {
  link: NonNullable<ReturnType<typeof parseResearchNoteLink>>; available: boolean;
}) {
  const context = useContext(ResearchNoteLinkContext);
  const trigger = useRef<HTMLAnchorElement>(null);
  const id = useId();
  const [preview, setPreview] = useState<HTMLAnchorElement>();
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), [href]);
  const close = (restore?: boolean) => {
    if (restore) trigger.current?.focus({ preventScroll: true });
    setPreview(undefined);
  };
  return <>
    <a {...props} ref={trigger} href={href} data-reference-href={href} className={`research-note-link${available ? '' : ' is-missing'}`}
      aria-haspopup="dialog" aria-expanded={!!preview} aria-controls={preview ? id : undefined}
      onClick={event => {
        event.preventDefault(); event.stopPropagation();
        const anchor = event.currentTarget;
        window.clearTimeout(timer.current);
        const activate = () => {
          if (!anchor.isConnected) return;
          if (link.blockIds || !available) setPreview(anchor);
          else context?.openNote(link.noteId, link.atom?.blockId, anchor, link.atom);
        };
        // Wait for a potential second click before replacing the reading pane.
        if (!event.detail) activate();
        else if (event.detail === 1) timer.current = window.setTimeout(activate, 400);
      }}
      onDoubleClick={event => {
        event.preventDefault(); event.stopPropagation();
        window.clearTimeout(timer.current);
        setPreview(event.currentTarget);
      }}>
      <ResearchNoteReferenceIcon kind={link.blockIds ? "blocks" : link.atom?.kind} /><span>{children}</span>
    </a>
    {preview && context && href && createPortal(<ResearchNoteLinkPreview id={id} target={preview}
      href={href} onClose={close} />, preview.closest('.research-note-content-preview, dialog') ?? preview.ownerDocument.body)}
  </>;
}

function CodeBlock({ children }: ComponentProps<"pre">) {
  useLocale();
  const ref = useRef<HTMLPreElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [copied, setCopied] = useState(false);
  const code = Children.toArray(children).find((child) => isValidElement<{ className?: string }>(child));
  const language = isValidElement<{ className?: string }>(code) ? /(?:^|\s)language-([^\s]+)/.exec(code.props.className ?? "")?.[1] : undefined;
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(ref.current?.textContent ?? "");
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1500);
    } catch {
      const selection = window.getSelection();
      const range = document.createRange();
      if (ref.current) { range.selectNodeContents(ref.current); selection?.removeAllRanges(); selection?.addRange(range); }
    }
  };
  return <div className="research-markdown-code">
    <div className="research-code-toolbar"><span><Terminal size={12} aria-hidden="true" />{language ?? t("代码")}</span><button type="button" data-ui="icon-action" className="research-code-copy" aria-label={copied ? t("代码已复制") : t("复制代码")} title={copied ? t("已复制") : t("复制代码")} onClick={() => void copy()}>{copied ? <Check size={13} /> : <Copy size={13} />}</button></div>
    <pre ref={ref}>{children}</pre>
  </div>;
}

const components: (text: string) => Components = text => ({
  pre: ({ children, node }) => {
    const code = Children.toArray(children).find((child) => isValidElement<{ className?: string; children?: string }>(child));
    if (isValidElement<{ className?: string; children?: string }>(code) && code.props.className?.split(" ").includes("math-display")) {
      const formula = <Formula tex={String(code.props.children ?? "").replace(/\n$/, "")} block />;
      const change = node?.properties['data-ai-change'];
      return change === 'remove' || change === 'add' ? <div data-ai-change={change}>{formula}</div> : formula;
    }
    return <CodeBlock>{children}</CodeBlock>;
  },
  code: ({ className, children, node: _node, ...props }) => className?.split(" ").includes("math-inline")
    ? <ResearchInlineFormula tex={String(children ?? "")} markdownInline /> : <code {...props} className={className}>{children}</code>,
  table: ({ children, node: _node, ...props }) => <div className="research-markdown-table" tabIndex={-1}><table {...props}>{children}</table></div>,
  th: ({ children, node: _node, ...props }) => <th {...props}><ResearchTableSwapControls header /><span className="research-table-cell-content">{children}</span></th>,
  td: ({ children, node: _node, ...props }) => <td {...props}><ResearchTableSwapControls header={false} /><span className="research-table-cell-content">{children}</span></td>,
  a: ({ node, ...props }) => <NoteAnchor {...props} raw={node?.position ? text.slice(node.position.start.offset, node.position.end.offset) : ""} />,
  img: ({ src, alt, title }) => typeof src === "string" && src.startsWith("webbench-asset:") ? <ResearchMediaInlineImage src={src} alt={alt} title={title} /> : src ? <img src={src} alt={alt ?? ""} title={title} loading="lazy" /> : <span className="research-markdown-image-placeholder">{alt || t("图片")}  {t("· 待填写图片路径")}</span>,
});
const remarkPlugins = [remarkGfm, remarkMath, remarkTableCellBreaks, remarkMarkdownHighlights];
// Each Markdown component creates a processor. Reuse the language registry,
// while passing each tree and file separately to the stateless transformer.
const highlightCode = rehypeHighlight({ detect: false });
const rehypePlugins: ComponentProps<typeof Markdown>["rehypePlugins"] = [() => highlightCode];
const remarkRehypeOptions = () => ({ footnoteLabel: t("注释"), footnoteBackLabel: t("返回正文") });

/** Parse prose and code separately; math plugins never process fenced or inline code. */
export default memo(function ResearchMarkdown({ text, inline = false, headings, changes }: { text: string; inline?: boolean; headings?: readonly ResearchOutlineHeading[]; changes?: ResearchMarkdownChanges }) {
  useLocale();
  const activeRemarkPlugins = useMemo<ComponentProps<typeof Markdown>['remarkPlugins']>(() => changes
    ? [...remarkPlugins, [remarkResearchMarkdownChanges, { ...changes, source: text }]] : remarkPlugins, [changes, text]);
  const numberedComponents = useMemo<Components>(() => {
    const markdownComponents = components(text);
    if (inline) return { ...markdownComponents, p: ({ children }) => <>{children}</> };
    if (!headings?.length) return markdownComponents;
    const byOffset = new Map(headings.map(heading => [heading.offset, heading]));
    const heading: Components["h1"] = ({ node, children, ...props }) => {
      const entry = node?.position?.start.offset === undefined ? undefined : byOffset.get(node.position.start.offset);
      return createElement(node?.tagName ?? "h1", { ...props, ...(entry ? {
        id: `research-heading-${entry.id}`, "data-outline-id": entry.id, tabIndex: -1,
      } : {}) }, entry ? <><span className="research-heading-number">{entry.number}</span>{" "}{children}</> : children);
    };
    return { ...markdownComponents, h1: heading, h2: heading, h3: heading, h4: heading, h5: heading, h6: heading };
  }, [headings, inline, text]);
  return <Markdown remarkPlugins={activeRemarkPlugins} rehypePlugins={rehypePlugins} remarkRehypeOptions={remarkRehypeOptions()} components={numberedComponents} urlTransform={url => aiProductModuleId(url) || /^webbench-asset:[a-f0-9]{64}(#page=[1-9]\d*)?$/.test(url) || dictionaryReferenceKind(url) || parseLiteratureReference(url) ? url : defaultUrlTransform(url)} skipHtml>{text}</Markdown>;
}, (previous, next) => {
  if (previous.text !== next.text || previous.inline !== next.inline || previous.changes !== next.changes) return false;
  const a = previous.headings, b = next.headings;
  if (a === b || next.inline || !a?.length && !b?.length) return true;
  return !!a && !!b && a.length === b.length && a.every((heading, i) =>
    heading.offset === b[i].offset && heading.id === b[i].id && heading.number === b[i].number);
});
