import { Fragment, lazy, Suspense, useState, type ReactNode } from 'react';
import type { AiNativeProposal } from '../ai/nativeProposals.ts';
import type { AiProposal } from '../ai/proposals.ts';
import type { AiReviewLocation } from '../ai/reviewDecisions.ts';
import { findResearchBlock, flattenResearchBlocks } from '../domain/researchBlockTree.ts';
import { aiDiffRanges, diffAiText } from '../ai/diff.ts';
import { isTextBlock } from '../ai/reviewContent.ts';
import { nativeFingerprint, type AiNativeEntity } from '../ai/nativeEdits.ts';
import { aiFlowStepFields, aiLiteratureFields, aiMapFields, aiNoteFields, aiSymbolFields, aiTermFields } from '../ai/nativeSchema.ts';
import type { ResearchNote, ResearchNotebookBlock, ResearchNotebookState } from '../domain/researchNotebook.ts';
import { flowStepName, type ResearchFlowBlock, type ResearchFlowStep } from '../domain/researchFlow.ts';
import { defaultCalloutAppearance } from '../domain/researchCallout.ts';
import { normalizeSpacerHeight } from '../domain/researchDecoration.ts';
import { getResearchNoteMetadata } from '../domain/researchFrontmatter.ts';
import { reviewFolderName } from './aiReviewFieldLabels.ts';
import { nativeOperationLabel } from './aiNativeLabels.ts';
import { orderedFolders, orderedNotes, type ResearchFolder } from '../domain/researchFolders.ts';
import { getNoteLibrary, noteLibraries } from '../domain/researchNoteLibraries.ts';
import { resolveSymbolEntry, type ResearchSymbolEntry } from '../domain/researchDictionary.ts';
import { researchTabsTitle, type ResearchExamplesBlock } from '../domain/researchExamples.ts';
import { isPlainResearchText } from '../domain/researchMarkdown.ts';
import { resolveTheoryReference, theoryRelationKinds, theoryRoles, type TheoryReference } from '../domain/researchTheoryMap.ts';
import { t } from '../i18n/locale.ts';
import { useLocale } from '../i18n/react.ts';
import { Formula } from './Formula.tsx';
import { ResearchNoteLinkContext } from './ResearchNoteLinkContext.ts';
import ResearchMarkdown from './ResearchMarkdown.tsx';
import ResearchMathText from './ResearchMathText.tsx';
import ResearchReadOnlyContent from './ResearchReadOnlyContent.tsx';
import ResearchExamples from './ResearchExamples.tsx';
import ResearchCallout, { ResearchCalloutFrame } from './ResearchCallout.tsx';
import ResearchStaticFlow, { type FlowTextField } from './ResearchStaticFlow.tsx';
import { AiReviewPair, RenderedChange, RenderedTextDiff, TextDiff, type AiReviewComparison, type AiReviewPresentation } from './AiReviewChanges.tsx';
import './AiNativeProposalReview.css';

const ResearchFlowBlockView = lazy(() => import('./ResearchFlowBlock.tsx'));

