import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Check, History, GitBranch, MessageSquare, Plus } from 'lucide-react';
import { aiConversationTitle, type AiConversationSummary } from '../ai/conversations.ts';
import { localizeError, t } from '../i18n/locale.ts';
import { useLocale } from '../i18n/react.ts';
import { AiHistoryReviews, type HistoryReviewActions } from './AiHistoryReviews.tsx';
import './AiConversationPanel.css';

function ExternalHistory({ count, children }: { count: number; children: () => ReactNode }) {
  const [open, setOpen] = useState(false);
  return <li className="mewiki-history-archive">
    <details onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>{t`外部修改记录（${count}）`}</summary>
      {open && <ol className="mewiki-ai-conversation-list">{children()}</ol>}
    </details>
  </li>;
}

export default function AiConversationPanel({ sessions, currentId, open, unavailable, disabled, loading, error, reviews, onOpenChange, onSelect, onCreate }: {
  loading: boolean;
  reviews?: HistoryReviewActions;
  sessions: AiConversationSummary[]; currentId: string; open: boolean; unavailable: boolean; disabled: boolean; error: string;
  onOpenChange: (open: boolean) => void; onSelect: (session: AiConversationSummary) => void; onCreate: () => void;
}) {
  const locale = useLocale();
  const root = useRef<HTMLDivElement | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const id = useId();
  const archived = reviews ? sessions.filter(session => session.review) : [];
  const chats = reviews ? sessions.filter(session => !session.review) : sessions;
  const row = (session: AiConversationSummary) => {
    const title = aiConversationTitle(session) || t('新对话');
    return <li key={session.conversationId} className={session.review ? "mewiki-history-entry" : undefined}>
      <button type="button" aria-label={title} aria-current={session.conversationId === currentId ? 'true' : undefined} disabled={disabled} title={title} onClick={() => onSelect(session)}>
        <MessageSquare size={14} aria-hidden="true" /><span>{title}</span>
        {session.conversationId === currentId ? <Check size={14} aria-hidden="true" /> : session.updatedAt ? <time dateTime={session.updatedAt} title={new Date(session.updatedAt).toLocaleString(locale)}>{date.format(new Date(session.updatedAt))}</time> : null}
      </button>
      {reviews && session.review && <button type="button" data-ui="icon-action" title={t('版本记录')}
        aria-label={t`查看版本记录 · ${title}`} disabled={disabled} onClick={() => reviews.versions(session.conversationId!)}>
        <GitBranch size={14} aria-hidden="true" />
      </button>}
    </li>;
  };
  const date = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' });
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) onOpenChange(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open, onOpenChange]);

  return <div ref={root} className="mewiki-ai-conversation-control" onKeyDown={event => {
    if (event.key !== 'Escape' || !open) return;
    event.preventDefault(); event.stopPropagation(); onOpenChange(false); trigger.current?.focus({ preventScroll: true });
  }} onBlur={event => {
    if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) onOpenChange(false);
  }}>
    <button ref={trigger} type="button" data-ui="icon-action" aria-label={t('对话历史')} title={t('对话历史')} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined} disabled={unavailable} onClick={() => onOpenChange(!open)}><History size={14} aria-hidden="true" /></button>
    {open && <div id={id} role="dialog" aria-label={t('对话历史')} className="mewiki-ai-conversation-panel">
      <header><strong>{t('对话历史')}</strong><button type="button" disabled={disabled} onClick={onCreate}><Plus size={14} aria-hidden="true" /><span>{t('新建对话')}</span></button></header>
      {loading && <p className="mewiki-history-blocked" role="status">{t('正在读取 AI 对话…')}</p>}
      {error && <p className="mewiki-ai-error" role="alert">{localizeError(error)}</p>}
      <ol className="mewiki-ai-conversation-list" tabIndex={0} aria-label={t('对话历史')}>
        {reviews && <AiHistoryReviews sessions={archived} actions={reviews} disabled={disabled} />}
        {!!archived.length && <ExternalHistory count={archived.length}>{() => archived.map(row)}</ExternalHistory>}
        {chats.map(row)}
      </ol>
    </div>}
  </div>;
}
