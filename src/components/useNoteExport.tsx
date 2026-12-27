import { useEffect, useState } from 'react';
import { Check, Download, X, CircleAlert } from 'lucide-react';
import { localizeError, t } from '../i18n/locale.ts';
import type { ResearchNote } from '../domain/researchNotebook.ts';
import type { ResearchLibraryController } from '../state/researchLibraryController.ts';
import { exportResearchNote } from '../state/exportResearchNote.ts';

type Notice = { controller: ResearchLibraryController; state: 'working' | 'done' | 'error'; message: string };

export function useNoteExport(controller: ResearchLibraryController, note: ResearchNote) {
  const [notice, setNotice] = useState<Notice>();
  const active = notice?.controller === controller ? notice : undefined;
  const busy = active?.state === 'working';
  useEffect(() => {
    if (active?.state !== 'done') return;
    const timeout = window.setTimeout(() => setNotice(undefined), 4500);
    return () => window.clearTimeout(timeout);
  }, [active]);

  const run = async (format: 'md' | 'zip') => {
    if (busy) return;
    setNotice({ controller, state: 'working', message: format === 'md' ? t('正在导出 Markdown…') : t('正在导出 Markdown 与附件…') });
    try {
      const message = await exportResearchNote(controller, note, format);
      setNotice({ controller, state: 'done', message });
    } catch (cause) {
      const reason = cause instanceof DOMException ? t('请检查保存位置和写入权限后重试。')
        : cause instanceof Error ? localizeError(cause.message) : t('请重试。');
      setNotice({ controller, state: 'error', message: t`导出失败，${reason}` });
    }
  };
  const error = active?.state === 'error';
  const Icon = error ? CircleAlert : busy ? Download : Check;
  return { busy, run, feedback: active && (
    <div className="research-note-export-feedback" role={error ? 'alert' : 'status'}>
      <Icon size={15} aria-hidden="true" />
      <span>{active.message}</span>
      {!busy && <button type="button" data-ui="icon-action" aria-label={t('关闭')} onClick={() => setNotice(undefined)}><X size={14} /></button>}
    </div>
  ) };
}
