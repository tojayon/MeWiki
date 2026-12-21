import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Bold, Code, Highlighter, Italic, Link2, Strikethrough } from 'lucide-react';
import AiMascot from './AiMascot.tsx';
import { t } from '../i18n/locale.ts';
import { useLocale } from '../i18n/react.ts';
import type { ResearchNotebookState } from '../domain/researchNotebook.ts';
import { createAiTextSelection, type AiTextSelection } from '../ai/textSelection.ts';
import type { AiSelectionHint } from '../ai/selectionRanges.ts';
import type { AiPanelBounds } from './aiFloatingPanelLayout.ts';
import { researchLocationSelection, researchSelectionEditor, researchSelectionFormat, type ResearchSelectionFormat } from './researchSelectionFormat.ts';
import './AiSelectionToolbar.css';

const formats = [
  { type: 'strong', label: '加粗', Icon: Bold },
  { type: 'em', label: '斜体', Icon: Italic },
  { type: 'strike', label: '删除线', Icon: Strikethrough },
  { type: 'highlight', label: '高亮标记', Icon: Highlighter },
  { type: 'code', label: '行内代码', Icon: Code },
] as const;

interface Candidate {
  noteId: string;
  blockIds: string[];
  text: string;
  hints: AiSelectionHint[];
  anchor: AiPanelBounds;
  host: Element;
  range: Range;
  activeFormats: Partial<Record<ResearchSelectionFormat, boolean>>;
  canAskAi: boolean;
}
function selectedDocumentText(range: Range): string {
  const fragment = range.cloneContents();
  fragment.querySelectorAll('.research-heading-number, .research-text-view-toggle').forEach(element => element.remove());
  // Editor atoms display resolved labels and duplicate KaTeX accessibility/rendering trees.
  // Locate against their original source labels and a single TeX representation instead.
  fragment.querySelectorAll<HTMLElement>('[data-mewiki-reference]').forEach(element => {
    const label = element.dataset.mewikiReferenceLabel;
    if (label !== undefined) element.replaceWith(fragment.ownerDocument.createTextNode(label));
  });
  fragment.querySelectorAll('.katex').forEach(element => {
    const tex = element.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
    if (tex !== undefined && tex !== null) element.replaceWith(fragment.ownerDocument.createTextNode(tex));
  });
  return fragment.textContent ?? '';
}
function candidateFromDom(root: HTMLElement, state: ResearchNotebookState): Candidate | null {
  const selection = root.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return null;
  const range = selection.getRangeAt(0);
  const element = (node: Node) => node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement;
  const start = element(range.startContainer), end = element(range.endContainer);
  if (!start || !end || !root.contains(start) || !root.contains(end)) return null;
  const pane = start.closest<HTMLElement>('[data-reading-note-id]');
  if (!pane || pane !== end.closest('[data-reading-note-id]') || pane.closest('[aria-hidden=true]') ||
    start.closest('.research-note-embed') || end.closest('.research-note-embed') ||
    !start.closest('.research-read-text, .research-editable-text') || !end.closest('.research-read-text, .research-editable-text')) return null;
  const noteId = pane.dataset.readingNoteId!, note = state.notes.find(note => note.id === noteId);
  if (!note) return null;
  const selected = [...pane.querySelectorAll<HTMLElement>('[data-block-id]')].filter(block => range.intersectsNode(block) &&
    !block.classList.contains('is-examples') && !block.closest('.research-note-embed'));
  const blockIds = selected.map(block => block.dataset.blockId!);
  const text = (range.cloneContents().querySelector('.research-heading-number, .katex, [data-mewiki-reference]') ? selectedDocumentText(range) : selection.toString()).trim();
  if (!text) return null;
  const editor = researchSelectionEditor(range);
  const activeFormats: Candidate['activeFormats'] = {};
  if (editor) for (const { type } of formats) activeFormats[type] = researchSelectionFormat(editor, range, type);

  let canAskAi = text.length <= 4000 && blockIds.length > 0 && blockIds.length <= 20;
  const hints: AiSelectionHint[] = !canAskAi ? [] : selected.map(block => {
    const content = block.querySelector('.research-read-text, .research-editable-text');
    if (!content || !range.intersectsNode(content)) return { id: block.dataset.blockId!, text: '', prefix: '' };
    const clipped = range.cloneRange(), bounds = range.cloneRange();
    bounds.selectNodeContents(content);
    if (clipped.compareBoundaryPoints(Range.START_TO_START, bounds) < 0) clipped.setStart(bounds.startContainer, bounds.startOffset);
    if (clipped.compareBoundaryPoints(Range.END_TO_END, bounds) > 0) clipped.setEnd(bounds.endContainer, bounds.endOffset);
    const before = bounds.cloneRange(); before.setEnd(clipped.startContainer, clipped.startOffset);
    return { id: block.dataset.blockId!, text: selectedDocumentText(clipped), prefix: selectedDocumentText(before) };
  });
  canAskAi &&= hints.every(hint => !!hint.text.trim());
  // An active editor may contain text not committed to the controller until blur.
  // Validate its exact ranges after that commit; read surfaces can be checked now.
  if (canAskAi && (!start.closest('.research-editable-text') || !pane.contains(pane.ownerDocument.activeElement))) {
    try { createAiTextSelection(state, '', noteId, blockIds, text, hints); } catch { canAskAi = false; }
  }
  if (!canAskAi && !Object.values(activeFormats).some(value => value !== undefined)) return null;
  const rect = range.getBoundingClientRect();
  if (!rect.width || !rect.height || rect.bottom < 0 || rect.top > window.innerHeight) return null;
  return { noteId, blockIds, text, hints, range: range.cloneRange(), activeFormats, canAskAi,
    anchor: { left: rect.left, top: rect.top, width: rect.width, height: rect.height }, host: pane.closest('dialog') ?? root.ownerDocument.body };
}

