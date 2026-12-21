import { useLocale } from "../i18n/react.ts";
import { t } from "../i18n/locale.ts";
import { useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { Atom, CheckSquare2, ChevronRight, FileText, Square } from 'lucide-react';
import { resolveSymbolEntry } from '../domain/researchDictionary.ts';
import { getNoteReviewStatus, noteReviewStates } from '../domain/researchNoteOrganization.ts';
import { buildResearchTagTree, type ResearchTagBranch, type ResearchTaggedItem } from '../domain/researchTags.ts';
import { Formula } from './Formula.tsx';
import ResearchTagTree from './ResearchTagTree.tsx';
import './ResearchSelection.css';
import type { ResearchChoice } from './researchChoices.ts';
export function ResearchChoiceContent({ choice, multiple, checked, aliasesId }: { choice: ResearchChoice; multiple?: boolean; checked?: boolean; aliasesId?: string }) {
  useLocale();
  const entry = choice.symbol;
  const status = choice.note && getNoteReviewStatus(choice.note);
  return <>
    {multiple && <span className="research-choice-checkbox" aria-hidden="true">{checked ? <CheckSquare2 size={14} /> : <Square size={14} />}</span>}
    {entry ? <span className="research-symbol-entry-formula"><Formula tex={resolveSymbolEntry(entry, Object.fromEntries(entry.slots.map(slot => [slot.key, slot.defaultValue]))).tex} /></span> : choice.term ? <Atom size={15} aria-hidden="true" /> : <FileText size={14} aria-hidden="true" />}
    <span className={entry ? 'research-symbol-entry-copy' : choice.term ? 'research-term-item-copy' : 'research-note-item-copy'}>{entry || choice.term ? <strong>{choice.label}</strong> : <span>{choice.label}</span>}{choice.detail && <small>{choice.detail}</small>}</span>
    {choice.mentionAliases?.length ? <span className="research-term-mention-aliases" data-term-aliases="" id={aliasesId}>
      {choice.mentionAliases.map(alias => <span key={alias.id} data-term-alias={alias.name}>{alias.name}</span>)}
    </span> : null}
    {status && <span className="research-note-status-dot" data-status={status} role="img" aria-label={t(noteReviewStates.find(item => item.value === status)!.label)} title={t(noteReviewStates.find(item => item.value === status)!.label)} />}
  </>;
}

export interface ResearchChoiceListHandle {
  move: (key: string, focus?: boolean) => void;
  pick: () => void;
}
function ChoiceOption({ choice, selected, keyboardTarget, navigation, multiple, disabled, drillDown, onActive, onSelect }: {
  choice: ResearchChoice; selected: boolean; keyboardTarget: string; navigation: boolean; multiple: boolean; disabled: boolean; drillDown?: boolean;
  onActive: (id: string) => void; onSelect: (choice: ResearchChoice, aliasId?: string) => void;
}) {
  useLocale();
  const id = useId();
  return <button type="button" id={id} data-research-choice="" data-choice-id={choice.id} data-note-id={choice.note?.id} data-symbol-id={choice.symbol?.id}
    className={choice.symbol ? 'research-symbol-entry' : choice.term ? 'research-term-item' : 'research-note-item'}
    data-keyboard-target={keyboardTarget === id ? '' : undefined}
    role={navigation ? undefined : 'option'} aria-label={choice.disabled && choice.detail ? `${choice.label}，${choice.detail}` : choice.label} aria-describedby={choice.mentionAliases?.length ? `${id}-aliases` : undefined} title={[choice.label, choice.detail, choice.symbol?.meaning].filter(Boolean).join('\n')}
    aria-current={selected ? navigation && choice.note ? 'page' : 'true' : undefined}
    aria-selected={navigation ? undefined : selected} disabled={disabled}
    onFocus={() => onActive(id)} onClick={event => {
      const alias = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-term-alias]')?.dataset.termAlias : undefined;
      onSelect(choice, alias ? choice.mentionAliases?.find(item => item.name === alias)?.id : undefined);
    }}>
    <ResearchChoiceContent choice={choice} multiple={multiple} checked={selected} aliasesId={`${id}-aliases`} />
    {drillDown && <ChevronRight size={14} aria-hidden="true" />}
  </button>;
}

