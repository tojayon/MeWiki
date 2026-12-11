import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpRight, CircleAlert, Cloud, Link2, RefreshCw } from 'lucide-react';
import { localizeError, t } from '../i18n/locale.ts';
import { cloudSyncEvent, requestCloudSync, type CloudSyncStatus } from '../state/researchCloudSync.ts';
import type { LibrarySession } from '../state/researchLibrarySession.ts';

export default function ResearchCloudSyncSettings({ id, directory, session }: { id: string; directory: string | null; session: LibrarySession }) {
  const [status, setStatus] = useState<CloudSyncStatus>({ phase: 'off' });
  const [choiceState, setChoiceState] = useState<{ revision?: string; values: Record<string, 'local' | 'remote'> }>({ values: {} });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const choices = choiceState.revision === status.revision ? choiceState.values : {};
  useEffect(() => {
    let active = true;
    const refresh = (event: Event) => {
      if (event instanceof CustomEvent) {
        if (event.detail.id !== id) return;
        if (event.detail.error) setError(event.detail.error);
        if (event.detail.status) {
          setError('');
          setStatus(previous => previous.authorizationUrl || (previous.revision && previous.revision === event.detail.status.revision) ? previous : event.detail.status);
        }
        return;
      }
      void requestCloudSync(id, 'status').then(value => { if (active) setStatus(value); }).catch(() => {});
    };
    refresh(new Event('load'));
    window.addEventListener(cloudSyncEvent, refresh);
    return () => { active = false; window.removeEventListener(cloudSyncEvent, refresh); };
  }, [id, directory]);

  async function run(action: string, confirm = false) {
    setBusy(true);
    setError('');
    try {
      if (action === 'sync' || action === 'preview') await session.controller.flush();
      const next = await requestCloudSync(id, action, confirm ? { revision: status.revision, choices } : {});
      setStatus(next);
      if (next.changed) await session.controller.synchronize();
      return next;
    } catch (cause) {
      setError(localizeError(cause instanceof Error ? cause.message : t('云端同步请求失败。')));
    } finally { setBusy(false); }
  }

  const conflicts = status.conflicts ?? [];
  const bound = status.phase === 'bound';
  const review = status.revision !== undefined;
  const authorizing = status.phase === 'authorizing' || status.canFinish || Boolean(status.authorizationUrl);
  const phaseLabel = authorizing ? t('等待授权') : {
    off: t('未绑定云端库'),
    authorizing: t('等待授权'),
    preview: t('待确认首次同步'),
    bound: t('已绑定云端库'),
    moved: t('本地目录已变更'),
  }[status.phase];
  return <section className="research-cloud-sync" id="setting-cloud-sync" tabIndex={-1} aria-labelledby="cloud-sync-heading" data-phase={status.phase}>
    <header className="research-cloud-sync-header">
      <h3 id="cloud-sync-heading"><Cloud aria-hidden="true" size={19} />{t('云端双向同步')}</h3>
      <span className="research-cloud-sync-status" role="status">{busy ? t('正在处理云端同步…') : phaseLabel}</span>
    </header>
    <div className="mewiki-settings-group-body research-cloud-sync-controls">
      {status.target && <div className="research-cloud-sync-target">
        <strong>{status.target}</strong>
        {status.lastSync && <small>{t`最近同步 ${new Date(status.lastSync).toLocaleString()}`}</small>}
      </div>}
      {!directory && <p>{t('请先连接有效的本地资料库。')}</p>}
      <div className="research-cloud-sync-actions">
        {directory && status.phase !== 'moved' && !status.authorizationUrl &&
          <button className={status.phase === 'off' ? 'is-primary' : undefined} type="button" disabled={busy} onClick={() => void run('authorize')}><Link2 aria-hidden="true" size={15} />{status.target || authorizing ? t('重新授权') : t('连接官方云端库')}</button>}
        {status.authorizationUrl && <a className="is-primary" href={status.authorizationUrl} target="_blank" rel="noopener noreferrer">{t('在浏览器授权同步')}<ArrowUpRight aria-hidden="true" size={15} /></a>}
        {authorizing && <button type="button" disabled={busy} onClick={() => void run('exchange')}>{t('完成授权')}</button>}
        {!authorizing && !review && (status.phase === 'preview' || bound) &&
          <button className="is-primary" type="button" disabled={busy} onClick={() => void run(bound ? 'sync' : 'preview')}><RefreshCw aria-hidden="true" size={15} />{bound ? t('立即同步') : t('预览首次同步')}</button>}
      </div>
      {review && <div className="research-cloud-sync-review">
        <div className="research-cloud-sync-counts" aria-label={t`待上传 ${status.push ?? 0} 项，待下载 ${status.pull ?? 0} 项`}>
          <span><ArrowUp aria-hidden="true" size={15} />{t`待上传 ${status.push ?? 0} 项`}</span>
          <span><ArrowDown aria-hidden="true" size={15} />{t`待下载 ${status.pull ?? 0} 项`}</span>
        </div>
        {conflicts.map(item => <fieldset key={item.key} className="research-cloud-sync-conflict">
          <legend>{String(item.local?.title ?? item.remote?.title ?? item.local?.name ?? item.remote?.name ?? item.id)}</legend>
          <details><summary>{t('查看本地版本')}</summary><pre>{item.local ? JSON.stringify(item.local, null, 2) : t('已删除')}</pre></details>
          <details><summary>{t('查看云端版本')}</summary><pre>{item.remote ? JSON.stringify(item.remote, null, 2) : t('已删除')}</pre></details>
          <select aria-label={t('保留版本')} value={choices[item.key] ?? ''} onChange={event => {
            const value = event.target.value as 'local' | 'remote';
            setChoiceState({ revision: status.revision, values: { ...choices, [item.key]: value } });
          }}>
            <option value="">{t('选择要保留的版本')}</option>
            <option value="local">{t('保留本地版本')}</option>
            <option value="remote">{t('保留云端版本')}</option>
          </select>
        </fieldset>)}
        <div className="research-cloud-sync-actions">
          <button className="is-primary" type="button" disabled={busy || conflicts.some(item => !choices[item.key])} onClick={() => void run('sync', true)}>{t('确认同步')}</button>
        </div>
      </div>}
      {error && <p role="alert" className="research-storage-error research-cloud-sync-error"><CircleAlert aria-hidden="true" size={15} />{error}</p>}
      {status.phase !== 'off' && <footer className="research-cloud-sync-footer"><button type="button" disabled={busy} onClick={() => void run('disconnect')}>{t('解除同步绑定')}</button></footer>}
    </div>
  </section>;
}
