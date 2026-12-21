import { useLocale } from "../i18n/react.ts";
import { t } from "../i18n/locale.ts";
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import ResearchClassifiedList, { ResearchChoiceContent, type ResearchChoiceListHandle } from './ResearchClassifiedList.tsx';
import { filterResearchChoices, type ResearchChoice } from './researchChoices.ts';

export function ResearchSelectionPopup({ label, choices, selectedId, placeholder, searchLabel = t`搜索${label}`, onSelect, onClose, anchor, id, storageKey }: {
  label: string; choices: ResearchChoice[]; selectedId?: string; placeholder: string; searchLabel?: string; onSelect: (choice: ResearchChoice) => void; onClose: () => void; anchor: HTMLButtonElement; id: string; storageKey: string;
}) {
  useLocale();
  const popup = useRef<HTMLDivElement>(null), search = useRef<HTMLInputElement>(null), list = useRef<ResearchChoiceListHandle>(null);
  const [query, setQuery] = useState(''), [active, setActive] = useState('');
  const filtered = filterResearchChoices(choices, query);
  useLayoutEffect(() => {
    const element = popup.current!;
    const place = () => {
      const viewport = window.visualViewport, offsetLeft = viewport?.offsetLeft ?? 0, offsetTop = viewport?.offsetTop ?? 0;
      const width = viewport?.width ?? innerWidth, height = viewport?.height ?? innerHeight;
      element.style.maxHeight = `${Math.max(100, Math.min(420, height - 24))}px`;
      const from = anchor.getBoundingClientRect(), rect = element.getBoundingClientRect();
      element.style.left = `${Math.max(offsetLeft + 12, Math.min(from.left, offsetLeft + width - rect.width - 12))}px`;
      element.style.top = `${Math.max(offsetTop + 12, Math.min(from.bottom + 6, offsetTop + height - rect.height - 12))}px`;
    };
    element.showPopover(); place(); search.current?.focus({ preventScroll: true });
    const observer = new ResizeObserver(place); observer.observe(element);
    window.addEventListener('resize', place); window.addEventListener('scroll', place, true);
    window.visualViewport?.addEventListener('resize', place); window.visualViewport?.addEventListener('scroll', place);
    return () => { observer.disconnect(); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); window.visualViewport?.removeEventListener('resize', place); window.visualViewport?.removeEventListener('scroll', place); };
  }, [anchor]);
  return <div ref={popup} id={id} popover="auto" role="dialog" aria-label={label} className="research-selection-popup" data-popover-no-drag=""
    onToggle={event => { if (event.newState === 'closed') onClose(); }}
    onKeyDown={event => { event.stopPropagation(); if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); onClose(); anchor.focus({ preventScroll: true }); } }}>
    <header><strong>{label}</strong><button type="button" aria-label={t`关闭${label}`} title={t("关闭")} onClick={() => { onClose(); anchor.focus({ preventScroll: true }); }}><X size={14} /></button></header>
    <label className="research-choice-search"><Search size={14} aria-hidden="true" /><input ref={search} type="search" data-ui="search-input" aria-label={searchLabel} placeholder={placeholder} value={query}
      aria-controls={`${id}-list`} aria-activedescendant={active || undefined} onChange={event => setQuery(event.target.value)}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') { event.preventDefault(); list.current?.move(event.key); }
        if (event.key === 'Enter') { event.preventDefault(); list.current?.pick(); }
      }} /></label>
    <ResearchClassifiedList choices={filtered} selectedId={selectedId} activeTags={choices.find(choice => choice.id === selectedId)?.tags} query={query} label={label} storageKey={storageKey} listId={`${id}-list`} listRef={list} onActiveChange={setActive} disabled={choice => !!choice.disabled} onSelect={choice => { onSelect(choice); onClose(); anchor.focus({ preventScroll: true }); }} />
  </div>;
}

export default function ResearchSelectionField({ label, choices, value, onChange, placeholder = t('搜索名称或标签'), emptyLabel = t('请选择'), disabled = false, title, storageKey }: {
  label: string; choices: ResearchChoice[]; value: string; onChange: (id: string) => void; placeholder?: string; emptyLabel?: string; disabled?: boolean; title?: string; storageKey: string;
}) {
  useLocale();
  const id = useId();
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const choice = choices.find(item => item.id === value);
  return <span className="research-selection-field" data-popover-no-drag="">
    <button ref={setAnchor} type="button" className="research-selection-trigger" aria-label={label} aria-haspopup="dialog" aria-expanded={open && !disabled} aria-controls={open ? id : undefined} title={title ?? (choice ? [choice.label, choice.detail].filter(Boolean).join(' · ') : emptyLabel)} disabled={disabled} onClick={() => setOpen(previous => !previous)}>
      <span className="research-selection-current">{choice ? <ResearchChoiceContent choice={choice} /> : <span>{emptyLabel}</span>}</span><ChevronDown size={14} aria-hidden="true" />
    </button>
    {open && !disabled && anchor && <ResearchSelectionPopup storageKey={storageKey} id={id} label={label} choices={choices} selectedId={value} placeholder={placeholder} anchor={anchor} onSelect={choice => onChange(choice.id)} onClose={() => setOpen(false)} />}
  </span>;
}