function fieldLabel(field: string) {
  if (field === 'folderId') return t('所属目录');
  const labels: Record<string, string> = { title: t('标题'), subtitle: t('副标题'), name: t('名称'), meaning: t('定义'), englishName: t('英文名称'), englishAbbreviation: t('英文缩写'), chineseAbbreviation: t('中文缩写'),
    aliases: t('别名'), aliasEntries: t('别名'), atoms: t('原子词汇'), tags: t('标签'), scope: t('适用范围'), unit: t('单位'), status: t('状态'), symbolId: t('关联符号'), symbolBindings: t("符号取值"), symbolMatch: t("匹配位置"),
    itemType: t('文献类型'), citationKey: t('引用键'), editors: t('编辑者'), publisher: t('出版社'), publisherPlace: t('出版地'), edition: t('版次'), series: t('丛书'), seriesNumber: t('丛书编号'), version: t('版本'), isbn: 'ISBN', issn: 'ISSN', abstract: t('摘要'), keywords: t('关键词'), language: t('语言'), accessedDate: t('访问日期'), archive: t('存档库'), archiveLocation: t('存档编号'), pmid: 'PMID', arxivId: 'arXiv ID', shortTitle: t('短标题'), rights: t('版权'),
    notation: t('符号模板'), slots: t('索引槽位'), category: t('分类'), library: t('笔记分区'), researchType: t('研究类型'), basisNoteIds: t('依据笔记'), reviewStatus: t('核对状态'),
    createdAt: t('创建时间'), updatedAt: t('修改时间'), reviewedAt: t('核对时间'), frontmatter: t('自定义属性'), noteIds: t('笔记'), annotations: t('角色标记'), relations: t('理论关系'), view: t('地图布局'),
    id: t('标识'), key: t('位置'), text: t('内容'), label: t('名称'), domain: t('索引域'), defaultValue: t('默认值'), description: t('说明'), examples: t('示例'), optional: t('可选'), placement: t('位置'),
    source: t('来源'), target: t('目标'), kind: t('类型'), noteId: t('笔记'), blockId: t('内容块'), ref: t('关联内容'), role: t('角色'), expandedNoteIds: t('展开的笔记'), showAllBlocks: t('显示全部内容'), selectedNodeId: t('选中节点'), layout: t('布局'), positions: t('节点位置'), viewport: t('视口'), zoom: t('缩放'), x: t('横坐标'), y: t('纵坐标'),
    labelPosition: t('名称位置'), appearance: t('面板配色'), borderColor: t('边框颜色'), backgroundColor: t('内容背景色'), headerBackground: t('标签栏背景色'), labelBackground: t('徽标背景色'), labelColor: t('徽标文字色'), accentColor: t('选中标签颜色'), section: t('理论分区'),
  };
  return labels[field] ?? field;
}
function valueLabel(field: string, value: string) {
  const labels: Record<string, Record<string, string>> = {
    status: { active: t('使用中'), deprecated: t('已停用') }, reviewStatus: { reviewed: t('已核对'), reviewing: t('核对中'), pending: t('待核对') },
    itemType: { 'article-journal': t('期刊论文'), 'article-magazine': t('杂志文章'), 'article-newspaper': t('报纸文章'), book: t('图书'), chapter: t('书籍章节'), 'paper-conference': t('会议论文'), report: t('报告'), thesis: t('学位论文'), webpage: t('网页'), dataset: t('数据集'), patent: t('专利'), preprint: t('预印本'), document: t('文档'), other: t('其他') },
    library: { foundation: t('基础理论'), research: t('研究记录') }, researchType: { application: t('应用'), derivation: t('推导') },
    category: { time: t('时间'), index: t('索引'), state: t('状态'), control: t('控制'), communication: t('通信'), scheduler: t('调度'), evaluation: t('评估'), custom: t('自定义') },
    domain: { packet: t('数据包'), adoption: t('采用事件'), 'scheduler-event': t('调度事件'), loop: t('控制回路'), time: t('时间'), generic: t('通用') },
    placement: { inline: t('行内'), parentheses: t('括号'), 'suffix-subscript': t('下标') },
    key: { x1: t('右上角标 x1'), x2: t('右下角标 x2'), x3: t('右侧变量 x3') }, labelPosition: { left: t('靠左'), center: t('居中'), right: t('靠右') }, section: { given: t('前提条件'), conclusion: t('结论') },
  };
  if (field === 'kind') return t(theoryRelationKinds.find(item => item.value === value)?.label ?? value);
  if (field === 'role') return t(theoryRoles.find(item => item.value === value)?.label ?? value);
  return labels[field]?.[value] ?? value;
}
const record = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
function asReference(value: unknown): TheoryReference | null {
  const item = record(value);
  return item && typeof item.noteId === 'string' ? { noteId: item.noteId, ...(typeof item.blockId === 'string' ? { blockId: item.blockId } : {}) } : null;
}
function symbolTex(entry: ResearchSymbolEntry) {
  return resolveSymbolEntry(entry, Object.fromEntries(entry.slots.map(slot => [slot.key, slot.defaultValue]))).tex;
}
function entryIdentity(value: unknown, index: number): string {
  const item = record(value);
  if (typeof item?.id === 'string') return item.id;
  if (typeof item?.key === 'string') return item.key;
  if (asReference(item?.ref)) return nativeFingerprint(item!.ref);
  return typeof value === 'string' || typeof value === 'number' ? String(value) : String(index);
}
interface EntryPair<T> { key: string; id: string; before?: T; after?: T }
/** Removed entries stay beside their original neighbours; only the moved target gets two positions. */
function pairEntries<T>(before: T[], after: T[], identity: (item: T, index: number) => string, movedIds: ReadonlySet<string> = new Set()): EntryPair<T>[] {
  const left = new Map(before.map((item, index) => [identity(item, index), item]));
  const right = new Set(after.map(identity));
  const pairs = after.map((item, index) => {
    const id = identity(item, index);
    return { key: id, id, before: movedIds.has(id) ? undefined : left.get(id), after: item } as EntryPair<T>;
  });
  before.forEach((item, index) => {
    const id = identity(item, index);
    if (right.has(id) && !movedIds.has(id)) return;
    const next = before.slice(index + 1).map((value, offset) => identity(value, index + 1 + offset)).find(key => right.has(key) && !movedIds.has(key));
    const position = next === undefined ? pairs.length : pairs.findIndex(pair => pair.key === next);
    pairs.splice(position, 0, { key: `before:${id}`, id, before: item });
  });
  return pairs;
}
function Change({ kind, children }: { kind: 'add' | 'remove'; children: ReactNode }) {
  return <div className="mewiki-ai-diff-row mewiki-ai-rendered-diff-row" data-kind={kind}>
    <span className="mewiki-ai-diff-sign" aria-hidden="true">{kind === 'add' ? '+' : '−'}</span>
    {kind === 'add' ? <ins className="mewiki-ai-review-rendered-change" aria-label={t('新增的内容')}>{children}</ins> : <del className="mewiki-ai-review-rendered-change" aria-label={t('删除的内容')}>{children}</del>}
  </div>;
}
type OpenNote = (id: string, blockId?: string) => void;

function flowSettings(block: ResearchFlowBlock) {
  return nativeFingerprint({
    ...block, title: undefined,
    steps: block.steps.map(step => ({ ...step, title: undefined, number: undefined, text: undefined })),
    edges: block.edges.map(edge => ({ ...edge, label: undefined })),
  });
}

