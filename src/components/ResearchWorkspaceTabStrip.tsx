import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { ArrowLeft, ArrowLeftRight, ArrowRight, PanelLeft, PanelRight, Pin, PinOff, X } from 'lucide-react';
import { t } from '../i18n/locale.ts';
import { useLocale } from '../i18n/react.ts';
import { ResearchWorkspaceTabIcon, type ResearchWorkspaceTab } from './ResearchWorkspaceTabs.tsx';
import { useFormulaPopover } from './useFormulaPopover.ts';
import './ResearchNoteMoreMenu.css';
import './ResearchWorkspaceTabStrip.css';

type Tab = ResearchWorkspaceTab & { pinned: boolean };
type Side = 'left' | 'right';
type PaneDestination = { id: string; number: number };
interface StripProps {
  tabs: readonly Tab[];
  activeId?: string;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onPin: (id: string) => void;
  onMove: (id: string, targetId: string, after: boolean) => void;
  onTransfer: (id: string, paneId: string, insert?: { target: string; after: boolean }) => void;
  onSplit: (id: string, side: Side) => void;
  canSplit: (id: string) => boolean;
}

type Drop =
  | { target: string; after: boolean }
  | { paneId: string; label: string; left: number; top: number; width: number; height: number; target?: string; after?: boolean; marker?: { left: number; top: number; height: number } }
  | { side: Side; left: number; top: number; width: number; height: number };

function dropAt(strip: HTMLElement, tab: Tab, x: number, y: number, canSplit: boolean, moveTargets: readonly PaneDestination[]): Drop | null {
  const rail = strip.closest<HTMLElement>('.research-reading-rail');
  const bounds = rail?.getBoundingClientRect();
  const hit = document.elementFromPoint(x, y);
  const hoverStrip = hit?.closest<HTMLElement>('.research-workspace-tab-strip');
  const hoverHeader = hit?.closest<HTMLElement>('.research-workspace-tab-header');
  const pane = hoverHeader?.closest<HTMLElement>('[data-workspace-pane]');
  const paneId = pane?.dataset.workspacePane;
  const destination = moveTargets.find(target => target.id === paneId);
  if (hoverHeader && hoverHeader !== strip.closest('.research-workspace-tab-header') && destination && rail?.contains(hoverHeader) && bounds) {
    const targetStrip = hoverStrip ?? hoverHeader.querySelector<HTMLElement>('.research-workspace-tab-strip');
    const rect = targetStrip?.getBoundingClientRect() ?? hoverHeader.getBoundingClientRect();
    const left = Math.max(bounds.left, rect.left), right = Math.min(bounds.right, rect.right);
    const targetItems = [...hoverHeader.querySelectorAll<HTMLElement>('.research-strip-item')];
    const targetItem = targetItems.find(item => x < item.getBoundingClientRect().right + 1) ?? targetItems.at(-1);
    const itemRect = targetItem?.getBoundingClientRect();
    const after = !!(targetItem && itemRect && x > itemRect.left + itemRect.width / 2);
    const insert = targetItem && itemRect ? {
      target: targetItem.dataset.tabId!, after,
      marker: { left: after ? itemRect.right : itemRect.left, top: itemRect.top + 2, height: itemRect.height - 4 },
    } : undefined;
    return { paneId: destination.id, label: t`第 ${destination.number} 屏`, left, top: rect.top, width: right - left, height: rect.height, ...insert };
  }
  const bar = strip.getBoundingClientRect();
  if (hoverHeader?.contains(strip) && x >= bar.left && x <= bar.right) {
    const group = [...strip.querySelectorAll<HTMLElement>('.research-strip-item')]
      .filter(item => item.hasAttribute('data-pinned') === tab.pinned);
    const index = group.findIndex(item => x < item.getBoundingClientRect().right + 1);
    const target = group[index < 0 ? group.length - 1 : index];
    if (!target || target.dataset.tabId === tab.id) return null;
    const rect = target.getBoundingClientRect();
    const center = rect.left + rect.width / 2;
    return { target: target.dataset.tabId!, after: x > center };
  }
  if (!canSplit || !bounds || y < bar.bottom || y > bounds.bottom) return null;
  const { left, width, bottom } = bounds;
  const top = bar.bottom;
  const margin = Math.min(96, width / 4);
  const side = Math.abs(x - left) <= margin ? 'left'
    : Math.abs(x - bounds.right) <= margin ? 'right' : null;
  if (!side) return null;
  return { side, left: side === 'left' ? left : left + width / 2, top, width: width / 2, height: bottom - top };
}

