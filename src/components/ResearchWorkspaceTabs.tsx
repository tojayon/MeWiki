import { useRef } from 'react';
import { Atom, BookOpen, FileText, Images, Network, Sigma, X } from 'lucide-react';
import { t } from '../i18n/locale.ts';
import type { ResearchWorkspacePage } from '../state/researchWorkspacePages.ts';
import './ResearchWorkspaceTabs.css';

export interface ResearchWorkspaceTab {
  id: string;
  title: string;
  kind: ResearchWorkspacePage['kind'];
}

const icons = { note: FileText, 'note-map': Network, formula: Sigma, symbol: Atom, term: BookOpen, map: Network, image: Images };

export function ResearchWorkspaceTabIcon({ kind }: Pick<ResearchWorkspaceTab, 'kind'>) {
  const Icon = icons[kind];
  return <Icon size={15} aria-hidden="true" />;
}

export default function ResearchWorkspaceTabs({ tabs, activeId, onSelect, onClose }: {
  tabs: readonly ResearchWorkspaceTab[];
  activeId?: string;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const closeTab = (id: string) => {
    onClose(id);
    requestAnimationFrame(() => {
      const current = panel.current;
      if (!current?.isConnected || !current.getClientRects().length || document.activeElement !== document.body) return;
      const next = current.querySelector<HTMLButtonElement>('[aria-current="page"]') ?? current.querySelector<HTMLButtonElement>('.research-workspace-tab');
      (next ?? current).focus();
    });
  };

  return <div ref={panel} id="research-workspace-tabs-panel" className="research-workspace-tabs" role="tabpanel" aria-labelledby="research-workspace-tabs-tab" tabIndex={-1}>
    {tabs.length ? <ul onKeyDown={event => {
      if (!(event.target instanceof HTMLButtonElement) || !event.target.classList.contains('research-workspace-tab')) return;
      const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('.research-workspace-tab')];
      const index = buttons.indexOf(event.target);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
        : event.key === 'ArrowUp' ? (index + buttons.length - 1) % buttons.length
          : event.key === 'ArrowDown' ? (index + 1) % buttons.length : -1;
      if (next < 0) return;
      event.preventDefault();
      buttons[next]?.focus();
    }}>
      {tabs.map(tab => {
        return <li key={tab.id}>
          <button type="button" className="research-workspace-tab" title={tab.title}
            aria-current={tab.id === activeId ? 'page' : undefined} onClick={() => onSelect(tab.id)}>
            <ResearchWorkspaceTabIcon kind={tab.kind} /><span>{tab.title}</span>
          </button>
          <button type="button" data-ui="icon-action" className="research-workspace-close-tab"
            aria-label={t`关闭标签页 ${tab.title}`} title={t`关闭标签页 ${tab.title}`} onClick={() => closeTab(tab.id)}>
            <X size={14} aria-hidden="true" />
          </button>
        </li>;
      })}
    </ul> : <p className="research-outline-empty">{t('暂无打开的标签页。')}</p>}
  </div>;
}
