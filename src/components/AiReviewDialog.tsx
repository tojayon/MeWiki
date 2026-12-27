import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { t } from '../i18n/locale.ts';
import './AiReviewDialog.css';

export default function AiReviewDialog({ title, name, onClose, children }: {
  title: string; name: 'dependencies' | 'reference'; onClose: () => void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const label = useId();
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return createPortal(<dialog ref={dialog} className="mewiki-review-dialog" data-testid={`mewiki-review-${name}`}
    aria-labelledby={label} onCancel={event => { event.preventDefault(); onClose(); }}
    onKeyDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
    <header>
      <h2 id={label}>{title}</h2>
      <button type="button" data-ui="icon-action" aria-label={t('关闭')} onClick={onClose}><X size={16} /></button>
    </header>
    {children}
  </dialog>, document.body);
}
