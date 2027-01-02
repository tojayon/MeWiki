import { useState } from 'react';
import { Archive, BookOpen, CheckCheck, ChevronRight, FileText, Folder, LibraryBig, MessageSquare, Sigma } from 'lucide-react';
import type { ResearchNote } from '../domain/researchNotebook.ts';
import type { AiConversationSummary } from '../ai/conversations.ts';
import { groupReviewBatches, type ReviewBatch, type ReviewConflict, type ReviewDecision } from '../ai/externalReviewBatch.ts';
import { localizeError, t } from '../i18n/locale.ts';
import { useLocale } from '../i18n/react.ts';

export interface HistoryReviewActions {
  blocked: string;
  applying: boolean;
  approve: (batches: ReviewBatch[], decision?: ReviewDecision) => Promise<boolean>;
  conflict?: ReviewConflict;
  clearConflict: () => void;
  versions: (id: string, proposalId?: string) => void;
  notes: Map<string, ResearchNote>;
  open: (conversationId: string, proposalId?: string) => void;
}

const targetIcons = { note: FileText, folder: Folder, literature: LibraryBig, symbol: Sigma, term: BookOpen };

function key(batch: ReviewBatch) {
  return JSON.stringify([batch.conversationId, batch.targetType ?? 'note', batch.noteId, batch.ids]);
}

function Selection({ name, items, selected, disabled, onToggle }: {
  name: string; items: ReviewBatch[]; selected: Set<string>; disabled: boolean;
  onToggle: (items: ReviewBatch[], checked: boolean) => void;
}) {
  const count = items.filter(item => selected.has(key(item))).length;
  return <input type="checkbox" aria-label={name} checked={count === items.length}
    ref={input => { if (input) input.indeterminate = count > 0 && count < items.length; }}
    disabled={disabled} onChange={event => onToggle(items, event.currentTarget.checked)} />;
}

