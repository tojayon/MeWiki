import { useContext, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ArrowUpRight, X } from 'lucide-react';
import { resolveAiBlockReference } from '../ai/references.ts';
import type { AiInlineReference } from '../ai/inlineReferences.ts';
import { t } from '../i18n/locale.ts';
import { ResearchNoteLinkContext } from './ResearchNoteLinkContext.ts';
import ResearchReadOnlyContent from './ResearchReadOnlyContent.tsx';
import { useFormulaPopover } from './useFormulaPopover.ts';

function RowPreview({ inline, anchor, onClose, onOpen, onRemove }: {
  inline: AiInlineReference; anchor: HTMLButtonElement; onClose: (focus?: boolean) => void;
  onOpen: (noteId: string, blockId?: string, source?: HTMLElement) => void; onRemove?: () => void;
}) {
  const context = useContext(ResearchNoteLinkContext);
  const state = context?.state;
  const row = state && resolveAiBlockReference(state, inline.reference);
  const ref = useRef<HTMLDivElement>(null), triggerRef = useRef<HTMLElement>(anchor);
  useFormulaPopover({ ref, triggerRef, getAnchor: () => anchor.getBoundingClientRect(), onCancel: onClose });
  useLayoutEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);
  return <div ref={ref} popover="manual" role="dialog" aria-label={inline.text} tabIndex={-1} className="mewiki-ai-row-preview">
    <header><strong>{row?.note.title || t('内容行详情')}</strong>
      {row && <button type="button" data-ui="icon-action" title={t('打开原文')} aria-label={t('打开原文')} onClick={() => { onClose(); onOpen(row.noteId, row.blockId, anchor); }}><ArrowUpRight size={14} /></button>}
      <button type="button" data-ui="icon-action" aria-label={t('关闭')} onClick={() => onClose(true)}><X size={14} /></button>
    </header>
    <div className="mewiki-ai-row-preview-body">
      {row && state && context ? <ResearchNoteLinkContext.Provider value={{ ...context, sourceNoteId: row.noteId }}>
        <ResearchReadOnlyContent block={row.block} note={row.note} state={state} staticView onOpenNote={onOpen} />
      </ResearchNoteLinkContext.Provider> : <p>{t('引用对象不可用')}</p>}
    </div>
    {onRemove && <button type="button" className="mewiki-ai-row-remove" onClick={() => { onClose(); onRemove(); }}>{t('移除此内容行引用')}</button>}
  </div>;
}

export function AiRowReference({ inline, onOpen, onRemove, suspended }: {
  inline: AiInlineReference; onOpen: (noteId: string, blockId?: string, source?: HTMLElement) => void;
  onRemove?: () => void; suspended?: boolean;
}) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  if (suspended && anchor) setAnchor(null);
  return <><button type="button" className="mewiki-ai-inline-reference mewiki-ai-row-reference" aria-haspopup="dialog" aria-expanded={!!anchor && !suspended}
    onClick={event => { const button = event.currentTarget; setAnchor(current => current ? null : button); }}>{inline.text}</button>
    {anchor && !suspended && <RowPreview inline={inline} anchor={anchor} onOpen={onOpen} onRemove={onRemove} onClose={focus => {
      setAnchor(null);
      if (focus) anchor.focus({ preventScroll: true });
    }} />}
  </>;
}

