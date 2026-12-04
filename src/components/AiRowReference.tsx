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

export function AiDraftRows({ input, text, references, children, onOpen, onRemove, suspended }: {
  input: RefObject<HTMLTextAreaElement | null>; text: string; references: readonly AiInlineReference[]; children: ReactNode;
  onOpen: (noteId: string, blockId?: string, source?: HTMLElement) => void; onRemove: (inline: AiInlineReference) => void; suspended?: boolean;
}) {
  const mirror = useRef<HTMLDivElement>(null);
  const rows = references.filter(ref => ref.reference.kind === 'block');
  const show = rows.length > 0;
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
