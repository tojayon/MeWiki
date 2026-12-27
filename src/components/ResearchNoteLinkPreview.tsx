import { ArrowUpRight, Pencil, X } from 'lucide-react';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { findResearchBlock } from '../domain/researchBlockTree.ts';
import { defaultCalloutAppearance } from '../domain/researchCallout.ts';
import { resolveResearchNoteAtom } from '../domain/researchNoteAtoms.ts';
import { noteEmbedSelectionError, resolveNoteEmbed } from '../domain/researchNoteEmbed.ts';
import { parseResearchNoteLink, type ResearchNoteLink } from '../domain/researchNoteLinks.ts';
import type { ResearchNote, ResearchNotebookBlock } from '../domain/researchNotebook.ts';
import { parseResearchTable, serializeResearchTable } from '../domain/researchTable.ts';
import { t } from '../i18n/locale.ts';
import { useLocale } from '../i18n/react.ts';
import { useNoteBody } from '../state/useIndexedNotes.ts';
import type { AiPanelBounds } from './aiFloatingPanelLayout.ts';
import { EditInlineSymbolContext } from './ResearchInlineSymbolContext.ts';
import { ResearchNoteLinkContext } from './ResearchNoteLinkContext.ts';
import { ResearchReferenceBlocks } from './ResearchReadOnlyContent.tsx';
import { ResearchTableSwapContext } from './ResearchTableSwapContext.ts';
import { ResearchTermDisplayContext } from './ResearchTermDisplayContext.ts';
import { useFloatingWindow } from './useFloatingWindow.tsx';
import './ResearchNoteLinkPreview.css';

function atomContent(note: ResearchNote, address: NonNullable<ResearchNoteLink['atom']>): ResearchNotebookBlock | undefined {
  const atom = resolveResearchNoteAtom(note.blocks, address);
  if (!atom) return;
  const block = findResearchBlock(note.blocks, atom.blockId)?.block;
  // A link to a child should never expand its siblings in the preview.
  if (atom.kind === 'tab' && block?.type === 'examples') {
    return { ...block, tabs: block.tabs.filter(tab => tab.id === atom.childId) };
  }
  if (atom.kind === 'flow-step' && block?.type === 'flow') {
    const step = block.steps.find(step => step.id === atom.childId);
    return step && { type: 'callout', id: block.id, title: atom.title, text: step.text, appearance: step.appearance ?? defaultCalloutAppearance };
  }
  if (atom.kind === 'table' && (block?.type === 'paragraph' || block?.type === 'markdown')) {
    const table = parseResearchTable(block.text);
    if (table) return { ...block, text: serializeResearchTable({ ...table, before: '', after: '' }) };
  }
  return block;
}

function previewSource(notes: readonly ResearchNote[], link: ResearchNoteLink) {
  const { noteId, atom, blockIds } = link;
  if (blockIds) {
    const reference = { sourceNoteId: noteId, blockIds };
    return { source: resolveNoteEmbed(notes, reference), error: noteEmbedSelectionError(notes, undefined, reference, false) };
  }
  const note = notes.find(note => note.id === noteId);
  const items = atom ? [{ id: atom.blockId, block: note && atomContent(note, atom) }]
    : note?.blocks.map(block => ({ id: block.id, block })) ?? [];
  return { source: { note, items }, error: null };
}

function initialFrame(bounds: AiPanelBounds) {
  const width = Math.min(800, bounds.width - 24), height = Math.min(620, bounds.height - 24);
  return { width, height, x: bounds.left + (bounds.width - width) / 2, y: bounds.top + (bounds.height - height) / 2 };
}

type PreviewProps = {
  id?: string;
  target: HTMLElement;
  href: string;
  onEdit?: () => void;
  onClose: (restore?: boolean, next?: EventTarget | null) => void;
};

// Keep the note tree mounted and stable while the frame is being resized.
function PreviewWindow({ id, target, title, onClose, children }: Pick<PreviewProps, 'id' | 'target' | 'onClose'> & {
  title: string; children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const { windowProps, handles, beginMove } = useFloatingWindow(initialFrame);
  useLayoutEffect(() => {
    const panel = root.current!;
    if (!panel.matches(':popover-open')) panel.showPopover();
    panel.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target) && !target.contains(event.target)) onClose(false, event.target);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !(event.target instanceof Element) || event.target.closest('[popover]:popover-open') !== root.current) return;
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [target, onClose]);
  return <div ref={root} {...windowProps} id={id} role="dialog" aria-label={title} tabIndex={-1} popover="manual"
    className="research-note-content-preview" data-testid="research-note-group-preview"
    onPointerDown={event => {
      event.stopPropagation();
      if (event.target instanceof Element && event.target.closest('header') === event.currentTarget.firstElementChild && !event.target.closest('button')) beginMove(event);
    }}
    onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
    {children}
    {handles}
  </div>;
}

export default function ResearchNoteLinkPreview({ id, href, target, onEdit, onClose }: PreviewProps) {
  useLocale();
  const links = useContext(ResearchNoteLinkContext);
  const link = useMemo(() => parseResearchNoteLink(href), [href]);
  const notes = links?.state.notes;
  const preview = useMemo(() => notes && link && previewSource(notes, link), [notes, link]);
  const loading = useNoteBody(preview?.source.note);
  if (!links || !link || !preview) return null;
  const { source, error } = preview;
  const title = source.note?.title || t('来源笔记');
  const openNote: typeof links.openNote = (noteId, blockId, _source, atom) => {
    links.openNote(noteId, blockId, target, atom);
    onClose();
  };
  return <PreviewWindow id={id} title={target.textContent || title} target={target} onClose={onClose}>
    <header>
      <strong title={title}>{title}</strong>
      {onEdit && <button type="button" data-ui="icon-action" aria-label={t('编辑引用内容')} title={t('编辑引用内容')} onClick={onEdit}><Pencil size={16} /></button>}
      <button type="button" data-ui="icon-action" aria-label={t('打开来源')} title={t('打开来源')} disabled={!source.note || !!loading}
        onClick={() => openNote(link.noteId, link.atom?.blockId ?? (link.blockIds ? source.items.find(item => item.block)?.id : undefined), target, link.atom)}>
        <ArrowUpRight size={17} />
      </button>
      <button type="button" data-ui="icon-action" aria-label={t('关闭')} title={t('关闭')} onClick={() => onClose(true)}><X size={16} /></button>
    </header>
    <div className="research-note-preview-body is-readonly">
      <EditInlineSymbolContext.Provider value={null}>
        <ResearchTermDisplayContext.Provider value={null}>
          <ResearchTableSwapContext.Provider value={null}>
            {!loading && source.note && !source.items.length
              ? <p role="status">{t('这篇笔记暂无内容。')}</p>
              : <ResearchReferenceBlocks staticView source={source} error={loading ?? error} state={links.state} onOpenNote={openNote} />}
          </ResearchTableSwapContext.Provider>
        </ResearchTermDisplayContext.Provider>
      </EditInlineSymbolContext.Provider>
    </div>
  </PreviewWindow>;
}