function markFlowText(text: string, counterpart: string, kind: 'remove' | 'add', body = false): ReactNode {
  const Mark = kind === 'remove' ? 'del' : 'ins';
  const title = kind === 'remove' ? t('删除的内容') : t('新增的内容');
  const lines = kind === 'remove' ? diffAiText(text, counterpart) : diffAiText(counterpart, text);
  const ranges = aiDiffRanges(lines, kind);
  if (body && (!isPlainResearchText(text) || /\n[ \t]*\n/.test(text))) {
    return <div className="research-markdown research-read-text" data-kind="callout">
      <ResearchMarkdown text={text} changes={{ kind, ranges, counterpart }} />
    </div>;
  }
  let offset = 0;
  const marked = <>{ranges.map(({ start, end }) => {
    const shared = text.slice(offset, start);
    offset = end;
    return <Fragment key={start}>{shared}<Mark className="mewiki-ai-inline-change" aria-label={title}>{text.slice(start, end)}</Mark></Fragment>;
  })}{text.slice(offset)}</>;
  return body ? <div className="research-markdown research-read-text" data-kind="callout" data-plain-text><p>{marked}</p></div> : marked;
}

function FlowReviewSide({ before, after, kind }: { before: ResearchFlowBlock; after: ResearchFlowBlock; kind: 'remove' | 'add' }) {
  const block = kind === 'remove' ? before : after;
  const other = kind === 'remove' ? after : before;
  const steps = new Map(other.steps.map(step => [step.id, step]));
  const edges = new Map(other.edges.map(edge => [edge.id, edge]));
  const renderText = (text: string, field: FlowTextField): ReactNode => {
    const counterpart = (field.kind === 'title' ? other.title
      : field.kind === 'edge' ? edges.get(field.id)?.label
      : field.field === 'title' ? steps.get(field.id)?.title.trim()
      : steps.get(field.id)?.[field.field]) ?? '';
    return text === counterpart ? undefined : markFlowText(text, counterpart, kind, field.kind === 'step' && field.field === 'text');
  };
  return <div className="mewiki-ai-diff-row mewiki-ai-rendered-diff-row" data-kind={kind} data-review-text-row>
    <span className="mewiki-ai-diff-sign" aria-hidden="true">{kind === 'remove' ? '−' : '+'}</span>
    <div className="mewiki-ai-review-rendered-change"><ResearchStaticFlow block={block} renderText={renderText} /></div>
  </div>;
}

function flowStepReviewSide(step: ResearchFlowStep, other: ResearchFlowStep, index: number, kind: 'remove' | 'add', source: boolean) {
  const fields = (value: ResearchFlowStep) => ({ title: value.title, number: value.number, text: value.text, appearance: value.appearance });
  if (source) return <pre>{JSON.stringify(fields(step), null, 2)}</pre>;
  const name = flowStepName(step, index, t('步骤')), otherName = flowStepName(other, index, t('步骤'));
  const title = <>{step.number && <>{markFlowText(step.number, other.number ?? '', kind)}{' '}</>}{markFlowText(name, otherName, kind)}</>;
  const body = markFlowText(step.text, other.text, kind, true);
  const styled = nativeFingerprint(step.appearance) !== nativeFingerprint(other.appearance);
  return <div className="mewiki-ai-diff-row mewiki-ai-rendered-diff-row" data-kind={kind} data-review-text-row>
    <span className="mewiki-ai-diff-sign" aria-hidden="true">{kind === 'remove' ? '−' : '+'}</span>
    <div className="mewiki-ai-review-rendered-change">{styled
      ? <ResearchCalloutFrame appearance={step.appearance ?? defaultCalloutAppearance} label={title}>{body}</ResearchCalloutFrame>
      : <>{(name !== otherName || step.number !== other.number) && <strong>{title}</strong>}{body}</>}</div>
  </div>;
}

