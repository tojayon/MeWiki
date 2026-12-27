import { memo, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ListChecks, Search } from 'lucide-react';
import { t } from '../i18n/locale.ts';
import type { useNoteLinkBlocks } from './useNoteLinkBlocks.ts';
import { findResearchBlock } from '../domain/researchBlockTree.ts';
import { NOTE_EMBED_MAX_SELECTION, noteEmbedBlockLabel } from '../domain/researchNoteEmbed.ts';
import { researchNoteCitationNumbers, type ResearchNote, type ResearchNotebookBlock } from '../domain/researchNotebook.ts';
import { buildResearchOutline, groupResearchHeadings } from '../domain/researchOutline.ts';
import { ResearchNoteLinkContext } from './ResearchNoteLinkContext.ts';
import ResearchReadOnlyContent, { type ReadOnlyContentProps } from './ResearchReadOnlyContent.tsx';
import './ResearchReferenceActions.css';
import './ResearchNoteBlockOptions.css';

export function NoteReferenceMode({ active, onToggle }: { active: boolean; onToggle: () => void }) {
  return <button type="button" className="research-note-multiple" aria-pressed={active} onClick={onToggle}>
    <ListChecks size={15} aria-hidden="true" />{t('多选内容')}
  </button>;
}

export function NoteReferenceLabel({ value, onChange, onEnter }: { value: string; onChange: (value: string) => void; onEnter?: () => void }) {
  return <label className="research-note-reference-label">
    <span>{t('显示文字')}</span>
    <input value={value} placeholder={t('留空使用默认标题')} onChange={event => onChange(event.target.value)} onKeyDown={event => {
      if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      onEnter?.();
    }} />
  </label>;
}

function blockRows(blocks: ResearchNotebookBlock[], parents: string[] = [], rows = new Map<string, { label: string; parents: string[]; search: string }>()) {
  for (const block of blocks) {
    const label = noteEmbedBlockLabel(block).replace(/\s+/g, ' ').trim() || (
      block.type === 'callout' ? t('Callout 提示框') : block.type === 'formula' ? t('公式') : ''
    );
    const extra = block.type === 'formula' && block.showExplanation ? block.conditions
      : block.type === 'examples' ? block.tabs.map(tab => tab.title).join(' ') : '';
    rows.set(block.id, { label, parents, search: [label, extra].join(' ').toLocaleLowerCase() });
    if (block.type === 'callout') blockRows(block.blocks ?? [], [...parents, block.id], rows);
    if (block.type === 'examples') for (const tab of block.tabs) blockRows(tab.blocks, [...parents, block.id], rows);
  }
  return rows;
}

const BlockPreview = memo(function BlockPreview(props: ReadOnlyContentProps) {
  return <ResearchReadOnlyContent {...props} />;
});
const stayInPicker = () => {};

/** Search through every tab. Each result keeps the original selection identity. */
function filterBlocks(blocks: ResearchNotebookBlock[], matches: Set<string>): ResearchNotebookBlock[] {
  const results: ResearchNotebookBlock[] = [];
  for (const block of blocks) {
    if (matches.has(block.id)) results.push(block);
    else if (block.type === 'callout') {
      const children = filterBlocks(block.blocks ?? [], matches);
      if (children.length) results.push({ ...block, blocks: children });
    } else if (block.type === 'examples') {
      const tabs = block.tabs.map(tab => ({ ...tab, blocks: filterBlocks(tab.blocks, matches) })).filter(tab => tab.blocks.length);
      if (tabs.length) results.push({ ...block, tabs });
    }
  }
  return results;
}

