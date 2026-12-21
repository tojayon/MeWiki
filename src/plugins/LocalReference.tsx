import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Expand, RefreshCw, ScanSearch, Settings2 } from 'lucide-react';
import DeviceInspectorModal from '../components/DeviceInspectorModal.tsx';
import { t } from '../i18n/locale.ts';
import type { ExternalContent } from '../integrations/externalContent.ts';
import { loadHostSdk, type MessagePeer } from '../integrations/sdk.ts';
import { compareLocalRows, localData, type ComparedRow, type LocalPreview } from './sdk/localReference.ts';
import { validatePluginOrigin } from './sdk/manifest.ts';
import { parsePluginContent } from './sdk/runtime.ts';
import { inlineLocation, type InlineLocation } from './sdk/inlineLocation.ts';
import { loadPluginState } from './registry.ts';
import type { PluginContentType, PluginManifest } from './sdk/types.ts';
import './LocalReference.css';

type Props = {
  plugin: PluginManifest;
  type: PluginContentType;
  previous?: ExternalContent;
  onSelect?: (content: ExternalContent) => void;
  inline?: {
    display: string;
    setDisplay: (value: string) => void;
    onInsert: (value: InlineLocation) => void;
    select: ReactNode;
  };
  onClose: () => void;
};

const keyFor = (id: string) => "mewiki:plugins:" + id + ":local-origin:v1";
function Comparison({ rows }: {rows: ComparedRow[]}) {
  return <section className="mw-local-comparison">
    {rows.length === 0 ? <p role="status">{t('所引用的参数值和来源没有变化。')}</p> :
      <div className="mw-local-grid" tabIndex={0}>
        <table aria-label={t('参数变更对照')}>
          <thead><tr><th scope="col">{t('发生变化的参数')}</th><th scope="col">{t('选取时')}</th><th scope="col">{t('当前设计')}</th></tr></thead>
          <tbody>{rows.map(row=><tr key={row.path}>
            <td>{row.label}<code>{row.path}</code></td>
            <td>{row.previous ?? <em>{t('原先没有')}</em>}{row.beforeDetails && <small>{row.beforeDetails}</small>}</td>
            <td>{row.current ?? <em>{t('已缺失')}</em>}{row.afterDetails && <small>{row.afterDetails}</small>}</td>
          </tr>)}</tbody>
        </table>
      </div>}
  </section>;
}
function firstOrigin({ plugin, type, previous }: Props) {
  if (previous) return localData(previous).origin;
  try {
    const saved = localStorage.getItem(keyFor(plugin.id));
    if (saved) return validatePluginOrigin(saved, true);
  } catch { /* Use the manifest's default for an invalid preference. */ }
  return type.localReference!.origin;
}

// Unmounting this control on disable also ends the user's check. Re-enabling
// the plugin must never reconnect to a local application until the next click.
export function LocalReferenceCheck(props: Pick<Props, 'plugin' | 'type'> & { previous: ExternalContent }) {
  const [checking, check] = useState(false);
  return <>
    <button type="button" onClick={() => check(true)}><ScanSearch size={14}/>{t('核对来源')}</button>
    {checking && <LocalReferenceDialog {...props} onClose={() => check(false)} />}
  </>;
}