interface DisplayProps { value: unknown; state: ResearchNotebookState; field?: string; symbol?: ResearchSymbolEntry; onOpenNote: OpenNote }
function Reference({ reference, state, onOpenNote }: { reference: TheoryReference; state: ResearchNotebookState; onOpenNote: OpenNote }) {
  const node = resolveTheoryReference(state, reference);
  return <button type="button" className="mewiki-ai-native-reference" data-review-note-id={reference.noteId} data-review-reference-block-id={reference.blockId} disabled={node.missing}
    onClick={() => onOpenNote(reference.noteId, reference.blockId)}><span>{node.noteTitle}</span>{reference.blockId && <span><ResearchMathText text={node.title} /></span>}</button>;
}
function referenceFromNodeId(state: ResearchNotebookState, id: string): TheoryReference | null {
  try {
    const parsed: unknown = JSON.parse(id);
    if (Array.isArray(parsed) && typeof parsed[0] === 'string') return { noteId: parsed[0], ...(typeof parsed[1] === 'string' ? { blockId: parsed[1] } : {}) };
  } catch { /* Simple note IDs are also accepted. */ }
  return state.notes.some(note => note.id === id) ? { noteId: id } : null;
}
function DisplayValue({ value, state, field = '', symbol, onOpenNote }: DisplayProps): ReactNode {
  if (field === 'folderId') return reviewFolderName(state, value);
  if (value === undefined || value === null || value === '') return <span>—</span>;
  if (typeof value === 'boolean') return value ? t('是') : t('否');
  if (field === 'notation' && symbol) return <Formula tex={symbolTex(symbol)} block />;
  if (typeof value === 'string' || typeof value === 'number') {
    if (typeof value === 'number') return String(value);
    if (field === 'symbolId') {
      const linked = state.symbols.find(item => item.id === value);
      return linked ? <>{linked.name}{' '}<Formula tex={symbolTex(linked)} /></> : <span>{value}</span>;
    }
    if (['noteId', 'noteIds', 'basisNoteIds', 'expandedNoteIds'].includes(field)) return <Reference reference={{ noteId: value }} state={state} onOpenNote={onOpenNote} />;
    if (field === 'selectedNodeId') {
      const reference = referenceFromNodeId(state, value);
      return reference ? <Reference reference={reference} state={state} onOpenNote={onOpenNote} /> : t('来源内容已移除');
    }
    return <div className="research-markdown"><ResearchMarkdown text={valueLabel(field, value)} /></div>;
  }
  if (Array.isArray(value)) return <ul className="mewiki-ai-native-values">{value.map((item, index) => <li key={entryIdentity(item, index)} data-review-entry-id={entryIdentity(item, index)}><DisplayValue value={item} state={state} field={field} symbol={symbol} onOpenNote={onOpenNote} /></li>)}</ul>;
  const object = record(value)!;
  const reference = asReference(value);
  if (reference) return <Reference reference={reference} state={state} onOpenNote={onOpenNote} />;
  if (field === 'positions') return <dl>{Object.entries(object).map(([id, position]) => {
    const node = referenceFromNodeId(state, id);
    return <div key={id}><dt>{node ? <Reference reference={node} state={state} onOpenNote={onOpenNote} /> : t('来源内容已移除')}</dt><dd><DisplayValue value={position} state={state} onOpenNote={onOpenNote} /></dd></div>;
  })}</dl>;
  if (asReference(object.source) && asReference(object.target)) return <article className="mewiki-ai-native-relation">
    <div className="mewiki-ai-native-relation-route"><Reference reference={asReference(object.source)!} state={state} onOpenNote={onOpenNote} /><span aria-hidden="true">→</span><Reference reference={asReference(object.target)!} state={state} onOpenNote={onOpenNote} /><strong>{valueLabel('kind', String(object.kind))}</strong></div>
    {typeof object.description === 'string' && object.description && <div className="research-markdown"><ResearchMarkdown text={object.description} /></div>}
  </article>;
  return <dl>{Object.entries(object).filter(([key]) => key !== 'id').map(([key, item]) => <div key={key}><dt>{fieldLabel(key)}</dt><dd><DisplayValue value={item} state={state} field={key} onOpenNote={onOpenNote} /></dd></div>)}</dl>;
}
interface FieldsProps {
  before: Record<string, unknown>; after: Record<string, unknown>; keys: string[]; state: ResearchNotebookState; originalState: ResearchNotebookState; source: boolean; onOpenNote: OpenNote;
  beforeSymbol?: ResearchSymbolEntry; afterSymbol?: ResearchSymbolEntry; sourceNoteId?: string;
  renderActions?: (location: AiReviewLocation) => ReactNode; blockId?: string;
  renderComparison?: AiReviewComparison;
  hasReview?: (location: AiReviewLocation) => boolean;
}
function Fields({ before, after, keys, state, originalState, source, onOpenNote, beforeSymbol, afterSymbol, sourceNoteId = '', renderActions, renderComparison, hasReview, blockId }: FieldsProps) {
  const display = (value: unknown, field: string, viewState: ResearchNotebookState, symbol?: ResearchSymbolEntry) => <ResearchNoteLinkContext.Provider value={{ notes: viewState.notes, symbols: viewState.symbols, terms: viewState.terms ?? [], state: viewState, sourceNoteId, openNote: onOpenNote }}>
    {source ? <pre>{JSON.stringify(value, null, 2)}</pre> : <DisplayValue value={value} state={viewState} field={field} symbol={symbol} onOpenNote={onOpenNote} />}
  </ResearchNoteLinkContext.Provider>;
  return keys.filter(key => nativeFingerprint(before[key]) !== nativeFingerprint(after[key]) || (key === 'notation' && beforeSymbol && afterSymbol && symbolTex(beforeSymbol) !== symbolTex(afterSymbol)) || hasReview?.({ kind: 'field', field: key, ...(blockId ? { blockId } : {}) })).map(key => {
    const left = before[key], right = after[key];
    const location: AiReviewLocation = { kind: 'field', field: key, ...(blockId ? { blockId } : {}) };
    const compare = (a: ReactNode, b: ReactNode) => renderComparison ? renderComparison(location, a, b) : <AiReviewPair before={a} after={b} />;
    return <section key={key} className="mewiki-ai-review-term-field" data-review-field={key} data-review-changed="true">{!renderComparison && renderActions?.(location)}<h2>{fieldLabel(key)}</h2>
      {!source && typeof left === 'string' && typeof right === 'string' && !(key === 'notation' && afterSymbol) && !['noteId', 'noteIds', 'basisNoteIds', 'expandedNoteIds', 'selectedNodeId', 'symbolId', 'folderId'].includes(key)
        ? <RenderedTextDiff before={valueLabel(key, left)} after={valueLabel(key, right)} state={state} originalState={originalState} onOpenNote={onOpenNote} sourceNoteId={sourceNoteId} renderPair={renderComparison ? compare : undefined} />
        : !renderComparison && !source && (Array.isArray(left) || Array.isArray(right)) ? <ul className="mewiki-ai-native-values">{pairEntries(Array.isArray(left) ? left : [], Array.isArray(right) ? right : [], entryIdentity).map(pair => <li key={pair.key} data-review-entry-id={pair.id}>
        {nativeFingerprint(pair.before) === nativeFingerprint(pair.after) ? display(pair.after, key, state, afterSymbol) : <AiReviewPair
          before={pair.before !== undefined && <Change kind="remove">{display(pair.before, key, originalState, beforeSymbol)}</Change>}
          after={pair.after !== undefined && <Change kind="add">{display(pair.after, key, state, afterSymbol)}</Change>} />}
      </li>)}</ul> : compare(left !== undefined && <Change kind="remove">{display(left, key, originalState, beforeSymbol)}</Change>,
        right !== undefined && <Change kind="add">{display(right, key, state, afterSymbol)}</Change>)}
    </section>;
  });
}
export default function AiNativeProposalReview({ proposal, before, after, state, originalState, source, onOpenNote, operations = [], selectedTabs, onSelectTab, renderActions, renderComparison, hasReview }: {
  proposal: Pick<AiNativeProposal, 'target' | 'targetId' | 'title'> & Partial<Pick<AiNativeProposal, 'edit'>>;
  before: AiNativeEntity | null; after: AiNativeEntity | null; state: ResearchNotebookState; originalState: ResearchNotebookState; source: boolean; onOpenNote: OpenNote;
  operations?: AiProposal[]; selectedTabs?: Record<string, string>; onSelectTab?: (blockId: string, tabId: string) => void;
  renderActions?: (location: AiReviewLocation) => ReactNode;
  renderComparison?: AiReviewComparison;
  hasReview?: (location: AiReviewLocation) => boolean;
}) {
  useLocale();
  const [localTabs, setLocalTabs] = useState<Record<string, string>>({});
  const edits = [...operations.flatMap(operation => operation.kind === 'native' ? [operation.edit] : []), ...(proposal.edit ? [proposal.edit] : [])];
  const movedBlocks = new Set(edits.filter(edit => edit.action === 'block-move').map(edit => edit.blockId!));
  const fieldProps = { state, originalState, source, onOpenNote, renderActions, renderComparison, hasReview, sourceNoteId: proposal.target === 'note' ? proposal.targetId : '' };
  const afterBlockIds = new Set(proposal.target === 'note' && after ? flattenResearchBlocks((after as ResearchNote).blocks).map(block => block.id) : []);
  const inNote = (content: ReactNode, note: ResearchNote, viewState: ResearchNotebookState) => <ResearchNoteLinkContext.Provider value={{ notes: viewState.notes, symbols: viewState.symbols, terms: viewState.terms ?? [], state: viewState, sourceNoteId: note.id, openNote: onOpenNote }}>
    {content}
  </ResearchNoteLinkContext.Provider>;
  const renderBlock = (block: ResearchNotebookBlock, note: ResearchNote, viewState: ResearchNotebookState) => inNote(
    block.type === 'decoration'
      ? <span>{block.kind === 'pageBreak' ? t('分页符') : t('空白块') + ' · ' + normalizeSpacerHeight(block.height) + ' px'}</span>
      : block.type === 'flow'
      ? <Suspense fallback={null}><ResearchFlowBlockView block={block} readOnly staticView={false} onPatch={() => {}} /></Suspense>
      : <ResearchReadOnlyContent block={block} note={note} state={viewState} onOpenNote={onOpenNote} staticView previewReferences selectedTabs={selectedTabs} onSelectTab={onSelectTab} />, note, viewState);
  const renderBlocks = (left: ResearchNotebookBlock[], right: ResearchNotebookBlock[], previous: ResearchNote | null, current: ResearchNote | null, viewState = state, showMoves = true): ReactNode => pairEntries(left, right, block => block.id, showMoves ? movedBlocks : undefined).map(pair => {
    const a = pair.before, b = pair.after;
    const nested = (a?.type === 'examples' && (!b || b.type === 'examples')) || (!a && b?.type === 'examples');
    const changed = nested ? !a || !b : nativeFingerprint(a) !== nativeFingerprint(b);
    const textDiff = changed && a && b && isTextBlock(a) && isTextBlock(b)
      && nativeFingerprint({ ...a, text: undefined }) === nativeFingerprint({ ...b, text: undefined });
    const flowDiff = changed && !source && a?.type === 'flow' && b?.type === 'flow';
    const tabs = nested ? renderTabs(a as ResearchExamplesBlock | undefined, b as ResearchExamplesBlock | undefined, previous, current, viewState, showMoves) : null;
    const location: AiReviewLocation = { kind: 'block', blockId: pair.id };
    const decisionsHere = !!b || !afterBlockIds.has(pair.id);
    const compare = (before: ReactNode, after: ReactNode, presentation?: AiReviewPresentation) => renderComparison && decisionsHere ? renderComparison(location, before, after, presentation) : presentation ? presentation.render(undefined, content => content) : <AiReviewPair before={before} after={after} />;
    const singleCallout = !a && b?.type === 'callout' ? b : !b && a?.type === 'callout' ? a : undefined;
    if (singleCallout?.blocks?.length) {
      const oldLocation = b && previous && movedBlocks.has(b.id) ? findResearchBlock(previous.blocks, b.id)?.block : undefined;
      const beforeChildren = b ? oldLocation?.type === 'callout' ? oldLocation.blocks ?? [] : [] : singleCallout.blocks;
      const children = renderBlocks(beforeChildren, b ? singleCallout.blocks : [], previous, current, viewState, showMoves);
      const content = source ? <><pre>{JSON.stringify({ ...singleCallout, blocks: undefined }, null, 2)}</pre>{children}</>
        : inNote(<ResearchCallout block={singleCallout} readOnly onPatch={() => {}} renderBlocks={() => children} />, b ? current! : previous!, b ? viewState : originalState);
      return <div key={pair.key} className="mewiki-ai-review-block" data-review-block-id={pair.id} data-review-changed="true" data-review-block-current={!!b}>
        {decisionsHere && (renderActions ? renderActions(location) : renderComparison && compare(undefined, undefined))}
        <RenderedChange kind={b ? 'add' : 'remove'} added={!!b}>{content}</RenderedChange>
      </div>;
    }
    if (a?.type === 'callout' && b?.type === 'callout' && (a.blocks?.length || b.blocks?.length)) {
      const before = { ...a, blocks: undefined }, after = { ...b, blocks: undefined };
      const ownChanged = nativeFingerprint(before) !== nativeFingerprint(after) || !!hasReview?.(location);
      const children = renderBlocks(a.blocks ?? [], b.blocks ?? [], previous, current, viewState, showMoves);
      return <div key={pair.key} className="mewiki-ai-review-block" data-review-block-id={pair.id} data-review-changed={ownChanged} data-review-block-current="true">
        {!renderComparison && decisionsHere && renderActions?.(location)}
        {ownChanged ? <>{compare(
          <RenderedChange kind="remove">{source ? <pre>{JSON.stringify(before, null, 2)}</pre> : renderBlock(before, previous!, originalState)}</RenderedChange>,
          <RenderedChange kind="add">{source ? <pre>{JSON.stringify(after, null, 2)}</pre> : renderBlock(after, current!, viewState)}</RenderedChange>,
        )}{children}</> : inNote(<ResearchCallout block={b} readOnly onPatch={() => {}} renderBlocks={() => children} />, current!, viewState)}
      </div>;
    }
    const stepIds = new Set(edits.filter(edit => edit.action === 'flow-step-update' && edit.blockId === pair.id).map(edit => edit.stepId));
    if (stepIds.size && a?.type === 'flow' && b?.type === 'flow') {
      const nextSteps = new Map(b.steps.map(step => [step.id, step]));
      const originalSteps = new Map(a.steps.map(step => [step.id, step]));
      const hasWholeSteps = edits.some(edit => edit.action === 'block-update' && edit.blockId === pair.id && Object.hasOwn(edit.fields, 'steps'));
      const groupAfter = hasWholeSteps ? b : { ...b, steps: b.steps.map(step => {
        const original = originalSteps.get(step.id);
        if (!original || !stepIds.has(step.id)) return step;
        return { ...step, ...Object.fromEntries(Object.keys(aiFlowStepFields).map(key => [key, original[key as keyof typeof aiFlowStepFields]])) };
      }) };
      const groupChanged = nativeFingerprint(a) !== nativeFingerprint(groupAfter);
      return <div key={pair.key} className="mewiki-ai-review-block" data-review-block-id={pair.id} data-review-changed={changed} data-review-block-current="true">
        {inNote(<Suspense fallback={null}><ResearchFlowBlockView block={a} readOnly staticView={false} onPatch={() => {}}
          renderStepReview={step => {
            if (!stepIds.has(step.id)) return null;
            const next = nextSteps.get(step.id) ?? step, index = a.steps.indexOf(step);
            const location: AiReviewLocation = { kind: 'flow-step', blockId: a.id, stepId: step.id };
            const before = inNote(flowStepReviewSide(step, next, index, 'remove', source), previous!, originalState);
            const after = inNote(flowStepReviewSide(next, step, index, 'add', source), current!, viewState);
            return renderComparison ? renderComparison(location, before, after) : <>{renderActions?.(location)}<AiReviewPair before={before} after={after} /></>;
          }} /></Suspense>, previous!, originalState)}
        {(groupChanged || hasReview?.(location)) && (source
          ? compare(<pre>{JSON.stringify(a, null, 2)}</pre>, <pre>{JSON.stringify(groupAfter, null, 2)}</pre>)
          : compare(inNote(<FlowReviewSide before={a} after={groupAfter} kind="remove" />, previous!, originalState),
            inNote(<FlowReviewSide before={a} after={groupAfter} kind="add" />, current!, viewState)))}
      </div>;
    }
    return <div key={pair.key} className="mewiki-ai-review-block" data-review-block-id={pair.id} data-review-changed={changed} data-review-block-current={!!b}>
      {!renderComparison && (b || !afterBlockIds.has(pair.id)) && renderActions?.(location)}
      {flowDiff && flowSettings(a) !== flowSettings(b) && <p className="mewiki-ai-review-flow-settings">{t('流程结构或设置有变更，可切换到源码差异查看。')}</p>}
      {nested ? a && b ? tabs : compare(a && <RenderedChange kind="remove">{tabs}</RenderedChange>, b && <RenderedChange kind="add" added>{tabs}</RenderedChange>)
        : !changed && b ? hasReview?.(location) ? compare(<RenderedChange kind="remove">{renderBlock(b, current!, originalState)}</RenderedChange>, <RenderedChange kind="add">{renderBlock(b, current!, viewState)}</RenderedChange>) : renderBlock(b, current!, viewState) : textDiff ? source || isPlainResearchText(a.text) && isPlainResearchText(b.text)
          ? <TextDiff lines={diffAiText(a.text, b.text)} block={source ? undefined : b} renderPair={renderComparison ? compare : undefined} />
          : <RenderedTextDiff before={a.text} after={b.text} block={b} state={viewState} originalState={originalState} onOpenNote={onOpenNote} sourceNoteId={current?.id} renderPair={renderComparison ? compare : undefined} />
        : flowDiff ? compare(
          inNote(<FlowReviewSide before={a} after={b} kind="remove" />, previous!, originalState),
          inNote(<FlowReviewSide before={a} after={b} kind="add" />, current!, viewState))
        : compare(
        a && <RenderedChange kind="remove">{source ? <pre>{JSON.stringify(a, null, 2)}</pre> : renderBlock(a, previous!, originalState)}</RenderedChange>,
        b && (source && isTextBlock(b) && !a ? <TextDiff lines={diffAiText('', b.text)} /> : <RenderedChange kind="add" added={!a}>{source ? <pre>{JSON.stringify(b, null, 2)}</pre> : renderBlock(b, current!, viewState)}</RenderedChange>))}
    </div>;
  });
  function renderTabs(previous: ResearchExamplesBlock | undefined, current: ResearchExamplesBlock | undefined, previousNote: ResearchNote | null, currentNote: ResearchNote | null, viewState: ResearchNotebookState, showMoves: boolean): ReactNode {
    const block = (current ?? previous)!;
    const pairs = pairEntries(previous?.tabs ?? [], current?.tabs ?? [], tab => tab.id);
    const display = { ...block, tabs: pairs.map(pair => (pair.after ?? pair.before)!) };
    const movedTabs = new Set(edits.filter(edit => edit.action === 'tab-move' && edit.blockId === block.id).map(edit => edit.tabId));
    const destination = [...edits].reverse().find(edit => edit.action === 'block-move' && edit.container && 'exampleBlockId' in edit.container && edit.container.exampleBlockId === block.id)?.container;
    const moveDestination = destination && 'exampleBlockId' in destination ? destination.tabId : undefined;
    const initialTab = moveDestination ?? pairs.find(pair => nativeFingerprint(pair.before) !== nativeFingerprint(pair.after))?.id ?? pairs[0]?.id;
    return <div className="mewiki-ai-native-tabs-review">
      {previous && current && <Fields before={{ ...previous, title: researchTabsTitle(previous) }} after={{ ...current, title: researchTabsTitle(current) }} keys={['title', 'labelPosition', 'appearance', 'section']} {...fieldProps} blockId={block.id} />}
      <ResearchExamples block={display} readOnly staticView selectedTabId={selectedTabs?.[block.id] ?? localTabs[block.id] ?? initialTab}
        onSelect={tabId => { setLocalTabs(tabs => ({ ...tabs, [block.id]: tabId })); onSelectTab?.(block.id, tabId); }}
        renderTabTitle={tab => {
          const pair = pairs.find(pair => pair.id === tab.id)!;
          const a = pair.before, b = pair.after;
          const renamed = !!a && !!b && a.title !== b.title;
          return <span className="mewiki-ai-review-tab-label" data-review-tab-id={pair.id} data-review-tab-changed={nativeFingerprint(a) !== nativeFingerprint(b) || movedTabs.has(pair.id)} data-review-tab-moved={movedTabs.has(pair.id) || undefined}>
            {!a || !b || renamed ? <AiReviewPair inline before={a && <del aria-label={t('删除的内容')}>{a.title}</del>} after={b && <ins aria-label={t('新增的内容')}>{b.title}</ins>} /> : b.title}
            {movedTabs.has(pair.id) && <span aria-hidden="true">↔</span>}
          </span>;
        }}
        renderBlocks={(_, container) => {
          const pair = pairs.find(pair => pair.id === container.tabId)!;
          const a = pair.before, b = pair.after;
          const tabLocation: AiReviewLocation = { kind: 'tab', blockId: block.id, tabId: pair.id };
          const tabChanged = !a || !b || a.title !== b.title || movedTabs.has(pair.id) || !!hasReview?.(tabLocation);
          const whole = !previous || !current;
          const body = a && b ? renderBlocks(a.blocks, b.blocks, previousNote, currentNote, viewState, showMoves)
            : b ? renderBlocks(b.blocks, b.blocks, currentNote, currentNote, viewState, false)
              : renderBlocks(a!.blocks, a!.blocks, previousNote, previousNote, originalState, false);
          if (renderComparison && tabChanged && !whole) {
            return <section className="mewiki-ai-native-tab-body" data-review-tab-id={pair.id} data-review-changed="true">{renderComparison(tabLocation,
              a && <Change kind="remove"><ResearchMathText text={a.title} />{!b && body}</Change>,
              b && <Change kind="add"><ResearchMathText text={b.title} />{!a && body}</Change>)}{a && b && body}</section>;
          }
          const decision = !renderComparison && renderActions?.(tabLocation);
          const content = <section className="mewiki-ai-native-tab-body" data-review-tab-id={pair.id} data-review-changed={tabChanged}>{decision}{body}</section>;
          return whole || a && b ? content : <RenderedChange kind={b ? 'add' : 'remove'}>{content}</RenderedChange>;
        }} />
    </div>;
  }
  if (proposal.target === 'folder') {
    const previous = before as ResearchFolder | null, current = after as ResearchFolder | null;
    const showFolder = (folder: ResearchFolder, view: ResearchNotebookState, kind: 'remove' | 'add') => {
      const siblings = orderedFolders(view, folder.library, folder.parentId);
      const position = siblings.findIndex(item => item.id === folder.id) + 1;
      return <RenderedChange kind={kind}>
        {source ? <pre>{JSON.stringify(folder, null, 2)}</pre> : <>
          <p>{folder.library === 'foundation' ? t('基础理论') : t('研究记录')} / {reviewFolderName(view, folder.id)}</p>
          {proposal.edit?.action !== 'folder-rename' && <p>{t`同级位置 ${position} / ${siblings.length}`}</p>}
        </>}
      </RenderedChange>;
    };
    const left = previous && showFolder(previous, originalState, 'remove');
    const right = current && showFolder(current, state, 'add');
    const deleted = previous && !current ? previous : null;
    const children = deleted && orderedFolders(originalState, deleted.library, deleted.id);
    const notes = deleted && orderedNotes(originalState, deleted.library, deleted.id);
    const destination = deleted?.parentId && reviewFolderName(state, deleted.parentId);
    return <div className="mewiki-ai-native-review" data-native-review="folder">
      <h1>{proposal.edit ? nativeOperationLabel(proposal.edit.action) : proposal.title}</h1>
      {renderComparison ? renderComparison({ kind: 'page' }, left, right) : <AiReviewPair before={left} after={right} />}
      {children && children.length > 0 && <details>
        <summary>{t`${children.length} 个子目录移至「${destination || t('顶层')}」`}</summary>
        <ul>{children.map(folder => <li key={folder.id}>{folder.name}</li>)}</ul>
      </details>}
      {notes && notes.length > 0 && <details>
        <summary>{t`${notes.length} 篇笔记移至「${destination || t('未归档')}」`}</summary>
        <ul>{notes.map(note => <li key={note.id}>{note.title || t('未命名笔记')}</li>)}</ul>
      </details>}
    </div>;
  }
  if (proposal.target === 'note') {
    const previous = before as ResearchNote | null, current = after as ResearchNote | null;
    if (renderComparison && (!previous || !current)) {
      const page = (note: ResearchNote, viewState: ResearchNotebookState, kind: 'remove' | 'add') => <RenderedChange kind={kind}>
        <h1>{note.title}</h1>
        {!previous && <p>{t('笔记分区')} · {t(noteLibraries.find(item => item.value === getNoteLibrary(note))!.label)}</p>}
        {note.folderId && <p>{t('所属目录')} · {reviewFolderName(viewState, note.folderId)}</p>}
        {!previous && !!note.tags?.length && <p>{t('标签')} · {note.tags.join('、')}</p>}
        <div className="mewiki-ai-review-blocks">{note.blocks.map(block => <div key={block.id} data-review-block-id={block.id}>{renderBlock(block, note, viewState)}</div>)}</div>
      </RenderedChange>;
      return <div className="mewiki-ai-native-review" data-native-review="note">{renderComparison({ kind: 'page' }, previous && page(previous, originalState, 'remove'), current && page(current, state, 'add'))}</div>;
    }
    const metadata = (note: ResearchNote | null) => note ? { ...getResearchNoteMetadata(note), folderId: note.folderId ?? '', frontmatter: note.frontmatter, annotations: note.theory?.annotations, relations: note.theory?.relations } : {};
    return <div className="mewiki-ai-native-review" data-native-review="note"><h1 className={!previous && current ? 'mewiki-ai-review-new-title' : undefined}>{current?.title ?? previous?.title ?? proposal.title}</h1>
      {renderActions?.({ kind: 'page' })}
      <Fields before={metadata(previous)} after={metadata(current)} keys={[...Object.keys(aiNoteFields).filter(key => key !== 'updatedAt' || edits.some(edit => edit.fields.updatedAt !== undefined)), 'annotations', 'relations']} {...fieldProps} />
      <div className="mewiki-ai-review-blocks">{renderBlocks(previous?.blocks ?? [], current?.blocks ?? [], previous, current)}</div>
    </div>;
  }
  const keys = proposal.target === 'symbol' ? Object.keys(aiSymbolFields) : proposal.target === 'term' ? Object.keys(aiTermFields).filter(key => key !== 'aliases' || !(before && 'aliasEntries' in before) && !(after && 'aliasEntries' in after)) : proposal.target === 'literature' ? Object.keys(aiLiteratureFields) : [...Object.keys(aiMapFields), 'relations'];
  return <div className="mewiki-ai-native-review" data-native-review={proposal.target}><h1>{proposal.title}</h1>
    {renderActions?.({ kind: 'page' })}
    <Fields before={record(before) ?? {}} after={record(after) ?? {}} keys={keys} {...fieldProps}
      beforeSymbol={proposal.target === 'symbol' && before ? before as ResearchSymbolEntry : undefined} afterSymbol={proposal.target === 'symbol' && after ? after as ResearchSymbolEntry : undefined} />
  </div>;
}
