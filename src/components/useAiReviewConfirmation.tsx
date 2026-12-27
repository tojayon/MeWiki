import { useEffect, useRef, useState } from 'react';
import type { AiProposal } from '../ai/proposals.ts';
import type { ResearchNote } from '../domain/researchNotebook.ts';
import { t } from '../i18n/locale.ts';
import AiReviewDialog from './AiReviewDialog.tsx';

type Decision = 'apply' | 'reject' | 'archive' | 'restore';
type Request = { decision: Decision; additional: AiProposal[]; total: number };

function detail(item: AiProposal) {
  if (item.kind !== 'native') return '';
  const block = item.edit.block;
  const text = block?.type === 'callout' ? block.title || block.text
    : block?.type === 'formula' ? block.caption || block.tex
    : block && 'text' in block ? block.text : undefined;
  return typeof text === 'string' ? text.slice(0, 120) : '';
}

/** Expansion is explicit and cancellable even when initiated from the history list. */
export function useAiReviewConfirmation(notes: readonly ResearchNote[]) {
  const [request, setRequest] = useState<Request | null>(null);
  const pending = useRef<((value: boolean) => void) | null>(null);
  useEffect(() => () => { pending.current?.(false); pending.current = null; }, []);
  const confirmRelated = (decision: Decision, additional: AiProposal[], total: number) => new Promise<boolean>(resolve => {
    if (pending.current) return resolve(false);
    pending.current = resolve;
    setRequest({ decision, additional, total });
  });
  function finish(confirmed: boolean) {
    pending.current?.(confirmed);
    pending.current = null;
    setRequest(null);
  }
  const action = request?.decision;
  const total = request?.total ?? 0;
  const remove = action === 'reject' || action === 'archive';
  const confirmation = request && <AiReviewDialog name="dependencies" onClose={() => finish(false)}
    title={remove ? t('其他修改引用了所选内容') : t('所选修改引用了其他草稿')}>
    <p>{remove ? t('以下修改会失去引用来源，是否一起移出待审？')
      : action === 'restore' ? t('是否同时恢复以下引用来源？') : t('是否同时应用以下引用来源？')}</p>
    <ul>{request.additional.map((item, index) => {
      const excerpt = detail(item);
      const title = notes.find(note => note.id === item.targetId)?.title || item.title;
      return <li key={index}><strong>{title}</strong>{excerpt && <span>{excerpt}</span>}</li>;
    })}</ul>
    <footer>
      <button type="button" onClick={() => finish(false)}>{t('取消')}</button>
      <button type="button" className="is-primary" onClick={() => finish(true)}>{action === 'restore'
        ? t`一起恢复 ${total} 项` : action === 'reject' ? t`一起拒绝 ${total} 项`
        : action === 'archive' ? t`一起移出待审 ${total} 项` : t`一起应用 ${total} 项`}</button>
    </footer>
  </AiReviewDialog>;
  return { confirmRelated, confirmation };
}
