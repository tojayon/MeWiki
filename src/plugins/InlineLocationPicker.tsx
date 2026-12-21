import { useState } from 'react';
import { createPortal } from 'react-dom';
import DeviceInspectorModal from '../components/DeviceInspectorModal.tsx';
import { t } from '../i18n/locale.ts';
import { useIntegration } from '../integrations/IntegrationContext.ts';
import { LocalReferenceDialog } from './LocalReference.tsx';
import { availablePlugins, pluginStatus } from './registry.ts';
import type { InlineLocation } from './sdk/inlineLocation.ts';

interface Props {
  initialText: string;
  onClose: () => void;
  onInsert: (value: InlineLocation) => void;
}

export function InlineLocationPicker({ initialText, onClose, onInsert }: Props) {
  const { catalog, plugins, setPlugin, error } = useIntegration();
  const [chosen, choose] = useState<string>();
  const [display, setDisplay] = useState(initialText);
  const sources = catalog.flatMap(plugin => plugin.contentTypes
    .filter(type => type.localReference?.inline)
    .map(type => ({ plugin, type, key: plugin.id + '#' + type.id })));
  const source = chosen ? sources.find(item => item.key === chosen)
    : sources.find(item => plugins[item.plugin.id] === 'enabled') ?? sources[0];
  const status = source && pluginStatus(plugins, source.plugin.id);
  const select = sources.length > 1 && <label className="mw-local-sources">{t('来源')}
    <select value={source?.key ?? ''} onChange={event => choose(event.target.value)}>
      {sources.map(({ key, plugin, type }) => <option key={key} value={key}>{t(plugin.name)} · {t(type.insertionLabel)}</option>)}
    </select>
  </label>;
  return createPortal(<div data-inline-location-picker="" onKeyDown={event => event.stopPropagation()}
    onMouseDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
    {source && status === 'enabled' ?
      <LocalReferenceDialog key={source.key + ':' + source.plugin.version} plugin={source.plugin}
        type={source.type} onClose={onClose} inline={{ display, setDisplay, onInsert, select }} /> :
      <DeviceInspectorModal open title={t('插入实验链接')} onClose={onClose} testId="inline-location"
        className="mw-local-modal mw-local-enable">
        {select}
        {source ? <div className="mw-local-permission">
          <strong>{t(source.plugin.name)}</strong>
          <p>{t('启用后可从本机程序选取位置并打开来源。')}</p>
          <code>{source.type.localReference!.origin}</code>
        </div> : <p role="status">{t('没有可用的行内链接插件。请检查插件设置。')}</p>}
        {error && <p role="alert">{t(error)}</p>}
        <footer>
          <button type="button" onClick={onClose}>{t('取消')}</button>
          {source && <button type="button" className="mw-local-accept" onClick={() => {
            choose(source.key);
            setPlugin(source.plugin.id, 'enabled');
          }}>{status === 'available' && availablePlugins.some(item => item.id === source.plugin.id) ? t('安装并启用') : t('启用')}</button>}
        </footer>
      </DeviceInspectorModal>}
  </div>, document.body);
}
