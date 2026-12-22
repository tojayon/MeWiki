import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Archive, ArrowLeft, Check, ChevronLeft, ChevronRight, GitBranch, History, Pencil, RotateCcw, Undo2 } from 'lucide-react';
import { reviewMetadata, reviewStatus, type ReviewDecision } from '../ai/externalReviewBatch.ts';
import type { ReviewEvent, ReviewFields } from '../ai/reviewEvents.ts';
import { applyExternalEdit, canMergeField, overlap, suggestedFields, undoExternalEdit, versionFields, versionPair } from '../ai/reviewMerge.ts';
import { nativeFingerprint } from '../ai/nativeEdits.ts';
import type { AiNativeProposal } from '../ai/nativeProposals.ts';
import type { AiSession } from '../ai/session.ts';
import { normalizeResearchBlock, type ResearchNotebookState } from '../domain/researchNotebook.ts';
import { noteEmbedBlockLabel } from '../domain/researchNoteEmbed.ts';
import { localizeError, t } from '../i18n/locale.ts';
import { useLocale } from '../i18n/react.ts';
import { useAiReviewSurface } from './useAiReviewSurface.ts';
import { aiReviewFieldLabel } from './aiReviewFieldLabels.ts';
import { nativeOperationLabel } from './aiNativeLabels.ts';
import './AiReviewVersions.css';