export function LocalReferenceDialog(props: Props) {
  const { plugin, type, previous, onSelect, onClose, inline } = props;
  const locationOnly = !!inline;
  const picking = !!onSelect || locationOnly;
  const [{ origin, attempt }, connect] = useState(() => ({ origin: firstOrigin(props), attempt: 0 }));
  const [input, setInput] = useState(origin);
  const [settings, showSettings] = useState(false);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [enabled, enable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [comparison, compare] = useState<ComparedRow[] | null>(null);
  const peer = useRef<MessagePeer | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const locator = previous ? localData(previous).locator : undefined;
  const priorTable = previous && localData(previous).preview.table;
  const title = locationOnly ? t('插入实验链接') : picking ? t(type.insertionLabel) : t('核对引用来源');
  useEffect(() => {
    const node = frame.current!;
    let closed = false;
    let channel: MessagePeer | undefined;
    const timer = window.setTimeout(() => {
      if (!closed) {
        setError(t('未连接到本机程序，请启动应用或检查连接地址。'));
        showSettings(true);
      }
    }, 8500);
    void loadHostSdk().then(sdk => {
      if (closed) return;
      const hostOrigin = validatePluginOrigin(location.origin, true);
      if (origin === hostOrigin) throw Error(t('请使用另一个本机应用的地址。'));
      const session = crypto.randomUUID();
      channel = sdk.createMessagePeer({ target: node.contentWindow!, origin, session, timeout: 30000 });
      peer.current = channel;
      channel.handle('selection.ready', () => {
        window.clearTimeout(timer);
        if (!closed) { setReady(true); setError(''); showSettings(false); }
        return { mode: picking ? 'pick' : 'read', provider: plugin.id, contentType: type.id, locator,
          ...(locationOnly ? { inline: true } : {}) };
      });
      channel.handle('selection.available', value => {
        if (!closed && picking) enable(value === true);
      });
      if (priorTable) channel.handle('selection.comparison', value => {
        if (closed) return;
        try { compare(value === null ? null : compareLocalRows(priorTable, value)); }
        catch { compare(null); setError(t('无法按原参数路径对照，请核对来源。')); }
      });
      node.src = sdk.integrationUrl(origin + '/?page=reference', { hostOrigin, session });
    }).catch(() => {
      if (!closed) {
        window.clearTimeout(timer);
        setError(t('未连接到本机程序，请启动应用或检查连接地址。'));
        showSettings(true);
      }
    });
    return () => {
      closed = true;
      window.clearTimeout(timer);
      channel?.dispose();
      if (peer.current === channel) peer.current = null;
    };
  }, [plugin.id, type.id, locator, picking, locationOnly, origin, attempt, priorTable]);
  function reconnect() {
    try {
      const next = validatePluginOrigin(input.trim(), true);
      if (next === location.origin) throw Error();
      setError(''); setReady(false); enable(false); showSettings(false); compare(null);
      connect({origin: next, attempt: attempt + 1});
    } catch { setError(t('请输入本机 HTTP 或 HTTPS 服务地址。')); }
  }
  async function accept() {
    const channel = peer.current;
    if (!channel || busy || !enabled || !ready || settings || !picking) return;
    setBusy(true); setError('');
    try {
      const selected = await channel.request('selection.capture');
      if (channel !== peer.current) return;
      if (inline) {
        if (!type.localReference?.inline || loadPluginState(window.localStorage)[plugin.id] !== 'enabled')
          throw Error(t('请先安装并启用此内容的插件。'));
        const location = inlineLocation(origin, selected, inline.display);
        if (!location) throw Error(t('未收到有效的实验位置，请更新本机程序后重新选取。'));
        inline.onInsert(location);
      } else {
        const content = parsePluginContent(plugin, selected);
        if (content.contentType !== type.id || localData(content).origin !== origin) throw Error(t('选区与请求的来源或类型不一致。'));
        onSelect?.(content);
      }
      try { localStorage.setItem(keyFor(plugin.id), origin); } catch { /* optional */ }
    } catch (e) {
      if (channel === peer.current) setError(e instanceof Error ? e.message : t('选取失败，请重试。'));
    } finally { if (channel === peer.current) setBusy(false); }
  }
  return <DeviceInspectorModal open title={title} onClose={onClose} testId="local-reference"
    className={inline ? 'mw-local-modal mw-local-inline' : 'mw-local-modal'}>
    {inline?.select}
    {settings && <form className="mw-local-settings" onSubmit={event => { event.preventDefault(); reconnect(); }}>
      <label>{t('本机程序地址')}<input type="url" required value={input} onChange={e=>setInput(e.target.value)} /></label>
      <button type="submit" disabled={busy}><RefreshCw size={14}/>{t('连接并刷新')}</button>
    </form>}
    {comparison && <Comparison rows={comparison} />}
    <div className="mw-local-stage" aria-busy={!ready && !error}>
      <iframe key={attempt} title={plugin.name + ' · ' + title} ref={frame} hidden={!ready}
        sandbox="allow-scripts allow-same-origin" referrerPolicy="no-referrer" />
      {!ready && !error && <p role="status">{t('正在连接本机程序…')}</p>}
    </div>
    {inline && <label className="mw-local-display">{t('显示文字')}
      <input type="text" aria-label={t('显示文字')} value={inline.display} disabled={busy}
        placeholder={t('留空显示完整路径')} onChange={event => inline.setDisplay(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) {
            event.preventDefault();
            void accept();
          }
        }} />
    </label>}
    {error && <p role="alert">{error}</p>}
    <footer>
      <button type="button" aria-expanded={settings} onClick={()=> showSettings(!settings)} disabled={busy}>
        <Settings2 size={15}/>{t('连接设置')}
      </button>
      <button type="button" onClick={onClose}>{picking ? t('取消') : t('关闭')}</button>
      {picking && <button type="button" className="mw-local-accept" disabled={!ready || !enabled || busy || settings} onClick={() => void accept()}>
        <Check size={15}/>{busy ? t('正在核对…') : inline ? t('插入链接') : previous ? t('替换引用') : t('插入引用')}
      </button>}
    </footer>
  </DeviceInspectorModal>;
}