export default function ResearchClassifiedList({ choices, branches: suppliedBranches, foldingItems, selectedId, selectedIds, activeTags, query = '', filtering = !!query.trim(), filterKey = query, storageKey, label, treeLabel = label, navigation = false, listId, className = '', listRef, activeOptionId, onActiveChange, onSelect, onRenameTag, disabled, drillDown, empty = t('没有匹配的内容') }: {
  choices: ResearchChoice[]; branches?: ResearchTagBranch<ResearchChoice>[]; selectedId?: string; selectedIds?: readonly string[]; activeTags?: string[];
  foldingItems?: ResearchTaggedItem[];
  onRenameTag?: (path: string, trigger: HTMLButtonElement) => void;
  query?: string; filtering?: boolean; filterKey?: string; storageKey: string; label: string; treeLabel?: string;
  navigation?: boolean; listId?: string; className?: string; listRef?: Ref<ResearchChoiceListHandle>; drillDown?: boolean;
  activeOptionId?: string;
  onActiveChange?: (id: string) => void; onSelect: (choice: ResearchChoice, aliasId?: string) => void; disabled?: (choice: ResearchChoice) => boolean; empty?: ReactNode;
}) {
  useLocale();
  const root = useRef<HTMLDivElement>(null);
  const [activeChoice, setActiveChoice] = useState({ filterKey, id: '', virtualFocus: false });
  const activeId = activeChoice.filterKey === filterKey ? activeChoice.id : '';
  const branches = useMemo(() => suppliedBranches ?? buildResearchTagTree(choices), [suppliedBranches, choices]);
  const preferenceBranches = useMemo(() => foldingItems ? buildResearchTagTree(foldingItems) : branches, [foldingItems, branches]);
  const selected = selectedIds ?? (selectedId !== undefined ? [selectedId] : []);
  const exactQuery = query.trim().toLocaleLowerCase();
  const visible = () => [...(root.current?.querySelectorAll<HTMLButtonElement>('button[data-research-choice]:not(:disabled)') ?? [])].filter(button => button.getClientRects().length > 0);
  const activeOption = (options: HTMLButtonElement[]) => options.find(button => button.id === activeId)
    ?? options.find(button => exactQuery && button.getAttribute('aria-label')?.toLocaleLowerCase() === exactQuery)
    ?? options.find(button => selected.includes(button.dataset.choiceId!))
    ?? (!navigation ? options[0] : undefined);
  const move = (key: string, focus = false) => {
    const options = visible();
    if (!options.length) return;
    const index = options.indexOf(activeOption(options)!);
    const next = key === 'Home' ? 0 : key === 'End' ? options.length - 1 : key === 'ArrowUp' ? (index < 0 ? options.length - 1 : (index - 1 + options.length) % options.length) : (index + 1) % options.length;
    const button = options[next]; setActiveChoice({ filterKey, id: button.id, virtualFocus: !focus });
    if (focus) button.focus({ preventScroll: true });
    button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  useImperativeHandle(listRef, () => ({ move, pick: () => activeOption(visible())?.click() }));
  useLayoutEffect(() => {
    const options = visible();
    const active = activeOption(options);
    const next = active?.id ?? '';
    onActiveChange?.(next);
  });
  const renderChoice = (choice: ResearchChoice) => <ChoiceOption key={choice.id} choice={choice} selected={selected.includes(choice.id)} keyboardTarget={activeOptionId ?? (activeChoice.virtualFocus ? activeId : '')} navigation={navigation} multiple={!!selectedIds} disabled={disabled?.(choice) ?? false} drillDown={drillDown} onActive={id => setActiveChoice({ filterKey, id, virtualFocus: false })} onSelect={onSelect} />;
  return <div ref={root} id={listId} className={`research-classified-list ${className}`} role={navigation ? undefined : 'listbox'} aria-label={label} aria-multiselectable={selectedIds ? true : undefined}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.keyCode === 229 || !(event.target instanceof HTMLButtonElement)) return;
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) { event.preventDefault(); event.stopPropagation(); move(event.key, true); }
    }}>
    <ResearchTagTree branches={branches} preferenceBranches={preferenceBranches} activeId={selected.join('|')} activeTags={activeTags ?? choices.filter(choice => selected.includes(choice.id)).flatMap(choice => choice.tags ?? [])} revealActiveOnMount={!navigation && selected.length > 0}
      filtering={filtering} filterKey={filterKey} storageKey={storageKey} label={treeLabel} showBulkToggle={navigation} keepTagsVisible={navigation}
      renderItem={renderChoice} onRenameTag={onRenameTag}
      empty={<div className="research-note-no-results">{empty}</div>} />
  </div>;
}