function statusLabel(status: ReturnType<typeof reviewStatus>) {
  return { pending: t('待审阅'), applied: t('已应用'), archived: t('已移出待审'), undone: t('已撤回'), same: t('已一致') }[status];
}
function eventLabel(action: ReviewEvent['action']) {
  return { apply: t('已应用'), resolve: t('已解决冲突'), archive: t('已移出待审'), restore: t('已恢复待审'),
    undo: t('已撤回'), same: t('已一致'), adjust: t('已调整建议') }[action];
}
function tabPreview(value: unknown) {
  if (!value || typeof value !== 'object' || !('title' in value) || typeof value.title !== 'string' ||
    !('blocks' in value) || !Array.isArray(value.blocks)) return;
  const lines = [value.title];
  for (const item of value.blocks) {
    // Old display-only events may have incomplete fields. Fall back to their stored value.
    try {
      const block = normalizeResearchBlock(item);
      if (!block) return;
      lines.push(block.type === 'noteEmbed' ? t`引用笔记内容 · ${block.sourceTitle || block.sourceNoteId}` : noteEmbedBlockLabel(block));
    } catch { return; }
  }
  return lines.join('\n');
}
function fieldValue(key: string, value: unknown) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? t('是') : t('否');
  if (key === 'tab' || key === 'tabs' && Array.isArray(value)) {
    const tabs = (Array.isArray(value) ? value : [value]).map(tabPreview);
    if (tabs.length && tabs.every(Boolean)) return tabs.join('\n\n');
  }
  return JSON.stringify(value, null, 2);
}
function Fields({ name, fields }: { name: string; fields: ReviewFields }) {
  // Insertions store the full block for undo. Compare its content like a field update.
  const block = fields.block;
  const contents = block && typeof block === 'object' && !Array.isArray(block)
    ? Object.entries(block).filter(([key]) => key !== 'id' && key !== 'type')
    : undefined;
  const items = contents?.length ? contents : Object.entries(fields);
  return <section className="mewiki-version-fields">
    <h3>{name}</h3>
    {!items.length && <span>—</span>}
    {items.map(([key, value]) => <div key={key}>
      {key !== 'text' && key !== 'block' && <strong>{aiReviewFieldLabel(key)}</strong>}
      <pre>{fieldValue(key, value)}</pre>
    </div>)}
  </section>;
}
function inspect(state: ResearchNotebookState, session: AiSession, selected: AiNativeProposal) {
  const change = session.changes.find(item => item.proposalId === selected.id);
  const pair = change && versionPair(change, selected.edit);
  const current = versionFields(state.notes.find(item => item.id === selected.targetId), selected.edit);
  const proposed = suggestedFields(selected);
  const original = versionFields(selected.before as ResearchNotebookState['notes'][number], selected.edit);
  const base = pair?.after ?? original;
  const target = pair?.before ?? proposed;
  const attempt = (resolve: boolean) => {
    const next = change ? undoExternalEdit(state, selected, change, session.libraryId, resolve ? {} : undefined)
      : applyExternalEdit(state, selected, session.libraryId, resolve).state;
    return versionFields(next.notes.find(item => item.id === selected.targetId), selected.edit);
  };
  let message = '', result: ReviewFields | undefined, resolvable = false;
  try { result = attempt(false); }
  catch (error) {
    message = error instanceof Error ? error.message : 'AI 修改预览不可用。';
    if (message === overlap && selected.edit.action !== 'block-insert') {
      try { result = attempt(true); resolvable = true; }
      catch (reason) { if (reason instanceof Error) message = reason.message; }
    }
  }
  return { current, original, proposed, base, target, result, message, resolvable };
}
export default function AiReviewVersions({ session, state, selected, proposals, onSelect, onClose, onDecision, busy, blocked, error, pageControls, panelControls }: {
  session: AiSession; state: ResearchNotebookState; selected: AiNativeProposal; proposals: AiNativeProposal[];
  onSelect: (id: string) => void; onClose: () => void; busy: boolean; blocked: string; error: string;
  onDecision: (ids: string[], decision: ReviewDecision) => Promise<boolean>; pageControls?: ReactNode; panelControls?: ReactNode;
}) {
  const locale = useLocale();
  const root = useAiReviewSurface();
  const close = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { close.current?.focus({ preventScroll: true }); }, []);
  const { id, targetId, edit } = selected;
  const index = proposals.indexOf(selected);
  const metadata = reviewMetadata(session);
  const events = metadata.events?.filter(event => event.proposalId === id).reverse() ?? [];
  const status = reviewStatus(session, id);
  const applied = status === 'applied', archived = status === 'archived' || status === 'same';
  const { current, original, proposed, base, target, result, message, resolvable } = useMemo(
    () => inspect(state, session, selected), [state, session, selected]);
  const [draft, setDraft] = useState<{ value: Record<string, string>; source: string; changed?: boolean }>();
  const [discard, setDiscard] = useState<'close' | 'cancel'>();
  const continueButton = useRef<HTMLButtonElement>(null);
  const cancel = (exit: boolean) => {
    if (draft?.changed) { setDiscard(exit ? 'close' : 'cancel'); return; }
    setConfirm(undefined); setDraft(undefined);
    if (exit) onClose();
  };
  const [confirm, setConfirm] = useState<string>();
  const currentKey = nativeFingerprint(current);
  const stale = !!draft && draft.source !== currentKey || !!confirm && confirm !== currentKey;
  const manual = Object.keys(target).filter(key => canMergeField(key, target[key]) && nativeFingerprint(target[key]) !== nativeFingerprint(base[key]));
  const historical = (event: ReviewEvent) => {
    if (!event.after || !['resolve', 'apply', 'adjust'].includes(event.action)) return;
    const value: Record<string, string> = {};
    for (const key of manual) {
      const field = event.after[key];
      if (typeof field !== 'string') return;
      value[key] = field;
    }
    if (manual.some(key => value[key] !== current[key])) return value;
  };
  const undoGroup = events.find(event => event.action === 'apply' || event.action === 'resolve')?.group;
  const related = applied && undoGroup ? proposals.filter(item => reviewStatus(session, item.id) === 'applied' &&
    metadata.events?.findLast(event => event.proposalId === item.id && (event.action === 'apply' || event.action === 'resolve'))?.group === undoGroup) : [];
  const disabled = busy || !!blocked;
  const editor = useRef<HTMLDivElement>(null);
  const editing = !!draft;
  useLayoutEffect(() => {
    if (discard) continueButton.current?.focus();
    else if (editing) editor.current?.querySelector('textarea')?.focus();
  }, [editing, discard]);
  useLayoutEffect(() => {
    if (!draft?.changed) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [draft?.changed]);
  const act = async (decision: ReviewDecision, ids = [id]) => {
    if (disabled || stale) return;
    if (await onDecision(ids, decision)) { setDraft(undefined); setConfirm(undefined); }
  };
  const date = (at: string) => new Date(at).toLocaleString(locale, { hour12: false });
  const note = state.notes.find(item => item.id === targetId);
  const pending = status === 'pending' || status === 'undone';
  const compare = applied || pending;
  const detail = (item: AiNativeProposal) => {
    const field = item.edit.title ?? Object.values(item.edit.fields).find(value => typeof value === 'string' && value.trim());
    return [item.title, nativeOperationLabel(item.edit.action), typeof field === 'string' ? field.slice(0, 32) : ''].filter(Boolean).join(' · ');
  };
  return <section ref={root} className="mewiki-ai-review mewiki-review-versions" data-testid="mewiki-review-versions" aria-label={t('版本记录')}
    onKeyDown={event => {
      if (event.key !== 'Escape' || busy || event.nativeEvent.isComposing) return;
      event.preventDefault(); event.stopPropagation();
      if (discard) setDiscard(undefined);
      else cancel(!draft && !confirm);
    }}>
    <header className="mewiki-ai-review-toolbar" role="toolbar" aria-label={t('版本记录')}>
      <div className="mewiki-ai-review-leading">{pageControls}<GitBranch size={16} /><strong>{t('版本记录')}</strong>
        <span className="mewiki-ai-review-status">{date(metadata.submittedAt)}</span>
      </div>
      <div className="mewiki-ai-review-actions">
        <button type="button" data-ui="icon-action" aria-label={t('上一项建议')} disabled={!index || busy || !!draft}
          onClick={() => onSelect(proposals[index - 1].id)}><ChevronLeft size={16} /></button>
        <span className="mewiki-ai-review-position">{index + 1}/{proposals.length}</span>
        <button type="button" data-ui="icon-action" aria-label={t('下一项建议')} disabled={index + 1 === proposals.length || busy || !!draft}
          onClick={() => onSelect(proposals[index + 1].id)}><ChevronRight size={16} /></button>
        <button ref={close} type="button" data-ui="icon-action" aria-label={t('返回编辑')} title={t('返回编辑')} disabled={busy}
          onClick={() => cancel(true)}><ArrowLeft size={17} /></button>{panelControls}
      </div>
    </header>
    <div className="mewiki-ai-review-scroll" tabIndex={0}>
      <article className="mewiki-version-content">
        <select aria-label={t('本批建议')} value={id} disabled={busy || !!draft} onChange={event => onSelect(event.target.value)}>
          {proposals.map((item, i) => <option key={item.id} value={item.id}>
            {i + 1} · {statusLabel(reviewStatus(session, item.id))} · {detail(item)}
          </option>)}
        </select>
        <div className="mewiki-version-title"><h2>{note?.title || selected.title}</h2><span data-status={status}>{statusLabel(status)}</span></div>
        {(blocked || error || compare && message || stale) && <p className="mewiki-version-problem" role="alert">
          {stale ? t('合并期间正文已变化，请取消后重新核对。') : localizeError(blocked || error || message)}
        </p>}
        <div className="mewiki-version-columns">
          <Fields name={applied ? t('应用后') : t('提交时原文')} fields={base} />
          <Fields name={t('当前内容')} fields={current} />
          <Fields name={applied ? t('应用前') : t('AI 建议')} fields={target} />
        </div>
        {compare && result && nativeFingerprint(result) !== nativeFingerprint(target) && nativeFingerprint(result) !== currentKey &&
          <Fields name={applied ? t('撤回预览') : t('合并预览')} fields={result} />}
        {draft && <div className="mewiki-version-edit" ref={editor}>
          {Object.entries(draft.value).map(([key, value]) => <label key={key}>{aiReviewFieldLabel(key)}
            <textarea rows={6} aria-label={t`合并结果 · ${aiReviewFieldLabel(key)}`} value={value} disabled={busy}
              onChange={event => {
                setDiscard(undefined);
                setDraft({ ...draft, changed: true, value: { ...draft.value, [key]: event.target.value } });
              }} />
          </label>)}
        </div>}
        <div className="mewiki-review-decisions">
          {discard ? <>
            <span role="alert">{t('合并稿尚未应用。')}</span>
            <button ref={continueButton} type="button" className="is-primary" onClick={() => setDiscard(undefined)}>{t('继续合并')}</button>
            <button type="button" onClick={() => {
              setDraft(undefined); setDiscard(undefined);
              if (discard === 'close') onClose();
            }}>{t('放弃合并稿')}</button>
          </> : draft || confirm ? <>
            <button type="button" className="is-primary" disabled={disabled || stale} onClick={() => void act(applied ?
              { action: 'undo', resolveUndo: true, text: draft?.value } : { action: 'resolve', text: draft?.value })}>
              <Check size={15} />{draft ? t('应用合并结果') : applied ? t('确认恢复应用前内容') : t('确认采用 AI 建议')}
            </button>
            <button type="button" disabled={busy} onClick={() => cancel(false)}>{t('取消')}</button>
          </> : <>
            {compare && !message && <button type="button" className="is-primary" disabled={disabled}
              onClick={() => void act({ action: applied ? 'undo' : 'apply' })}>
              {applied ? <Undo2 size={15} /> : <Check size={15} />}{applied ? t('撤回此修改') : status === 'undone' ? t('再次应用') : t('应用建议')}
            </button>}
            {compare && resolvable && <button type="button" disabled={disabled} onClick={() => setConfirm(currentKey)}>
              {applied ? t('恢复应用前内容') : t('采用 AI 建议')}
            </button>}
            {compare && result && !!manual.length && edit.action !== 'block-insert' &&
              <button type="button" disabled={disabled} onClick={() => setDraft({
                source: currentKey, value: Object.fromEntries(manual.map(key => [key, String(result[key] ?? '')])),
              })}><Pencil size={14} />{t('手动合并')}</button>}
            {pending && <button type="button" disabled={disabled} onClick={() => void act({ action: 'archive' })}>
              <Archive size={14} />{t('移出待审')}</button>}
            {(archived || status === 'undone') && <button type="button" disabled={disabled}
              onClick={() => void act({ action: 'restore' })}><RotateCcw size={14} />{t('恢复待审')}</button>}
            {related.length > 1 && <button type="button" disabled={disabled} onClick={() => void act({ action: 'undo' }, related.map(item => item.id))}>
              <Undo2 size={14} />{t`撤回本批同时应用的 ${related.length} 项`}</button>}
          </>}
        </div>
        <div className="mewiki-version-log">
          <h3><History size={14} />{t('操作记录')}</h3>
          {events.map(event => <details key={event.group}>
            <summary><span>{eventLabel(event.action)}</span><time dateTime={event.at}>{date(event.at)}</time></summary>
            {(event.before || event.after) && <div className="mewiki-version-columns">
              {event.before && <Fields name={t('操作前')} fields={event.before} />}
              {event.after && <Fields name={t('操作后')} fields={event.after} />}
            </div>}
            {pending && !draft && !confirm && result && historical(event) &&
              <div className="mewiki-review-decisions"><button type="button" disabled={disabled}
                onClick={() => setDraft({ source: currentKey, value: historical(event)! })}><Pencil size={14} />{t('以此版本合并')}</button></div>}
            {event.baseRevision && <small>{t('资料库版本')} {event.baseRevision}</small>}
          </details>)}
          <details><summary><span>{t('提交建议')}</span><time dateTime={metadata.submittedAt}>{date(metadata.submittedAt)}</time></summary>
            <div className="mewiki-version-columns"><Fields name={t('提交时原文')} fields={original} />
              <Fields name={t('AI 建议')} fields={events.findLast(event => event.action === 'adjust')?.before ?? proposed} /></div>
            {metadata.baseRevision && <small>{t('资料库版本')} {metadata.baseRevision}</small>}
          </details>
        </div>
      </article>
    </div>
  </section>;
}
