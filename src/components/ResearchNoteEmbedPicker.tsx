import { useNoteBody } from "../state/useIndexedNotes.ts";
import { useLocale } from "../i18n/react.ts";
import { t, localizeError } from "../i18n/locale.ts";
import { useMemo, useState, type ReactNode } from 'react';
import { Search } from 'lucide-react';
import { insertResearchBlock, type ResearchNotebookBlock, type ResearchNotebookState } from '../domain/researchNotebook.ts';
import { findResearchBlock, flattenResearchBlocks, researchContainerId, type ResearchBlockContainer } from '../domain/researchBlockTree.ts';
import { NOTE_EMBED_MAX_SELECTION, noteEmbedSelectionError, orderedNoteEmbedIds, type ResearchNoteEmbedBlock } from '../domain/researchNoteEmbed.ts';
import { buildResearchOutline } from '../domain/researchOutline.ts';
import ResearchClassifiedList from './ResearchClassifiedList.tsx';
import { filterResearchChoices, researchNoteChoice } from './researchChoices.ts';
import DeviceInspectorModal from './DeviceInspectorModal.tsx';
import ResearchReadOnlyContent from './ResearchReadOnlyContent.tsx';
import { ResearchNoteLinkContext } from './ResearchNoteLinkContext.ts';
import './ResearchNoteEmbed.css';

type NoteContentSelection = Pick<ResearchNoteEmbedBlock, 'sourceNoteId' | 'blockIds' | 'sourceTitle'>;

export default function ResearchNoteEmbedPicker({ state, ownerNoteId, blockId, initial, targetContainer, onSelect, onClose }: {
  state: ResearchNotebookState; ownerNoteId: string; blockId: string; initial?: ResearchNoteEmbedBlock;
  targetContainer?: ResearchBlockContainer;
  onSelect: (block: ResearchNoteEmbedBlock) => void;
  onClose: () => void;
}) {
  useLocale();
  const asBlock = (selection: NoteContentSelection): ResearchNoteEmbedBlock => ({ ...selection, id: blockId, type: 'noteEmbed' });
  return <ResearchNoteContentPicker state={state} initial={initial} onClose={onClose}
    title={initial ? t('调整引用内容') : t('引用笔记内容')}
    actionLabel={initial ? t('保存引用范围') : t('插入引用')}
    testId="research-note-embed-picker"
    validateSelection={selection => {
      const block = asBlock(selection);
      const notes = initial ? state.notes : insertResearchBlock(state, ownerNoteId, block, undefined, targetContainer).notes;
      return noteEmbedSelectionError(notes, { noteId: ownerNoteId, blockId }, block);
    }}
    onSelect={selection => onSelect(asBlock(selection))}
  />;
}