export function AiHistoryReviews({ sessions, actions, disabled }: {
  sessions: AiConversationSummary[]; actions: HistoryReviewActions; disabled: boolean;
}) {
  const locale = useLocale();
  const [selection, setSelection] = useState(new Set<string>());
  const [expanded, setExpanded] = useState(new Set<string>());
  const groups = groupReviewBatches(sessions);
  if (!groups.length) return null;
  const labels = groups.map(([first]) => {
    if (first.targetType === 'folder') return `${t('笔记目录')} · ${first.title || t('未命名')}`;
    if (first.targetType === 'literature') return `${t('文献')} · ${first.title || t('文献待填写')}`;
    if (first.targetType === 'symbol') return `${t('符号')} · ${first.title || t('未命名')}`;
    if (first.targetType === 'term') return `${t('术语')} · ${first.title || t('未命名')}`;
    return actions.notes.get(first.noteId)?.title || first.title || t('未命名笔记');
  });
  const counts = new Map<string, number>();
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  const all = groups.flat(), selected = all.filter(item => selection.has(key(item)));
  const count = selected.reduce((total, batch) => total + batch.ids.length, 0);
  const date = new Intl.DateTimeFormat(locale, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  const conflict = actions.conflict;
  const safe = conflict?.safe.flatMap(request => selected.filter(batch => batch.conversationId === request.conversationId)
    .map(batch => ({ ...batch, ids: batch.ids.filter(id => request.ids.includes(id)) })).filter(batch => batch.ids.length)) ?? [];
  const safeCount = safe.reduce((total, batch) => total + batch.ids.length, 0);
  const selectionProps = {
    disabled: disabled || actions.applying,
    selected: selection,
    onToggle: (items: ReviewBatch[], checked: boolean) => {
      actions.clearConflict();
      setSelection(previous => {
      const next = new Set(previous);
      for (const item of items) {
        if (checked) next.add(key(item));
        else next.delete(key(item));
      }
      return next;
      });
    },
  };
  return <li className="mewiki-history-reviews">
    <section aria-label={t('外部待审修改')}>
      <div className="mewiki-history-review-bar">
        <label><Selection {...selectionProps} name={t('全选待审修改')} items={all} />{t('外部待审修改')}</label>
        <div className="mewiki-history-decisions">
        {count > 0 && <button type="button" data-ui="icon-action" aria-label={t`移出待审 ${count} 项`} title={t('移出待审，可从版本记录恢复')}
          disabled={!!actions.blocked || selectionProps.disabled} onClick={async () => {
            if (await actions.approve(selected, { action: 'archive' })) setSelection(new Set());
          }}><Archive size={14} aria-hidden="true" /></button>}
        <button type="button" className="mewiki-history-approve" disabled={!count || !!actions.blocked || selectionProps.disabled}
          title={actions.blocked ? localizeError(actions.blocked) : t('同意所选修改并保存')}
          onClick={async () => { if (await actions.approve(selected)) setSelection(new Set()); }}>
          <CheckCheck size={14} aria-hidden="true" />{actions.applying ? t('正在保存') : count ? t`同意 ${count} 项` : t('批量同意')}
        </button>
        </div>
      </div>
      {conflict && <div className="mewiki-history-conflicts">
        <div role="alert">{t`${conflict.problems.length} 项需要核对，本次未应用任何修改。`}</div>
        <div className="mewiki-history-decisions">
          <button type="button" disabled={selectionProps.disabled} onClick={() => actions.versions(conflict.batch.conversationId, conflict.batch.proposalId)}>{t('处理冲突')}</button>
          {!!safeCount && <button type="button" className="mewiki-history-approve" disabled={!!actions.blocked || selectionProps.disabled}
            onClick={async () => { if (await actions.approve(safe)) setSelection(new Set()); }}>{t`先应用其余 ${safeCount} 项`}</button>}
        </div>
      </div>}
      {actions.blocked && !actions.applying && <p className="mewiki-history-blocked">{localizeError(actions.blocked)}</p>}
      {groups.map((batches, groupIndex) => {
        const first = batches[0], id = first.noteId;
        const name = labels[groupIndex];
        const kind = first.targetType ?? 'note', Icon = targetIcons[kind];
        const note = kind === 'note' ? actions.notes.get(id) : undefined;
        const hint = counts.get(name)! > 1 ? [note?.tags?.[0], id.slice(-6)].filter(Boolean).join(' · ') : '';
        const title = hint ? name + ' · ' + hint : name;
        const size = batches.reduce((sum, batch) => sum + batch.ids.length, 0);
        const targetKey = JSON.stringify([first.targetType ?? 'note', id]);
        const open = expanded.has(targetKey);
        const problems = conflict?.problems.filter(item => item.noteId === id && (item.targetType ?? 'note') === (first.targetType ?? 'note'));
        return <div key={targetKey} className="mewiki-history-note" data-conflict={!!problems?.length || undefined}>
          <div className="mewiki-history-target">
            <Selection {...selectionProps} name={t`选择《${title}》的待审修改`} items={batches} />
            <button type="button" disabled={disabled} title={title} aria-expanded={open} onClick={() => {
              const next = new Set(expanded);
              if (open) next.delete(targetKey); else next.add(targetKey);
              setExpanded(next);
            }}>
              <ChevronRight size={13} aria-hidden="true" /><Icon size={14} aria-hidden="true" />
              <span>{name}</span>{hint && <span className="mewiki-history-distinction">{hint}</span>}<small>{first.createIn
                ? <>{kind === 'folder' ? t('新建目录') : t('新建笔记')} · {first.createIn === 'foundation' ? t('基础理论') : t('研究记录')}</>
                : t`${batches.length} 批 · ${size} 项`}</small>
            </button>
            {!!problems?.length && <button type="button" className="mewiki-history-fix" disabled={disabled}
              aria-label={t`核对《${title}》的冲突`} onClick={() => actions.versions(problems[0].conversationId, problems[0].proposalId)}>{t`${problems.length} 项冲突`}</button>}
          </div>
          {open && batches.map((batch, index) => {
            const label = date.format(new Date(batch.submittedAt));
            const order = batches.length - index;
            return <div key={batch.conversationId} className="mewiki-history-batch"
              data-conflict={problems?.some(item => item.conversationId === batch.conversationId) || undefined}>
              <Selection {...selectionProps} name={t`选择《${title}》第 ${order} 批`} items={[batch]} />
              <button type="button" disabled={disabled} title={t('查看修改')} aria-label={t`查看《${title}》第 ${order} 批修改`}
                onClick={() => actions.open(batch.conversationId, batch.ids[0])}>
                <MessageSquare size={13} aria-hidden="true" /><span>{t`第 ${order} 批`}</span>
                <time dateTime={batch.submittedAt}>{label}</time><small>{t`${batch.ids.length} 项修改`}</small>
              </button>
            </div>;
          })}
        </div>;
      })}
    </section>
  </li>;
}