function TabMenu({ trigger, tab, previous, next, onDismiss, onMove, onTransfer, onSplit, onPin, onClose, canSplit, moveTargets }: Omit<StripProps, 'tabs' | 'activeId' | 'onSelect'> & {
  trigger: HTMLButtonElement;
  tab: Tab;
  previous?: Tab;
  next?: Tab;
  onDismiss: () => void;
  moveTargets: readonly PaneDestination[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  const cancel = (restoreFocus?: boolean) => {
    onDismiss();
    if (restoreFocus) trigger.focus({ preventScroll: true });
  };
  useFormulaPopover({ ref, getAnchor: () => trigger.getBoundingClientRect(), onCancel: cancel });
  useLayoutEffect(() => { ref.current?.querySelector('button')?.focus({ preventScroll: true }); }, []);
  const actions = [
    { label: tab.pinned ? t('取消固定标签页') : t('固定标签页'), Icon: tab.pinned ? PinOff : Pin, run: () => onPin(tab.id) },
    { label: t('向左移动标签'), Icon: ArrowLeft, disabled: previous?.pinned !== tab.pinned, run: () => previous && onMove(tab.id, previous.id, false) },
    { label: t('向右移动标签'), Icon: ArrowRight, disabled: next?.pinned !== tab.pinned, run: () => next && onMove(tab.id, next.id, true) },
    { label: t('向左分屏'), Icon: PanelLeft, disabled: !canSplit(tab.id), run: () => onSplit(tab.id, 'left') },
    { label: t('向右分屏'), Icon: PanelRight, disabled: !canSplit(tab.id), run: () => onSplit(tab.id, 'right') },
    ...moveTargets.map(({ id, number }) => ({ label: t`移动到第 ${number} 屏`, Icon: ArrowLeftRight, run: () => onTransfer(tab.id, id) })),
    { label: t('关闭'), Icon: X, run: () => onClose(tab.id) },
  ];
  return <div ref={ref} popover="manual" className="research-note-more-menu" role="menu" aria-label={t('标签页操作')}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) onDismiss(); }}
    onKeyDown={event => {
      const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled')];
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
        : event.key === 'ArrowDown' ? (index + 1) % buttons.length
          : event.key === 'ArrowUp' ? (index + buttons.length - 1) % buttons.length : -1;
      if (next < 0) return;
      event.preventDefault();
      buttons[next]?.focus();
    }}>
    {actions.map(({ label, Icon, disabled, run }) =>
      <button key={label} type="button" role="menuitem" disabled={disabled} onClick={() => { cancel(true); run(); }}>
        <Icon size={15} aria-hidden="true" /><span>{label}</span>
      </button>)}
  </div>;
}