export function ResearchNoteContentPicker({ state, initial, title, actionLabel, testId, validateSelection, onSelect, onClose, toolbar, notice, allowNote, pending, countTitle }: {
  state: ResearchNotebookState;
  initial?: NoteContentSelection;
  title: string;
  actionLabel: string;
  testId: string;
  toolbar?: ReactNode;
  notice?: ReactNode;
  allowNote?: boolean;
  pending?: boolean;
  countTitle?: string;
  validateSelection?: (selection: NoteContentSelection) => string | null;
  onSelect: (selection: NoteContentSelection) => void;
  onClose: () => void;
}) {
  useLocale();
  const [query, setQuery] = useState('');
  const [sourceId, setSourceId] = useState(initial?.sourceNoteId ?? '');
  const [selected, setSelected] = useState(initial?.blockIds ?? []);
  const [error, setError] = useState('');
  const selectedSource = state.notes.find(note => note.id === sourceId);
  const loading = useNoteBody(selectedSource);
  const source = loading ? undefined : selectedSource;
  const choices = filterResearchChoices(state.notes.map(note => researchNoteChoice(note)), query);
  const rows = useMemo(() => source ? flattenResearchBlocks(source.blocks) : [], [source]);
  const numbers = useMemo(() => new Map(rows.map((block, index) => [block.id, index + 1])), [rows]);
  const outline = useMemo(() => source ? buildResearchOutline(source.blocks) : [], [source]);
  const selection: NoteContentSelection = { sourceNoteId: sourceId, blockIds: source ? orderedNoteEmbedIds(source, selected) : selected, ...(source ? { sourceTitle: source.title } : {}) };
  const validate = (ids: string[]) => validateSelection?.({ ...selection, blockIds: ids }) ?? null;
  const issue = validate(selected);
  const toggle = (id: string) => {
    setError('');
    if (selected.includes(id)) { setSelected(selected.filter(item => item !== id)); return; }
    if (selected.length >= NOTE_EMBED_MAX_SELECTION) { setError(`最多选择 ${NOTE_EMBED_MAX_SELECTION} 个内容块。`); return; }
    const problem = validate([id]);
    if (problem) { setError(problem); return; }
    setSelected(source ? orderedNoteEmbedIds(source, [...selected, id]) : [...selected, id]);
  };
  const render = (block: ResearchNotebookBlock): ReactNode => {
    if (!source) return null;
    const ancestors = findResearchBlock(source.blocks, block.id)!.path;
    const includedBy = ancestors.find(owner => selected.includes(researchContainerId(owner)));
    const checked = selected.includes(block.id) || !!includedBy;
    const problem = validate([block.id]);
    return <div key={block.id} data-selection-block-id={block.id} className={`research-note-embed-choice${checked ? ' is-selected' : ''}`}>
      <label className="research-note-embed-toggle" title={problem || (includedBy ? ('calloutBlockId' in includedBy ? t('已包含在选中的提示块中') : t('已包含在选中的标签页中')) : t('勾选此内容块，正文可直接阅读和查验'))}>
        <input type="checkbox" aria-label={t`选择内容 ${numbers.get(block.id)}`} checked={checked} disabled={!!includedBy || (!!problem && !selected.includes(block.id))} onChange={() => toggle(block.id)} />
        <span className="research-note-embed-choice-number" aria-hidden="true">{numbers.get(block.id)}</span>
      </label>
      <div className={`research-note-block is-${block.type} research-note-embed-choice-content`}>
        <ResearchReadOnlyContent block={block} note={source} state={state} onOpenNote={() => {}} headings={outline.filter(heading => heading.blockId === block.id)} renderBlocks={renderBlocks} />
        {problem && <small className="research-note-embed-choice-issue">{localizeError(problem)}</small>}
      </div>
    </div>;
  };
  const renderBlocks = (blocks: ResearchNotebookBlock[]) => <div className="research-note-blocks research-note-embed-document">{blocks.map(render)}</div>;
  return <DeviceInspectorModal open hideHeader title={title} testId={testId} className="research-note-embed-picker" onClose={onClose}>
    <div className="research-note-embed-picker-toolbar" role="toolbar" aria-label={t("引用内容操作")}>
      {toolbar}
      <label className="research-note-embed-search"><Search size={16} aria-hidden="true" /><input data-ui="search-input" aria-label={t("搜索来源笔记")} placeholder={t("搜索笔记标题或标签…")} value={query} onChange={event => setQuery(event.target.value)} autoFocus /></label>
      <span className="research-note-embed-count" role="status" title={countTitle ?? t("勾选的内容会随来源更新；新增的其他内容不会自动加入")}>{t("已选择")} {selection.blockIds.length}  {t("项")}</span>
      <button type="button" onClick={onClose}>{t("取消")}</button>
      <button type="button" disabled={pending || !source || (!allowNote && !selection.blockIds.length) || !!issue}
        onClick={() => onSelect(selection)}>{actionLabel}</button>
    </div>
    {notice}
    <div className="research-note-embed-picker-body">
      <ResearchClassifiedList className="research-note-embed-notes" choices={choices} selectedId={sourceId} activeTags={source?.tags} query={query} label={t("来源笔记")} storageKey="mewiki:note-embed-source-folds"
        onSelect={note => { if (sourceId !== note.id) { setSourceId(note.id); setSelected([]); setError(''); } }} empty={t("没有匹配的笔记。")} />
      <div className="research-note-embed-choices is-readonly" role="group" aria-label={t("来源内容")} key={sourceId}>
        {loading ? <p role="status">{localizeError(loading)}</p> : source ? <ResearchNoteLinkContext.Provider value={{ notes: state.notes, symbols: state.symbols, terms: state.terms ?? [], state, sourceNoteId: source.id, openNote: () => {} }}>
          <h2 className="research-note-embed-selection-title">{source.title || t('未命名笔记')}</h2>
          {renderBlocks(source.blocks)}
          {selected.filter(id => !findResearchBlock(source.blocks, id)).map(id => <label key={id} className="research-note-embed-missing"><input type="checkbox" checked aria-label={t`移除失效内容 ${id}`} onChange={() => toggle(id)} /><span>{t("所选内容已删除，取消勾选后可保存新范围。")}</span></label>)}
          {!rows.length && <p className="research-note-embed-empty">{t("这篇笔记暂无可引用内容。")}</p>}
        </ResearchNoteLinkContext.Provider> : <p className="research-note-embed-empty">{t("先选择来源笔记，再勾选需要显示的内容。")}</p>}
      </div>
    </div>
    {(error || (selected.length > 0 && issue)) && <p role="alert" className="research-note-embed-error">{localizeError(error || issue)}</p>}
  </DeviceInspectorModal>;
}
