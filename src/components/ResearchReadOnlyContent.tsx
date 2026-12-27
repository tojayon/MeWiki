import { useLocale } from "../i18n/react.ts";
import { t, localizeError } from "../i18n/locale.ts";
import { useMemo, useState, type ReactNode } from 'react';
import { Link2 } from 'lucide-react';
import { researchNoteCitationNumbers, type ResearchNote, type ResearchNotebookBlock, type ResearchNotebookState } from '../domain/researchNotebook.ts';
import { buildResearchOutline, groupResearchHeadings, type ResearchOutlineHeading } from '../domain/researchOutline.ts';
import { noteEmbedSelectionError, resolveNoteEmbed, type ResearchNoteEmbedBlock } from '../domain/researchNoteEmbed.ts';
import { isResearchRichBlock } from '../domain/researchRichContent.ts';
import { ResearchNoteLinkContext } from './ResearchNoteLinkContext.ts';
import ResearchTextBlock from './ResearchTextBlock.tsx';
import ResearchMathText from './ResearchMathText.tsx';
import ResearchFormulaComposer from './ResearchFormulaComposer.tsx';
import ResearchCallout from './ResearchCallout.tsx';
import ResearchExamples from './ResearchExamples.tsx';
import ResearchMediaBlock from './ResearchMediaBlock.tsx';
import ResearchBookmarkBlock from './ResearchBookmarkBlock.tsx';
import ResearchDecorationBlock from './ResearchDecorationBlock.tsx';
import ResearchRichBlock from './ResearchRichBlock.tsx';
import ExternalContentCard from '../integrations/ExternalContentCard.tsx';
import './ResearchNoteEmbed.css';

type OpenNote = (noteId: string, blockId?: string, source?: HTMLElement) => void;
export interface ReadOnlyContentProps {
  block: ResearchNotebookBlock;
  note: ResearchNote;
  state: ResearchNotebookState;
  onOpenNote: OpenNote;
  headings?: readonly ResearchOutlineHeading[];
  headingsByBlock?: ReadonlyMap<string, readonly ResearchOutlineHeading[]>;
  selectedTabs?: Record<string, string>;
  onSelectTab?: (blockId: string, tabId: string) => void;
  renderBlocks?: (blocks: ResearchNotebookBlock[]) => ReactNode;
  path?: string[];
  staticView?: boolean;
  previewReferences?: boolean;
  allTabs?: boolean;
}

/** Read-only content keeps formula ownership and links tied to the original note. */
export default function ResearchReadOnlyContent({ block, note, state, onOpenNote, headings, headingsByBlock, selectedTabs, onSelectTab, renderBlocks, path = [], staticView = false, allTabs = false, previewReferences = false }: ReadOnlyContentProps) {
  useLocale();
  const [tabs, setTabs] = useState<Record<string, string>>({});
  const needsOutline = !renderBlocks && (block.type === 'examples' || block.type === 'callout' && !!block.blocks?.length);
  const outline = useMemo(() => headingsByBlock ?? (needsOutline ? groupResearchHeadings(buildResearchOutline(note.blocks)) : undefined),
    [headingsByBlock, needsOutline, note.blocks]);
  if (block.type === 'noteEmbed') return <ResearchNoteEmbedContent block={block} ownerNoteId={note.id} state={state} onOpenNote={onOpenNote} path={path} staticView={staticView} allTabs={allTabs} selectedTabs={selectedTabs} onSelectTab={onSelectTab} />;
  if (block.type === 'paragraph' || block.type === 'markdown' || block.type === 'heading') return <ResearchTextBlock readOnly label={t("引用内容正文")} value={block.type === 'heading' ? `${'#'.repeat(block.level)} ${block.text}` : block.text} kind={block.type === 'markdown' ? block.kind : block.type} headings={headings ?? outline?.get(block.id)} onChange={() => {}} />;
  if (block.type === 'list') return <ul className="research-note-read-list">{block.items.map((item, index) => <li key={index}><ResearchMathText text={item} /></li>)}</ul>;
  if (block.type === 'formula') return <ResearchFormulaComposer block={block} state={state} owner={{ noteId: note.id, formulaId: block.id }} readOnly preview previewReferences={previewReferences} onPatch={() => {}} onOpenFormula={address => onOpenNote(address.noteId, address.formulaId)} />;
  if (block.type === 'media') return <ResearchMediaBlock block={block} readOnly onPatch={() => {}} />;
  if (block.type === 'bookmark') return <ResearchBookmarkBlock block={block} readOnly onPatch={() => {}} />;
  if (block.type === 'decoration') return <ResearchDecorationBlock block={block} readOnly />;
  if (isResearchRichBlock(block)) return <ResearchRichBlock block={block} readOnly staticView={staticView} onPatch={() => {}} />;
  if (block.type === 'external') return <ExternalContentCard block={block} readOnly />;
  if (block.type === 'evidence') return <article className="research-evidence-block"><strong>{block.runTitle}</strong><span>t = {block.time.toFixed(6)} s</span>{block.note && <ResearchMathText text={block.note} />}</article>;
  const renderChildren = renderBlocks ?? (blocks => <div className="research-reference-blocks">{blocks.map(child => <div className="research-reference-item" key={child.id} data-referenced-block-id={child.id}>
    <ResearchReadOnlyContent block={child} note={note} state={state} onOpenNote={onOpenNote} headingsByBlock={outline} selectedTabs={selectedTabs} onSelectTab={onSelectTab} path={path} staticView={staticView} allTabs={allTabs} previewReferences={previewReferences} />
  </div>)}</div>);
  if (block.type === 'callout') return <ResearchCallout block={block} readOnly onPatch={() => {}} renderBlocks={blocks => blocks.length ? renderChildren(blocks) : null} />;
  if (staticView && allTabs) return <>{block.tabs.map(tab => <ResearchExamples key={tab.id} block={block} readOnly staticView selectedTabId={tab.id} renderBlocks={renderChildren} />)}</>;
  return <ResearchExamples block={block} readOnly staticView={staticView} onPatch={() => {}} selectedTabId={selectedTabs?.[block.id] ?? tabs[block.id]} onSelect={tabId => {
    setTabs(current => ({ ...current, [block.id]: tabId })); onSelectTab?.(block.id, tabId);
  }} renderBlocks={renderChildren} />;
}