export default function ResearchWorkspaceTabStrip({ tabs, activeId, paneNumber, paneActive = true, moveTargets, onTransfer, onSelect, onClose, onPin, onMove, onSplit, canSplit }: StripProps & {
  paneNumber?: number;
  paneActive?: boolean;
  moveTargets: readonly PaneDestination[];
}) {
  useLocale();
  const paneLabel = paneNumber === undefined ? undefined : t`第 ${paneNumber} 屏`;
  const strip = useRef<HTMLDivElement>(null);
  const drag = useRef<{ button: HTMLButtonElement; pointerId: number; x: number; y: number } | null>(null);
  const panFrame = useRef(0);
  const dragged = useRef(false);
  const [drop, setDrop] = useState<Drop | null>(null);
  const [menu, setMenu] = useState<{ trigger: HTMLButtonElement; id: string } | null>(null);
  const menuIndex = tabs.findIndex(tab => tab.id === menu?.id);
  const activeIndex = tabs.findIndex(tab => tab.id === activeId);
  const cancelDrag = () => {
    const state = drag.current;
    if (!state) return;
    drag.current = null;
    cancelAnimationFrame(panFrame.current);
    panFrame.current = 0;
    if (state.button.hasPointerCapture(state.pointerId)) state.button.releasePointerCapture(state.pointerId);
    setDrop(null);
  };
  useLayoutEffect(() => {
    const list = strip.current!;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.shiftKey || event.deltaX || !event.deltaY || list.scrollWidth <= list.clientWidth) return;
      event.preventDefault();
      list.scrollLeft += event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1);
    };
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !drag.current) return;
      event.preventDefault();
      event.stopPropagation();
      dragged.current = true;
      cancelDrag();
    };
    list.addEventListener('wheel', wheel, { passive: false });
    window.addEventListener('keydown', cancel, true);
    window.addEventListener('blur', cancelDrag);
    return () => {
      cancelAnimationFrame(panFrame.current);
      list.removeEventListener('wheel', wheel);
      window.removeEventListener('keydown', cancel, true);
      window.removeEventListener('blur', cancelDrag);
    };
  }, []);
  useLayoutEffect(() => {
    const list = strip.current!;
    const reveal = () => {
      const selected = list.querySelector('[aria-selected=true]')?.parentElement;
      if (!selected) return;
      const viewport = list.getBoundingClientRect();
      const item = selected.getBoundingClientRect();
      if (item.left < viewport.left) list.scrollLeft += item.left - viewport.left;
      else if (item.right > viewport.right) list.scrollLeft += item.right - viewport.right;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    return () => observer.disconnect();
  }, [activeId, activeIndex, tabs.length]);
  const close = (id: string) => {
    const layout = strip.current?.closest('.research-notebook-layout');
    onClose(id);
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return;
      const selector = '[role=tab][tabindex="0"]';
      const next = strip.current?.querySelector<HTMLButtonElement>(selector)
        ?? layout?.querySelector<HTMLButtonElement>('.research-workspace-tab-header[data-active] ' + selector);
      next?.focus();
    });
  };
  const updateDrag = (event: PointerEvent, tab: Tab, end = false) => {
    const state = drag.current;
    if (state?.pointerId !== event.pointerId) return;
    const { clientX: x, clientY: y } = event;
    if (Math.hypot(x - state.x, y - state.y) >= 5) dragged.current = true;
    const list = strip.current!;
    const getTarget = () => dropAt(list, tab, x, y, canSplit(tab.id), moveTargets);
    if (end) {
      const target = dragged.current ? getTarget() : null;
      cancelDrag();
      if (target && 'side' in target) onSplit(tab.id, target.side);
      else if (target && 'paneId' in target) onTransfer(tab.id, target.paneId, target.target ? { target: target.target, after: target.after ?? true } : undefined);
      else if (target) onMove(tab.id, target.target, target.after);
      return;
    }
    if (!dragged.current) return;
    cancelAnimationFrame(panFrame.current);
    panFrame.current = 0;
    const bar = list.getBoundingClientRect();
    if (y >= bar.top && y <= bar.bottom) {
      if (x >= bar.left && x <= bar.left + 14) list.scrollLeft -= 14;
      else if (x <= bar.right && x >= bar.right - 14) list.scrollLeft += 14;
      const rail = moveTargets.length ? list.closest<HTMLElement>('.research-reading-rail') : null;
      const bounds = rail?.getBoundingClientRect();
      if (rail && bounds && x >= bounds.left && x <= bounds.right) {
        const speed = x <= bounds.left + 28 ? -10 : x >= bounds.right - 28 ? 10 : 0;
        const pan = () => {
          const previous = rail.scrollLeft;
          rail.scrollLeft += speed;
          setDrop(getTarget());
          if (rail.scrollLeft !== previous) panFrame.current = requestAnimationFrame(pan);
        };
        if (speed) panFrame.current = requestAnimationFrame(pan);
      }
    }
    setDrop(getTarget());
  };

  return <>
    <div className="research-workspace-tab-header" data-active={paneActive || undefined}>
      {paneLabel && <span className="research-workspace-tab-screen" aria-hidden="true">{paneLabel}</span>}
      <div ref={strip} className="research-workspace-tab-strip" role="tablist" aria-label={paneLabel ?? t('已打开的标签页')}>
      {tabs.map((tab, index) => {
        const selected = index === activeIndex;
        const tabIndex = index === Math.max(activeIndex, 0) ? 0 : -1;
        const pin = tab.pinned ? t`取消固定标签页 ${tab.title}` : t`固定标签页 ${tab.title}`;
        const closeLabel = t`关闭顶部标签页 ${tab.title}`;
        return <div key={tab.id} className="research-strip-item" role="presentation" data-tab-id={tab.id}
          data-selected={selected || undefined} data-pinned={tab.pinned || undefined}
          data-insert={drop && 'target' in drop && drop.target === tab.id ? drop.after ? 'after' : 'before' : undefined}
          onMouseDown={event => {
            if (event.button !== 1) return;
            event.preventDefault();
            event.currentTarget.querySelector<HTMLButtonElement>('[role=tab]')?.focus({ preventScroll: true });
          }}
          onAuxClick={event => { if (event.button === 1) { event.preventDefault(); close(tab.id); } }}
          onContextMenu={event => {
            event.preventDefault();
            setMenu({ trigger: event.currentTarget.querySelector<HTMLButtonElement>('[role=tab]')!, id: tab.id });
          }}>
          <button type="button" role="tab" aria-label={tab.title} title={tab.title} aria-selected={selected} tabIndex={tabIndex}
            aria-haspopup="menu" aria-expanded={tab.id === menu?.id}
            onKeyDown={event => {
              if (event.key === 'ArrowDown' || event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                event.preventDefault();
                setMenu({ trigger: event.currentTarget, id: tab.id });
                return;
              }
              if (event.key === 'Delete') { event.preventDefault(); close(tab.id); return; }
              const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
                : event.key === 'ArrowRight' ? (index + 1) % tabs.length
                  : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : -1;
              if (next < 0) return;
              event.preventDefault();
              const nextButton = strip.current?.querySelectorAll<HTMLButtonElement>('[role=tab]')[next];
              nextButton?.focus();
              nextButton?.click();
            }}
            onClick={event => { if (!event.detail || !dragged.current) onSelect(tab.id); }}
            onPointerDown={event => {
              if (event.button !== 0 || !event.isPrimary) return;
              dragged.current = false;
              drag.current = { button: event.currentTarget, pointerId: event.pointerId, x: event.clientX, y: event.clientY };
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={event => updateDrag(event, tab)}
            onPointerUp={event => updateDrag(event, tab, true)}
            onPointerCancel={cancelDrag} onLostPointerCapture={cancelDrag}>
            <ResearchWorkspaceTabIcon kind={tab.kind} /><span>{tab.title}</span>
          </button>
          <button type="button" data-ui="icon-action" data-tab-action="pin" tabIndex={tabIndex}
            title={pin} aria-label={pin} aria-pressed={tab.pinned} onClick={() => onPin(tab.id)}>
            <Pin aria-hidden="true" fill={tab.pinned ? 'currentColor' : 'none'} />
          </button>
          <button type="button" data-ui="icon-action" data-tab-action="close" tabIndex={tabIndex}
            title={closeLabel} aria-label={closeLabel} onClick={() => close(tab.id)}>
            <X aria-hidden="true" />
          </button>
        </div>;
      })}
      </div>
    </div>
    {menu && menuIndex >= 0 && <TabMenu key={menu.id} trigger={menu.trigger} tab={tabs[menuIndex]}
      previous={tabs[menuIndex - 1]} next={tabs[menuIndex + 1]} onDismiss={() => setMenu(null)}
      moveTargets={moveTargets} onTransfer={onTransfer}
      onMove={onMove} onPin={onPin} onClose={close} onSplit={onSplit} canSplit={canSplit} />}
    {drop && 'paneId' in drop && <div className="research-strip-split-preview research-strip-move-preview" aria-hidden="true"
      style={{ left: drop.left, top: drop.top, width: drop.width, height: drop.height }}>
      <span>{t`移动到${drop.label}`}</span>
    </div>}
    {drop && 'paneId' in drop && drop.marker && <div className="research-strip-transfer-marker" aria-hidden="true"
      style={{ left: drop.marker.left, top: drop.marker.top, height: drop.marker.height }} />}
    {drop && 'side' in drop && <div className="research-strip-split-preview" data-side={drop.side} aria-hidden="true"
      style={{ left: drop.left, top: drop.top, width: drop.width, height: drop.height }}>
      <span>{drop.side === 'left' ? t('向左分屏') : t('向右分屏')}</span>
    </div>}
  </>;
}