export function ResearchNoteBlockOptions({ note, selection, onConfirm, autoFocus = false, initialSearch = '' }: {
  note: ResearchNote; selection: ReturnType<typeof useNoteLinkBlocks>; onConfirm: () => void; autoFocus?: boolean; initialSearch?: string;
}) {
  const { selected, missing, setIds, valid } = selection;
  const [query, setQuery] = useState(initialSearch);
  const [tabs, setTabs] = useState(() => {
    const initial: Record<string, string> = {};
    for (const id of selected) {
      for (const parent of findResearchBlock(note.blocks, id)?.path ?? []) {
        if ('exampleBlockId' in parent) initial[parent.exampleBlockId] ??= parent.tabId;
      }
    }
    return initial;
  });
  const links = useContext(ResearchNoteLinkContext);
  const state = links?.state;
  const context = useMemo(() => state ? {
    state, notes: state.notes, terms: state.terms ?? [], symbols: state.symbols, sourceNoteId: note.id, openNote: stayInPicker,
    citationNumbers: state.literature?.length ? researchNoteCitationNumbers(note, state.notes) : undefined,
  } : null, [note, state]);
  const list = useRef<HTMLDivElement>(null);
  const outline = useMemo(() => groupResearchHeadings(buildResearchOutline(note.blocks)), [note.blocks]);
  const rows = useMemo(() => blockRows(note.blocks), [note.blocks]);
  const search = useMemo(() => {
    const tokens = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    if (!tokens.length) return null;
    const matches = new Set([...rows].filter(([, row]) => tokens.every(token => row.search.includes(token))).map(([id]) => id));
    return { matches, blocks: filterBlocks(note.blocks, matches) };
  }, [note.blocks, query, rows]);
  const chosen = new Set(selected);
  const full = selected.length >= NOTE_EMBED_MAX_SELECTION;
  const toggle = (id: string) => {
    const next = chosen.has(id) ? selected.filter(item => item !== id) : [...selected, id];
    setIds([...next, ...missing]);
  };
  const move = (step: number, revealSelection = false) => {
    const root = list.current!;
    const choices = [...root.querySelectorAll<HTMLElement>('[data-selectable]:has(> label > input:enabled)')];
    const previous = root.querySelector<HTMLElement>('[data-keyboard-target]');
    previous?.removeAttribute('data-keyboard-target');
    if (!choices.length) return;
    const selected = revealSelection && !root.querySelector('.is-missing') && choices.find(item => item.classList.contains('is-selected'));
    const index = step && previous ? choices.indexOf(previous) + step : 0;
    const target = selected || choices[(index + choices.length) % choices.length];
    if (!target) return;
    target.dataset.keyboardTarget = '';
    if (step || selected) target.querySelector('input')?.scrollIntoView({ block: selected ? 'center' : 'nearest' });
  };
  useLayoutEffect(() => {
    list.current!.scrollTop = 0;
    move(0);
    // The surrounding popover is shown by its parent's layout effect.
    if (!autoFocus && !search) {
      const frame = requestAnimationFrame(() => move(0, true));
      return () => cancelAnimationFrame(frame);
    }
  }, [search, autoFocus]);
  const renderBlocks = (blocks: ResearchNotebookBlock[]): ReactNode => <div className="research-note-blocks research-note-embed-document">
    {blocks.map(block => {
      const row = rows.get(block.id)!;
      if (!row.label && !chosen.has(block.id)) return null;
      const included = row.parents.some(parent => chosen.has(parent));
      const checked = included || chosen.has(block.id);
      const container = block.type === 'examples' || block.type === 'callout';
      return <div key={block.id} data-selection-block-id={block.id} data-selectable={!search || search.matches.has(block.id) || undefined}
        className={`research-note-embed-choice${checked ? ' is-selected' : ''}`}>
        <label className="research-note-embed-toggle" title={included ? t('已包含在上级内容块中') : undefined}>
          <input type="checkbox" aria-label={row.label || t('内容块')} checked={checked} disabled={included || (full && !checked)} onChange={() => toggle(block.id)} />
        </label>
        <div className={`research-note-block is-${block.type} research-note-embed-choice-content`} inert={!container}>
          {state && block.type !== 'decoration' && row.label
            ? <BlockPreview block={block} note={note} state={state} onOpenNote={stayInPicker}
                selectedTabs={block.type === 'examples' ? tabs : undefined}
                onSelectTab={block.type === 'examples' ? (id, tab) => setTabs(current => ({ ...current, [id]: tab })) : undefined}
                headingsByBlock={outline} renderBlocks={container ? renderBlocks : undefined} staticView allTabs={!!search} />
            : row.label || t('内容块')}
        </div>
      </div>;
    })}
  </div>;
  return <>
    <label className="research-mention-search"><Search size={14} aria-hidden="true" />
      <input type="search" data-research-text-picker-search data-ui="search-input" autoFocus={autoFocus}
        aria-label={t('搜索笔记内容')} placeholder={t('搜索笔记内容')} value={query}
        onChange={event => setQuery(event.target.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === 'Enter') {
            event.preventDefault();
            if (event.ctrlKey || event.metaKey) { if (valid) onConfirm(); }
            else list.current?.querySelector<HTMLInputElement>('[data-keyboard-target] input')?.click();
          } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault();
            move(event.key === 'ArrowUp' ? -1 : 1);
          }
        }} />
    </label>
    <div ref={list} className="research-note-block-options is-readonly" role="group" aria-label={t('选择要引用的内容')}
      onClickCapture={event => {
        const target = event.target as Element;
        if (target.closest('label, input, [role="tab"]')) return;
        const row = target.closest<HTMLElement>('[data-selection-block-id]');
        if (!row) return;
        event.preventDefault();
        event.stopPropagation();
        row.querySelector<HTMLInputElement>(':scope > label > input')?.click();
      }}>
      {missing.map(id => <label key={id} className="is-missing">
        <input type="checkbox" aria-label={t`移除失效内容 ${id}`} checked onChange={() => setIds([...selected, ...missing.filter(item => item !== id)])} />
        <span>{t('所选内容已删除，取消勾选后可保存新范围。')}</span>
      </label>)}
      <ResearchNoteLinkContext.Provider value={context}>{renderBlocks(search?.blocks ?? note.blocks)}</ResearchNoteLinkContext.Provider>
      {(search ? !search.matches.size : ![...rows.values()].some(row => row.label)) &&
        <p role="status">{search ? t('没有匹配的笔记内容') : t('这篇笔记暂无可引用的内容')}</p>}
    </div>
    {full && <p role="status">{t`最多选择 ${NOTE_EMBED_MAX_SELECTION} 个内容块。`}</p>}
  </>;
}