export function ResearchNoteEmbedContent({ block, ownerNoteId, state, onOpenNote, actions, path = [], staticView = false, allTabs = false, selectedTabs, onSelectTab }: {
  block: ResearchNoteEmbedBlock; ownerNoteId: string; state: ResearchNotebookState; onOpenNote: OpenNote; actions?: ReactNode; path?: string[]; staticView?: boolean; allTabs?: boolean; selectedTabs?: Record<string, string>; onSelectTab?: (blockId: string, tabId: string) => void;
}) {
  useLocale();
  const source = useMemo(() => resolveNoteEmbed(state.notes, block), [state.notes, block]);
  const address = JSON.stringify([ownerNoteId, block.id]);
  const cyclic = path.includes(address);
  const issue = useMemo(() => cyclic ? null : noteEmbedSelectionError(state.notes, { noteId: ownerNoteId, blockId: block.id }, block, false),
    [cyclic, state.notes, ownerNoteId, block]);
  const error = cyclic ? t('循环引用已停止展开，请调整引用范围。') : issue;
  const title = source.note?.title || block.sourceTitle || t('来源笔记');
  return <article className="research-note-embed" data-note-embed={block.id} data-source-note-id={block.sourceNoteId}>
    <header className="research-note-embed-header">
      <Link2 size={14} aria-hidden="true" />
      <button type="button" disabled={!source.note} className="research-note-embed-source" title={t("打开来源笔记，可在来源处修改内容")} aria-label={t`打开引用来源：${title}`} onClick={event => onOpenNote(block.sourceNoteId, source.items.find(item => item.block)?.id, event.currentTarget)}>{title}</button>
      <span className="research-note-embed-sync" title={t("此处只读显示来源的最新内容；修改来源后自动更新")}>{t("同步引用")}</span>
      {actions}
    </header>
    <ResearchReferenceBlocks source={source} error={error} state={state} onOpenNote={onOpenNote} path={[...path, address]}
      staticView={staticView} allTabs={allTabs} selectedTabs={selectedTabs} onSelectTab={onSelectTab} />
  </article>;
}

export function ResearchReferenceBlocks({ source, error, state, onOpenNote, ...options }: {
  source: ReturnType<typeof resolveNoteEmbed>;
  error: string | null;
} & Pick<ReadOnlyContentProps, 'state' | 'onOpenNote' | 'path' | 'staticView' | 'allTabs' | 'selectedTabs' | 'onSelectTab'>) {
  useLocale();
  const { note, items } = source;
  const blocks = !error && note?.blocks;
  const outline = useMemo(() => blocks ? groupResearchHeadings(buildResearchOutline(blocks)) : undefined, [blocks]);
  const citationNumbers = useMemo(() => !error && note && state.literature?.length
    ? researchNoteCitationNumbers({ ...note, blocks: items.flatMap(item => item.block ? [item.block] : []) }, state.notes) : undefined,
    [error, note, state.literature?.length, items, state.notes]);
  if (error) return <p className="research-note-embed-error" role="status">{localizeError(error)}</p>;
  if (!note) return <p className="research-note-embed-error" role="status">{t("来源笔记已删除或不在当前资料库中，请重新选择来源。")}</p>;
  return <ResearchNoteLinkContext.Provider value={{ notes: state.notes, symbols: state.symbols, terms: state.terms ?? [], state, sourceNoteId: note.id, citationNumbers, openNote: onOpenNote }}>
    <div className="research-reference-blocks">{items.map(item => (
      <div className="research-reference-item" data-referenced-block-id={item.id} key={item.id}>
        {item.block
          ? <ResearchReadOnlyContent {...options} block={item.block} note={note} state={state} onOpenNote={onOpenNote}
              headingsByBlock={outline} />
          : <p className="research-note-embed-error" role="status">{t("所引用的内容已删除，请调整引用范围。")}</p>}
      </div>
    ))}</div>
  </ResearchNoteLinkContext.Provider>;
}
