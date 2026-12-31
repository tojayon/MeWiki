import { useLocale } from "../i18n/react.ts";
import { t } from "../i18n/locale.ts";
import { useLayoutEffect, useMemo, useRef, useState, type ContextType, type DragEvent, type ReactNode } from "react";
import ResearchRichBlock from "./ResearchRichBlock.tsx";
import { isResearchRichBlock } from "../domain/researchRichContent.ts";
import { Eye, Files, FileText, Pencil, Trash2, Unlink, X } from "lucide-react";
import type { ResearchNote, ResearchNotebookBlock, ResearchNotebookState } from "../domain/researchNotebook.ts";
import { researchNoteCitationNumbers } from "../domain/researchNotebook.ts";
import { getNoteLibrary } from "../domain/researchNoteLibraries.ts";
import { buildResearchOutline, groupResearchHeadings } from "../domain/researchOutline.ts";
import { findResearchBlock } from "../domain/researchBlockTree.ts";
import { resolveResearchNoteAtom } from '../domain/researchNoteAtoms.ts';
import { readingTargetElement, whenReadingTargetIsReady, type ReadingContentTarget } from './researchReadingTarget.ts';
import type { ResearchReadingPane as ReadingPane } from "../state/researchReadingPanes.ts";
import { ResearchNoteLinkContext } from "./ResearchNoteLinkContext.ts";
import { ResearchWordCount, WordCountScope } from "./ResearchWordCount.tsx";
import ResearchTextBlock from "./ResearchTextBlock.tsx";
import ResearchMathText from "./ResearchMathText.tsx";
import { ResearchBibliography } from "./ResearchLiterature.tsx";
import ExternalContentCard from '../integrations/ExternalContentCard.tsx';
import ResearchCallout from "./ResearchCallout.tsx";
import ResearchExamples from "./ResearchExamples.tsx";
import type { ResearchSymbolEntry } from "../domain/researchDictionary.ts";
import ResearchFormulaComposer from "./ResearchFormulaComposer.tsx";
import ResearchMediaBlock from "./ResearchMediaBlock.tsx";
import ResearchBookmarkBlock from "./ResearchBookmarkBlock.tsx";
import ResearchDecorationBlock from "./ResearchDecorationBlock.tsx";
import ResearchNotePages from "./ResearchNotePages.tsx";
import { useNotePageView } from "../state/useNotePageView.ts";
import ResearchNoteEmbed from './ResearchNoteEmbed.tsx';
import { ResearchNoteEmbedContent } from './ResearchReadOnlyContent.tsx';
import { type ResearchMediaBlock as MediaBlock } from '../domain/researchMedia.ts';
import ResearchBlockInsert, { type BlockInsertOptions, type BlockInsertPosition } from './ResearchBlockInsert.tsx';
import type { ResearchContentType } from '../domain/researchNotebook.ts';
import type { ResearchBlockContainer } from '../domain/researchBlockTree.ts';
import { researchImageDragType } from '../state/researchImageDrag.ts';
import { copyNoteDestination } from '../state/noteNavigation.ts';
import { useLibraryWorkspace } from '../state/LibraryWorkspaceContext.ts';