function bindRowSelection(field: HTMLTextAreaElement, rows: readonly AiInlineReference[]) {
  let composing = false;
  const startComposition = () => { composing = true; };
  const normalize = () => {
    if (composing) return;
    const { selectionStart: start, selectionEnd: end, selectionDirection: direction } = field;
    const first = rows.find(row => row.start < start && start < row.end);
    if (start === end) {
      if (first) {
        const boundary = start - first.start < first.end - start ? first.start : first.end;
        field.setSelectionRange(boundary, boundary);
      }
      return;
    }
    const last = rows.find(row => row.start < end && end < row.end);
    if (first || last) field.setSelectionRange(first?.start ?? start, last?.end ?? end, direction);
  };
  const finishComposition = () => { composing = false; normalize(); };
  const keydown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || composing) return;
    const { selectionStart: start, selectionEnd: end, selectionDirection: direction } = field;
    const deleting = event.key === 'Backspace' || event.key === 'Delete';
    const horizontal = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
    if (!deleting && (!horizontal || event.altKey || event.metaKey)) return;
    if (start !== end && (deleting || !event.shiftKey)) { normalize(); return; }
    const forward = event.key === 'ArrowRight' || event.key === 'Delete';
    const head = direction === 'backward' ? start : end;
    const row = rows.find(({ start, end }) => forward ? start <= head && head < end : start < head && head <= end);
    if (!row) return;
    if (deleting) {
      // Let the browser delete this selection in its native editing transaction.
      field.setSelectionRange(row.start, row.end);
      return;
    }
    event.preventDefault();
    const boundary = forward ? row.end : row.start;
    if (!event.shiftKey) field.setSelectionRange(boundary, boundary);
    else {
      const anchor = direction === 'backward' ? end : start;
      field.setSelectionRange(Math.min(anchor, boundary), Math.max(anchor, boundary), boundary < anchor ? 'backward' : 'forward');
    }
  };
  field.addEventListener('keydown', keydown);
  field.addEventListener('selectionchange', normalize);
  field.addEventListener('compositionstart', startComposition);
  field.addEventListener('compositionend', finishComposition);
  return () => {
    field.removeEventListener('keydown', keydown);
    field.removeEventListener('selectionchange', normalize);
    field.removeEventListener('compositionstart', startComposition);
    field.removeEventListener('compositionend', finishComposition);
  };
}

export function AiDraftRows({ input, text, references, children, onOpen, onRemove, suspended }: {
  input: RefObject<HTMLTextAreaElement | null>; text: string; references: readonly AiInlineReference[]; children: ReactNode;
  onOpen: (noteId: string, blockId?: string, source?: HTMLElement) => void; onRemove: (inline: AiInlineReference) => void; suspended?: boolean;
}) {
  const mirror = useRef<HTMLDivElement>(null);
  const rows = references.filter(ref => ref.reference.kind === 'block');
  const show = rows.length > 0;
  useLayoutEffect(() => {
    const field = input.current, atomic = references.filter(ref => ref.reference.kind === 'block');
    if (field && atomic.length) return bindRowSelection(field, atomic);
  }, [input, references]);
  useLayoutEffect(() => {
    const field = input.current, layer = mirror.current;
    if (!field || !layer) return;
    const align = () => {
      const style = getComputedStyle(field);
      layer.style.inset = `${field.clientTop}px auto auto ${field.clientLeft}px`;
      layer.style.width = `${field.clientWidth}px`;
      layer.style.height = `${field.clientHeight}px`;
      layer.style.font = style.font;
      layer.style.padding = style.padding;
      layer.style.letterSpacing = style.letterSpacing;
      layer.scrollTop = field.scrollTop;
    };
    align();
    const observer = new ResizeObserver(align);
    observer.observe(field);
    field.addEventListener('scroll', align);
    return () => { observer.disconnect(); field.removeEventListener('scroll', align); };
  }, [input, show, text]);
  return <div className="mewiki-ai-draft-rows">
    {children}
    {show && <div className="mewiki-ai-draft-mirror" ref={mirror}>
      {rows.map((row, index) => <span key={`${row.reference.id}:${row.start}`}><span aria-hidden="true">{text.slice(rows[index - 1]?.end ?? 0, row.start)}</span><AiRowReference inline={row} onOpen={onOpen} onRemove={() => onRemove(row)} suspended={suspended} /></span>)}
      <span aria-hidden="true">{text.slice(rows.at(-1)?.end ?? 0)}{text.endsWith('\n') && '\u200b'}</span>
    </div>}
  </div>;
}