export default function AiSelectionToolbar({ rootRef, state, libraryId, disabled, getState, onSelect, onError }: {
  rootRef: RefObject<HTMLElement | null>; state: ResearchNotebookState; libraryId: string; disabled: boolean;
  getState: () => ResearchNotebookState; onSelect: (selection: AiTextSelection, anchor: AiPanelBounds) => void;
  onError: (message: string) => void;
}) {
  const locale = useLocale();
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  const toolbar = useRef<HTMLDivElement | null>(null);
  const pendingAttach = useRef(0);
  const latest = useRef({ state, libraryId, disabled, getState, onSelect, onError });
  useLayoutEffect(() => { latest.current = { state, libraryId, disabled, getState, onSelect, onError }; }, [state, libraryId, disabled, getState, onSelect, onError]);
  useLayoutEffect(() => {
    const element = toolbar.current;
    if (!candidate || !element) return;
    const rect = element.getBoundingClientRect(), anchor = candidate.anchor;
    const below = anchor.top + anchor.height + 5;
    element.style.left = `${Math.max(8, Math.min(anchor.left, window.innerWidth - rect.width - 8))}px`;
    element.style.top = `${below + rect.height <= window.innerHeight - 8 ? below : Math.max(8, anchor.top - rect.height - 5)}px`;
  }, [candidate, locale, disabled]);
  const choose = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    const current = candidateFromDom(root, latest.current.getState());
    if (!current?.canAskAi || latest.current.disabled) return;
    // Commit the ordinary text editor before taking the source baseline.
    const active = document.activeElement;
    if (active instanceof HTMLElement && root.contains(active)) active.blur();
    const origin = latest.current.libraryId;
    setCandidate(null); document.getSelection()?.removeAllRanges();
    cancelAnimationFrame(pendingAttach.current);
    pendingAttach.current = requestAnimationFrame(() => {
      pendingAttach.current = 0;
      if (latest.current.libraryId !== origin || latest.current.disabled || !root.isConnected) return;
      try {
        const selection = createAiTextSelection(latest.current.getState(), origin, current.noteId, current.blockIds, current.text, current.hints);
        latest.current.onSelect(selection, current.anchor);
      } catch (cause) {
        // Keep the selection boundary strict, but make a failed handoff visible.
        latest.current.onError(cause instanceof Error ? cause.message : '选区无法准确定位，请重新选择文字，或使用本行内容菜单。');
      }
    });
  }, [rootRef]);
  useEffect(() => {
    let frame = 0, pointerSelecting = false;
    let dismissed = '';
    const signature = (value: Candidate | null) => value ? JSON.stringify([value.noteId, value.blockIds, value.text, value.hints]) : '';
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const root = rootRef.current;
        if (toolbar.current?.contains(document.activeElement)) return;
        const next = !latest.current.disabled && root ? candidateFromDom(root, latest.current.state) : null;
        if (!next || signature(next) !== dismissed) dismissed = '';
        setCandidate(next && signature(next) !== dismissed ? next : null);
      });
    };
    const down = (event: PointerEvent) => {
      if (toolbar.current?.contains(event.target as Node)) return;
      pointerSelecting = event.button === 0 && !!rootRef.current?.contains(event.target as Node);
      dismissed = ''; setCandidate(null);
    };
    const up = () => { pointerSelecting = false; update(); };
    const changed = (event: Event) => {
      if (event instanceof KeyboardEvent) {
        if (event.key === 'Escape') return;
        pointerSelecting = false;
      }
      if (!pointerSelecting) update();
    };
    const blur = () => { pointerSelecting = false; cancelAnimationFrame(frame); setCandidate(null); };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        dismissed = signature(rootRef.current && candidateFromDom(rootRef.current, latest.current.state));
        cancelAnimationFrame(frame); setCandidate(null); return;
      }
      if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.key === 'Enter' && rootRef.current && candidateFromDom(rootRef.current, latest.current.getState())?.canAskAi) {
        event.preventDefault(); event.stopPropagation(); choose();
      }
    };
    document.addEventListener('selectionchange', changed); document.addEventListener('pointerdown', down, true);
    document.addEventListener('pointerup', up, true); document.addEventListener('pointercancel', up, true); document.addEventListener('lostpointercapture', up, true);
    document.addEventListener('keyup', changed); document.addEventListener('keydown', key, true);
    window.addEventListener('scroll', update, true); window.addEventListener('resize', update);
    window.addEventListener('blur', blur); window.addEventListener('focus', update);
    return () => {
      cancelAnimationFrame(frame); cancelAnimationFrame(pendingAttach.current); document.removeEventListener('selectionchange', changed); document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointerup', up, true); document.removeEventListener('pointercancel', up, true); document.removeEventListener('lostpointercapture', up, true);
      document.removeEventListener('keyup', changed); document.removeEventListener('keydown', key, true);
      window.removeEventListener('scroll', update, true); window.removeEventListener('resize', update);
      window.removeEventListener('blur', blur); window.removeEventListener('focus', update);
    };
  }, [rootRef, choose]);
  if (!candidate || disabled) return null;
  const showFormats = Object.values(candidate.activeFormats).some(value => value !== undefined);
  const canLink = showFormats && candidate.range.startContainer.isConnected && !!researchLocationSelection(candidate.range);
  return createPortal(<div ref={toolbar} className="mewiki-ai-selection-toolbar" role="toolbar" aria-label={t('选中文字工具')}
    onPointerDown={event => event.preventDefault()}>
    {showFormats && formats.map(({ type, label, Icon }) => <button key={type} type="button" data-ui="menu-action"
      aria-label={t(label)} title={t(label)} aria-pressed={candidate.activeFormats[type] ?? false}
      disabled={candidate.activeFormats[type] === undefined} onClick={() => {
        const editor = researchSelectionEditor(candidate.range), root = rootRef.current;
        if (!editor || !root?.contains(editor.dom)) return;
        researchSelectionFormat(editor, candidate.range, type, true);
        setCandidate(candidateFromDom(root, latest.current.getState()));
      }}><Icon size={16} aria-hidden="true" /></button>)}
    {canLink && <button type="button" data-ui="menu-action" aria-label={t("关联实验")} title={t("关联实验")}
      onClick={() => { researchLocationSelection(candidate.range)?.(); setCandidate(null); }}><Link2 size={16} aria-hidden="true" /></button>}
    {candidate.canAskAi && <button type="button" data-ui="menu-action" className={showFormats ? 'mewiki-selection-ai-action is-separated' : 'mewiki-selection-ai-action'} aria-label={t('用 AI 处理选中文字')} title={t('用 AI 处理选中文字')} aria-keyshortcuts="Alt+Enter" onClick={choose}><AiMascot size={22} /></button>}
  </div>, candidate.host);
}
