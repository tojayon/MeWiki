import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { readGraphView } from 'megraph-commands';
import { toSVG } from 'megraph/svg';
import ResearchDiagramViewer from './ResearchDiagramViewer.tsx';
import { parseDiagramGraph } from '../domain/researchDiagram.ts';
import { Archive, ArrowLeft, Check, ChevronLeft, ChevronRight, GitBranch, History, Pencil, RotateCcw, Undo2 } from 'lucide-react';
import { reviewMetadata, reviewStatus, type ReviewDecision } from '../ai/externalReviewBatch.ts';
import { withProposalDependencies } from '../ai/proposalDependencies.ts';
import type { ReviewEvent, ReviewFields } from '../ai/reviewEvents.ts';
import { applyExternalEdit, canMergeField, overlap, suggestedFields, undoExternalEdit, versionFields, versionPair } from '../ai/reviewMerge.ts';
import { AI_SNAPSHOT_DEPTH_LIMIT } from '../ai/limits.ts';
import { nativeEntity, nativeFingerprint } from '../ai/nativeEdits.ts';
import type { AiNativeProposal } from '../ai/nativeProposals.ts';
import type { AiSession } from '../ai/session.ts';
import { normalizeResearchBlock, type ResearchNotebookState } from '../domain/researchNotebook.ts';
import { noteEmbedBlockLabel } from '../domain/researchNoteEmbed.ts';
import { localizeError, t } from '../i18n/locale.ts';
import { useLocale } from '../i18n/react.ts';
import { useAiReviewSurface } from './useAiReviewSurface.ts';
import { aiReviewFieldLabel, reviewEntryValue, reviewFolderName, reviewFolderSnapshot, reviewFolderValue } from './aiReviewFieldLabels.ts';
import { nativeOperationLabel } from './aiNativeLabels.ts';
import { literatureTypeLabel } from './literatureTypeLabel.ts';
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
function noteBody(blocks: unknown[], depth = 0): string {
  if (depth > AI_SNAPSHOT_DEPTH_LIMIT) return '…';
  return blocks.map(value => {
    const block = normalizeResearchBlock(value);
    if (!block) return '—';
    if (block.type === 'noteEmbed') return t`引用笔记内容 · ${block.sourceTitle || block.sourceNoteId}`;
    if (block.type === 'examples') return [block.title, ...block.tabs.map(tab =>
      [tab.title, noteBody(tab.blocks, depth + 1)].filter(Boolean).join('\n'))].filter(Boolean).join('\n');
    if (block.type === 'callout') return [block.title, block.text, noteBody(block.blocks ?? [], depth + 1)].filter(Boolean).join('\n');
    if (block.type === 'formula') return [block.tex, block.caption, block.conditions].filter(Boolean).join('\n');
    if (block.type === 'list') return block.items.join('\n');
    return 'text' in block && typeof block.text === 'string' ? block.text : noteEmbedBlockLabel(block);
  }).join('\n\n');
}
function fieldValue(key: string, value: unknown) {
  if (key === 'blocks' && Array.isArray(value)) return noteBody(value) || '—';
  if (key === 'library') return value === 'foundation' ? t('基础理论') : t('研究记录');
  if (key === 'itemType' && typeof value === 'string') return literatureTypeLabel(value);
  if (key === 'pdf' && value) return t('PDF 原文');
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? t('是') : t('否');
  if (key === 'tab' || key === 'tabs' && Array.isArray(value)) {
    const tabs = (Array.isArray(value) ? value : [value]).map(tabPreview);
    if (tabs.length && tabs.every(Boolean)) return tabs.join('\n\n');
  }
  return JSON.stringify(value, null, 2);
}
function BoardVersion({ value }: { value: unknown }) {
  const testId = useId();
  const [expanded, setExpanded] = useState(false);
  const preview = useMemo(() => {
    try {
      const board = parseDiagramGraph(JSON.stringify(value));
      const visible = readGraphView(board);
      const labels = new Map(visible.nodes.map(node => [node.id, node.label]));
      const lines = visible.edges.map(edge => {
        const label = [labels.get(edge.source), edge.label, labels.get(edge.target)].filter(Boolean).join(' → ');
        const style = edge.motion?.kind === 'particles' ? t('粒子流动') : edge.motion?.kind === 'dash' ? t('动态虚线') :
          edge.dashed ? t('虚线') : '';
        return style ? label + ' · ' + style : label;
      });
      const connected = new Set(visible.edges.flatMap(edge => [edge.source, edge.target]));
      lines.push(...visible.nodes.filter(node => !connected.has(node.id)).map(node => node.label));
      return { image: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(toSVG(board)), text: lines.join('\n') };
    } catch { return null; }
  }, [value]);
  if (!preview) return <span>—</span>;
  return <div className="mewiki-version-board">
    <button type="button" aria-label={t('查看白板预览')} title={t('放大预览')} onClick={() => setExpanded(true)}>
      <img src={preview.image} alt={t('MeGraph 白板')} />
    </button>
    <pre>{preview.text || t('空白白板')}</pre>
    {expanded && <ResearchDiagramViewer source={preview.image} title={t('MeGraph 白板')} imageLabel={t('MeGraph 白板')}
      testId={'version-board-' + testId} onClose={() => setExpanded(false)} />}
  </div>;
}