export function LocalPreviewView({ preview, title }: { preview: LocalPreview; title: string }) {
  const [large, enlarge] = useState(false);
  const [failed, fail] = useState(false);
  const [search, query] = useState('');
  const { image, table, caption, legend } = preview;
  const text = search.trim().toLowerCase();
  return <div className="mw-local-preview">
    {!!legend?.length && <div className="mw-local-legend">{legend.map((label, index) => <span key={index}>{label}</span>)}</div>}
    {image && !failed && <button type="button" className="mw-local-figure" title={t('放大查看')} onClick={() => enlarge(true)}>
      <img loading="lazy" src={image} alt={title} onError={()=>fail(true)} /><Expand size={16}/>
    </button>}
    {failed && <p role="alert">{t('图片未能显示，请打开来源核对。')}</p>}
    {image && large && <DeviceInspectorModal open title={title} testId="local-image" className="mw-local-image" onClose={() => enlarge(false)}>
      <img src={image} alt={title} />
    </DeviceInspectorModal>}
    {table && <>
      {(table.rows.length > 12 || table.total !== table.rows.length) && <div className="mw-local-range">
        <span>{t`第 ${table.offset + 1}–${table.offset + table.rows.length} 行，共 ${table.total} 行`}</span>
        {table.rows.length > 12 && <input type="search" placeholder={t('查找已引用的行')} aria-label={t('查找已引用的行')} value={search} onChange={e=>query(e.target.value)}/>}
      </div>}
      <div className="mw-local-grid" tabIndex={0}>
        <table aria-label={title}><thead><tr>{table.columns.map((c,i)=><th scope="col" key={i}>{c}</th>)}</tr></thead>
          <tbody>{table.rows.map((r,i)=>text && !r.some(cell=>cell.toLowerCase().includes(text)) ? null : <tr key={i}>{r.map((v,j)=>{
            const weight = table.heat?.[i]?.[j];
            return <td key={j} style={weight == null ? undefined : {
              background: 'color-mix(in srgb, var(--mewiki-ui-accent) ' + (weight * 100) + '%, var(--mewiki-ui-surface))',
              color: weight > 0.52 ? 'var(--mewiki-ui-on-accent)' : 'var(--mewiki-ui-ink)'
            }}>{v}</td>;
          })}</tr>)}</tbody></table>
        <p>{t('没有匹配的行')}</p>
      </div>
    </>}
    {caption && <p className="mw-local-caption">{caption}</p>}
  </div>;
}