export default function ResearchReadingPane({ pane, note, state, active, target, onActivate, onSelectBlockActions, onClose, onDetach, onOpenNote, onPatchBlock, onInsertBlock, onChangeBlockType, onDeleteBlock, canDeleteBlock, onCopyBlockMarkdown, onCopyBlock, onPasteBlock, canPasteBlock, onSendBlockToAi, onLibraryImageDrop, canInsertEvidence, onPatchTitle, onContentRef }: {
  pane: ReadingPane; note: ResearchNote; state: ResearchNotebookState; active: boolean;
  target?: ReadingContentTarget;
  onActivate: () => void; onClose: () => void; onDetach: () => void;
  onSelectBlockActions: (pane: HTMLElement, target: EventTarget | null) => void;
  onOpenNote: NonNullable<ContextType<typeof ResearchNoteLinkContext>>['openNote'];
  onPatchBlock: (noteId: string, blockId: string, patch: Record<string, unknown>, newSymbol?: ResearchSymbolEntry) => void;
  onInsertBlock: (noteId: string, blockId: string, position: BlockInsertPosition, type: ResearchContentType, options?: BlockInsertOptions, container?: ResearchBlockContainer) => void;
  onChangeBlockType: (noteId: string, blockId: string, type: ResearchContentType) => void;
  onDeleteBlock: (block: ResearchNotebookBlock, button: HTMLButtonElement, pane: HTMLElement | null) => void;
  canDeleteBlock: (block: ResearchNotebookBlock) => boolean;
  onCopyBlockMarkdown: (noteId: string, blockId: string) => Promise<void>;
  onCopyBlock: (noteId: string, blockId: string) => void;
  onPasteBlock: (noteId: string, adjacentBlockId: string) => Promise<void>;
  canPasteBlock: boolean;
  onSendBlockToAi: (noteId: string, blockId: string) => void;
  onLibraryImageDrop: (event: DragEvent<HTMLElement>, noteId: string) => void;
  canInsertEvidence: boolean;
  onPatchTitle: (noteId: string, title: string) => void;
  onContentRef: (element: HTMLDivElement | null) => void;
}) {
  useLocale();
  const { profile } = useLibraryWorkspace();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [paged, setPaged] = useNotePageView(profile.id, note, scrollRef);
  const paneElement = useRef<HTMLElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const effectiveTarget = useMemo(() => target ?? (pane.blockId ? { blockId: pane.blockId, atom: pane.atom } : undefined), [target, pane.blockId, pane.atom]);
  const [tabs, setTabs] = useState<{ target: ReadingContentTarget | undefined; selected: Record<string, string> }>({ target: undefined, selected: {} });
  const [editing, setEditing] = useState(false);
  if (effectiveTarget !== tabs.target) {
    const location = effectiveTarget && (effectiveTarget.atom ? resolveResearchNoteAtom(note.blocks, effectiveTarget.atom) : findResearchBlock(note.blocks, effectiveTarget.blockId));
    const entries = location?.path.flatMap(owner => "exampleBlockId" in owner ? [[owner.exampleBlockId, owner.tabId]] : []) ?? [];
    setTabs({ target: effectiveTarget, selected: { ...tabs.selected, ...Object.fromEntries(entries) } });
  }
  const headingsByBlock = useMemo(() => groupResearchHeadings(buildResearchOutline(note.blocks)), [note.blocks]);
  useLayoutEffect(() => {
    const container = content.current;
    if (!container || !effectiveTarget || effectiveTarget.atom && !resolveResearchNoteAtom(note.blocks, effectiveTarget.atom)) return;
    let animation: Animation | undefined;
    const stopWaiting = whenReadingTargetIsReady(container, () => {
      const block = container.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(effectiveTarget.blockId)}"]`) ?? undefined;
      const element = readingTargetElement(block, effectiveTarget);
      if (!element?.getClientRects().length) return false;
      element.scrollIntoView({ block: "center", inline: "nearest" });
      // A restored location must not steal focus from the saved active pane.
      if (target) element.focus({ preventScroll: true });
      animation = element.animate([{ backgroundColor: "var(--mewiki-ui-info-soft)" }, { backgroundColor: "var(--mewiki-ui-info-soft)", offset: 0.8 }, { backgroundColor: "transparent" }], { duration: 1500 });
      return true;
    });
    return () => { stopWaiting?.(); animation?.cancel(); };
  }, [effectiveTarget, note.id, note.blocks, target]);
  const patchBlock = (blockId: string, patch: Record<string, unknown>) => onPatchBlock(note.id, blockId, patch);
  const render = (block: ResearchNotebookBlock, container?: ResearchBlockContainer): ReactNode => {
    const removable = editing && canDeleteBlock(block);
    return <section key={block.id} className={`research-note-block is-${block.type}`} data-block-id={block.id} tabIndex={-1}>
    {editing && <ResearchBlockInsert
      currentType={block.type === 'markdown' || block.type === 'media' ? block.kind : block.type}
      contentArea={block.section ?? 'derivation'}
      canInsertEvidence={canInsertEvidence}
      onInsert={(type, position, options) => onInsertBlock(note.id, block.id, position ?? 'above', type, options, container)}
      onChangeType={type => onChangeBlockType(note.id, block.id, type)}
      onCopyMarkdown={() => onCopyBlockMarkdown(note.id, block.id)}
      onCopyLink={() => copyNoteDestination({ libraryId: profile.id, noteId: note.id, blockId: block.id })}
      onCopyBlock={() => onCopyBlock(note.id, block.id)}
      onPasteBlock={() => onPasteBlock(note.id, block.id)}
      canPasteBlock={canPasteBlock}
      onSendToAi={() => onSendBlockToAi(note.id, block.id)}
    />}
    {(block.type === "paragraph" || block.type === "markdown" || block.type === "heading") && <ResearchTextBlock
      readOnly={!editing}
      label={t("分屏笔记正文")}
      kind={block.type === 'markdown' ? block.kind : block.type}
      value={block.type === "heading" ? `${"#".repeat(block.level)} ${block.text}` : block.text}
      headings={headingsByBlock.get(block.id)}
      onComplete={() => editing && onInsertBlock(note.id, block.id, 'below', 'paragraph', undefined, container)}
      onChange={text => {
        const level = Math.min(6, Math.max(1, text.match(/^#+/)?.[0].length ?? 1)) as 1 | 2 | 3 | 4 | 5 | 6;
        patchBlock(block.id, block.type === 'heading' ? { level, text: text.replace(/^#+\s*/, '') } : { text });
        return true;
      }} />}
    {block.type === "list" && <ResearchTextBlock readOnly={!editing} label={t("分屏笔记正文")} kind="list" value={block.items.join("\n")} onComplete={() => editing && onInsertBlock(note.id, block.id, 'below', 'paragraph', undefined, container)} onChange={text => { patchBlock(block.id, { items: text.split("\n") }); return true; }} />}
    {block.type === "callout" && <ResearchCallout block={block} readOnly={!editing} onPatch={patch => patchBlock(block.id, patch)}
      renderBlocks={blocks => !!blocks.length && <div className="research-note-blocks">{blocks.map(child => render(child, { calloutBlockId: block.id }))}{editing && <ResearchBlockInsert atEnd insertionLabel={t("在提示块中插入")} canInsertEvidence={canInsertEvidence} onInsert={(type, _position, options) => onInsertBlock(note.id, blocks.at(-1)?.id ?? block.id, 'below', type, options, { calloutBlockId: block.id })} onChangeType={() => {}} />}</div>} />}
    {block.type === "media" && <ResearchMediaBlock block={block} readOnly={!editing} onPatch={patch => patchBlock(block.id, patch as Partial<MediaBlock>)} />}
    {block.type === "bookmark" && <ResearchBookmarkBlock block={block} readOnly={!editing} onPatch={patch => patchBlock(block.id, patch)} />}
    {block.type === "decoration" && <ResearchDecorationBlock block={block} readOnly={!editing} onPatch={patch => patchBlock(block.id, patch)} />}
    {isResearchRichBlock(block) && <ResearchRichBlock block={block} readOnly={!editing} onPatch={patch => patchBlock(block.id, patch)} />}
    {block.type === "formula" && <ResearchFormulaComposer block={block} state={state} owner={{ noteId: note.id, formulaId: block.id }} readOnly={!editing} onPatch={(patch, newSymbol) => onPatchBlock(note.id, block.id, patch, newSymbol)} onOpenFormula={address => onOpenNote(address.noteId, address.formulaId)} />}
      {block.type === "examples" && <ResearchExamples block={block} readOnly={!editing} onPatch={patch => patchBlock(block.id, patch)} selectedTabId={tabs.selected[block.id]} onSelect={tabId => setTabs(current => ({ ...current, selected: { ...current.selected, [block.id]: tabId } }))} renderBlocks={(blocks, owner) => <div className="research-note-blocks">{blocks.map(child => render(child, owner))}{editing && <ResearchBlockInsert atEnd insertionLabel={t("在标签页中插入")} canInsertEvidence={canInsertEvidence} onInsert={(type, _position, options) => onInsertBlock(note.id, blocks.at(-1)?.id ?? block.id, 'below', type, options, owner)} onChangeType={() => {}} />}</div>} />}
    {block.type === "evidence" && <article className="research-evidence-block"><strong>{block.runTitle}</strong><span>t = {block.time.toFixed(6)} s</span>{block.note && <ResearchMathText text={block.note} />}</article>}
    {block.type === 'external' && <ExternalContentCard block={block} readOnly={!editing} onNote={note => patchBlock(block.id, { note })} onReplace={content => patchBlock(block.id, { ...content })} />}
    {block.type === 'noteEmbed' && (editing
      ? <ResearchNoteEmbed block={block} ownerNoteId={note.id} state={state} readOnly={false} onPatch={patch => patchBlock(block.id, patch)} />
      : <ResearchNoteEmbedContent block={block} ownerNoteId={note.id} state={state} onOpenNote={onOpenNote} />)}
    {editing && block.type !== 'evidence' && <button type="button" data-tone="danger" data-ui="icon-action" className="research-remove-block" aria-label={t("删除笔记内容块")} disabled={!removable} title={removable ? t("删除此内容块") : t("内容中有公式结果仍被引用，请先解除来源关联")} onClick={event => onDeleteBlock(block, event.currentTarget, paneElement.current)}><Trash2 size={13} /></button>}
  </section>;
  };
  const citationNumbers = useMemo(() => researchNoteCitationNumbers(note, state.notes), [note, state.notes]);
  return <ResearchNoteLinkContext.Provider value={{ notes: state.notes, symbols: state.symbols, terms: state.terms ?? [], state, citationNumbers, sourceNoteId: note.id, openNote: onOpenNote }}>
    <WordCountScope noteId={note.id}>
    <section ref={paneElement} tabIndex={-1} className={`research-reading-pane${editing ? " is-editing" : " is-readonly"}`} data-reading-pane-id={pane.id} data-reading-note-id={note.id} data-note-library={getNoteLibrary(note)} data-reading-active={active} aria-label={t`阅读笔记 ${note.title || t("未命名笔记")}`}
      onPointerDownCapture={onActivate}
      onClickCapture={event => onSelectBlockActions(event.currentTarget, event.target)}
      onFocusCapture={event => { onSelectBlockActions(event.currentTarget, event.target); onActivate(); }}>
      <header className="research-reading-pane-header"><FileText size={15} aria-hidden="true" />{editing
        ? <input className="research-reading-pane-title" aria-label={t("笔记标题")} value={note.title} onChange={event => onPatchTitle(note.id, event.target.value)} />
        : <strong title={note.title}>{note.title || t("未命名笔记")}</strong>}
        <button type="button" data-ui="icon-action" aria-label={editing ? t("切换为只读模式") : t("切换为编辑模式")} title={editing ? t("切换为只读模式") : t("切换为编辑模式")} aria-pressed={editing} onClick={() => setEditing(value => !value)}>{editing ? <Eye size={14} /> : <Pencil size={14} />}</button>
        <button type="button" data-ui="icon-action" aria-label={t("纸张视图")} aria-pressed={paged} title={paged ? t("连续视图") : t("纸张视图")} onClick={() => setPaged(!paged)}><Files size={14} /></button>
        {pane.parentId ? <button type="button" data-ui="icon-action" aria-label={t`解绑阅读笔记 ${note.title}`} title={t("解绑后，关闭来源笔记时保留此屏及其下游")} onClick={onDetach}><Unlink size={14} /></button> : <span className="research-reading-independent">{t("独立")}</span>}
        <button type="button" data-ui="icon-action" aria-label={t`关闭阅读笔记 ${note.title}`} title={t("关闭此屏及仍绑定的下游笔记")} onClick={onClose}><X size={15} /></button>
      </header>
      <div className="research-note-page" ref={element => { content.current = element; onContentRef(element); }}
        onDragOver={event => {
          if (editing && event.dataTransfer.types.includes(researchImageDragType)) {
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
          }
        }}
        onDrop={event => {
          if (editing && event.dataTransfer.types.includes(researchImageDragType)) onLibraryImageDrop(event, note.id);
        }}>
        <div ref={scrollRef} className={`research-note-scroll${paged ? " is-paper-view" : ""}`}>
          <ResearchNotePages blocks={note.blocks} paged={paged} readOnly={!editing} renderBlock={render}>
          {!note.blocks.length && <p className="research-empty-note">{t("这篇笔记暂无内容。")}</p>}
          <ResearchBibliography numbers={citationNumbers} entries={state.literature ?? []} />
          </ResearchNotePages>
        </div>
      </div>
      <footer className="research-reading-pane-footer"><ResearchWordCount note={note} />{editing ? t("编辑模式") : t("只读对照")}<span>{pane.parentId ? t("随来源关闭 · 可解绑") : t("独立阅读")}</span></footer>
    </section>
    </WordCountScope>
  </ResearchNoteLinkContext.Provider>;
}