function Fields({ name, fields, symbolName, state }: { state: ResearchNotebookState; name: string; fields: ReviewFields; symbolName: (id: string) => string | undefined }) {
  // Insertions store the full block for undo. Compare its content like a field update.
  const block = fields.block;
  const data = block && typeof block === 'object' && !Array.isArray(block) ? block as ReviewFields : fields;
  const items = Object.entries(data).filter(([key]) =>
    !(data.type === 'diagram' && (data.mode === 'megraph' ? ['mode', 'code', 'strokes'].includes(key) : key === 'graph')) &&
    (data === fields || (key !== 'id' && key !== 'type')) && (key !== 'pdf' || !data.pdfName) &&
    (key !== 'aliases' || !Array.isArray(data.aliasEntries) || !data.aliasEntries.length));
  return <section className="mewiki-version-fields">
    <h3>{name}</h3>
    {!items.length && <span>—</span>}
    {items.map(([key, value]) => <div key={key}>
      {key !== 'text' && key !== 'block' && <strong>{aiReviewFieldLabel(key)}</strong>}
      {key === 'graph' ? <BoardVersion value={value} /> :
        <pre>{reviewFolderValue(state, key, value) ?? reviewEntryValue(key, value, symbolName) ?? fieldValue(key, value)}</pre>}
    </div>)}
  </section>;
}
function inspect(state: ResearchNotebookState, session: AiSession, selected: AiNativeProposal, proposals: AiNativeProposal[]) {
  const change = session.changes.find(item => item.proposalId === selected.id);
  const pair = change && versionPair(change, selected.edit);
  const fields = (notebook: ResearchNotebookState) => versionFields(
    nativeEntity(notebook, selected.target, selected.targetId) as Record<string, unknown> | null, selected.edit);
  const current = fields(state);
  const proposed = suggestedFields(selected);
  const original = versionFields(selected.before as Record<string, unknown> | null, selected.edit);
  const base = pair?.after ?? original;
  const target = pair?.before ?? proposed;
  const attempt = (resolve: boolean) => {
    if (change) return undoExternalEdit(state, selected, change, session.libraryId, resolve ? {} : undefined);
    const pending = proposals.filter(item => ['pending', 'undone'].includes(reviewStatus(session, item.id)));
    const ordered = pending.includes(selected) ? withProposalDependencies(pending, [selected]) : [selected];
    return ordered.reduce((current, item) => applyExternalEdit(current, item, session.libraryId,
      resolve && item.id === selected.id).state, state);
  };
  let message = '', preview: ResearchNotebookState | undefined, resolvable = false;
  try { preview = attempt(false); }
  catch (error) {
    message = error instanceof Error ? error.message : 'AI 修改预览不可用。';
    if (message === overlap && selected.target !== 'folder' && selected.edit.action !== 'block-insert') {
      try { preview = attempt(true); resolvable = true; }
      catch (reason) { if (reason instanceof Error) message = reason.message; }
    }
  }
  return { current, original, proposed, base, target, result: preview && fields(preview), preview, message, resolvable };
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
  const { current, original, proposed, base, target, result, preview, message, resolvable } = useMemo(
    () => inspect(state, session, selected, proposals), [state, session, selected, proposals]);
  const snapshot = useMemo(() => reviewFolderSnapshot(preview ?? state, edit), [preview, state, edit]);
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
  const manual = selected.target === 'folder' || !selected.before || edit.action.endsWith('-delete') ? [] : Object.keys(target)
    .filter(key => canMergeField(key, target[key]) && nativeFingerprint(target[key]) !== nativeFingerprint(base[key]));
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
  const entity = nativeEntity(state, selected.target, targetId);
  const targetTitle = entity && ('name' in entity ? entity.name : entity.title);
  const symbolName = (symbolId: string) => state.symbols.find(item => item.id === symbolId)?.name ??
    proposals.find(item => item.target === 'symbol' && item.targetId === symbolId)?.title;
  const pending = status === 'pending' || status === 'undone';
  const compare = applied || pending;
  const detail = (item: AiNativeProposal) => {
    if (item.edit.action === 'note-create') return [item.title, t('新建笔记'), fieldValue('library', item.edit.fields.library)].join(' · ');
    if (item.target === 'folder') return [item.title, nativeOperationLabel(item.edit.action),
      item.edit.action === 'folder-rename' && item.edit.fields.name].filter(Boolean).join(' · ');
    const field = item.edit.title ?? ('folderId' in item.edit.fields ? reviewFolderName(preview ?? state, item.edit.fields.folderId) : undefined) ?? Object.values(item.edit.fields).find(value => typeof value === 'string' && value.trim());
    const summary = item.target === 'symbol' || item.target === 'term' ? Object.keys(item.edit.fields).map(aiReviewFieldLabel).join('、')
      : typeof field === 'string' ? field.slice(0, 32) : '';
    return [item.title, nativeOperationLabel(item.edit.action, !item.before), summary].filter(Boolean).join(' · ');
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
        <div className="mewiki-version-title"><h2>{targetTitle || selected.title}</h2><span data-status={status}>{statusLabel(status)}</span></div>
        {(blocked || error || compare && message || stale) && <p className="mewiki-version-problem" role="alert">
          {stale ? t('合并期间内容已变化，请取消后重新核对。') : localizeError(blocked || error || message)}
        </p>}
        <div className="mewiki-version-columns">
          <Fields state={snapshot} symbolName={symbolName} name={applied ? t('应用后') : t('提交时原文')} fields={base} />
          <Fields state={state} symbolName={symbolName} name={t('当前内容')} fields={current} />
          <Fields state={snapshot} symbolName={symbolName} name={applied ? t('应用前') : t('AI 建议')} fields={target} />
        </div>
        {compare && result && nativeFingerprint(result) !== nativeFingerprint(target) && nativeFingerprint(result) !== currentKey &&
          <Fields state={preview ?? state} symbolName={symbolName} name={applied ? t('撤回预览') : t('合并预览')} fields={result} />}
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
              {event.before && <Fields state={snapshot} symbolName={symbolName} name={t('操作前')} fields={event.before} />}
              {event.after && <Fields state={snapshot} symbolName={symbolName} name={t('操作后')} fields={event.after} />}
            </div>}
            {pending && !draft && !confirm && result && historical(event) &&
              <div className="mewiki-review-decisions"><button type="button" disabled={disabled}
                onClick={() => setDraft({ source: currentKey, value: historical(event)! })}><Pencil size={14} />{t('以此版本合并')}</button></div>}
            {event.baseRevision && <small>{t('资料库版本')} {event.baseRevision}</small>}
          </details>)}
          <details><summary><span>{t('提交建议')}</span><time dateTime={metadata.submittedAt}>{date(metadata.submittedAt)}</time></summary>
            <div className="mewiki-version-columns"><Fields state={snapshot} symbolName={symbolName} name={t('提交时原文')} fields={original} />
              <Fields state={snapshot} symbolName={symbolName} name={t('AI 建议')} fields={events.findLast(event => event.action === 'adjust')?.before ?? proposed} /></div>
            {metadata.baseRevision && <small>{t('资料库版本')} {metadata.baseRevision}</small>}
          </details>
        </div>
      </article>
    </div>
  </section>;
}
