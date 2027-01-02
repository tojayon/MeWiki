import type { AiToolContext } from './tools.ts';
import type { AiToolDefinition } from './types.ts';
import { readGraphView } from 'megraph-commands';
import { aiBlockFields, aiFlowStepFields, aiFolderFields, isFolderAction, aiLiteratureFields, aiMapFields, aiNativeEditSchema, aiNoteCreateFields, aiNoteFields, aiObject, aiRelationFields, aiString, aiSymbolFields, aiSymbolSnapshotFields, aiTermFields, validateAiFields, type AiNativeAction } from './nativeSchema.ts';
import { createNativeProposal, type AiNativeProposal } from './nativeProposals.ts';
import { changedDerivationReferences, ensureAiTheoryMaps, nativeFingerprint, runNativeEdit } from './nativeEdits.ts';
import { findResearchBlock, flattenResearchBlocks, getResearchBlockContainer, researchContainerId, type ResearchBlockContainer } from '../domain/researchBlockTree.ts';
import { getResearchNoteMetadata } from '../domain/researchFrontmatter.ts';
import { theoryMapCardBlockIds, type TheoryMapCard, type TheoryMapDocument } from '../domain/researchTheoryMap.ts';
import { readableAiNote } from './readable.ts';
import { isMeWikiManualNote } from '../domain/meWikiManual.ts';
import type { FormulaDerivationReference, ResearchNote, ResearchNotebookBlock } from '../domain/researchNotebook.ts';
import { canManageFolders, noteFolderPath, noteFolderInfo, readableNoteFolders } from './noteFolders.ts';
import { termForSymbol, termReferenceMarkdown, type ResearchTermEntry } from '../domain/researchTerms.ts';
import { aiSymbolConventions, aiSymbolNotation, assertAiProposalSymbolNotation } from './symbolNotation.ts';
import { noteSections } from './noteSections.ts';
import { draftAliasSchema } from './draftReferences.ts';
import { draftInstructions, folderContext, insertionContext } from './draftWorkspace.ts';
import { isAiEditTaskAction } from './editTask.ts';
import { literatureReferencesInMarkdown } from '../domain/researchCitation.ts';
import { citationContext } from './literatureReferences.ts';
import { folderInstructions, formulaExample, literatureReferenceInstructions, noteCreateInstructions, noteEditInstructions, tabInstructions } from './contentCatalog.ts';
import { combineInsertionDraft, insertionReceipt, pendingInsertionOwner } from './insertionDrafts.ts';

export type AiExecutableTool = AiToolDefinition & { execute: (ctx: AiToolContext, args: Record<string, unknown>) => unknown };
function fail(message: string): never { throw new Error(message); }
const id = (value: unknown) => typeof value === 'string' && value.trim() ? value : fail('AI 工具缺少目标 ID。');
export const nativeReadNote = (ctx: AiToolContext, noteId: unknown): ResearchNote => {
  const note = ctx.state.notes.find(note => note.id === noteId);
  if (!note || !ctx.noteIds.has(note.id)) fail('笔记不在本次授权范围内。');
  return note;
};
const fullReadRequired = (ctx: AiToolContext, noteId: unknown): ResearchNote => {
  const note = nativeReadNote(ctx, noteId);
  if (!ctx.readFullNoteIds.has(note.id)) fail('请先完整读取目标笔记的原文、属性和内容块分页。');
  return note;
};
export const cleanAiReadable = (value: unknown): unknown => typeof value === 'string' ? value.replace(/data:[^\s)"'<>]+/gi, '[内联附件已省略]')
  : Array.isArray(value) ? value.map(cleanAiReadable) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, value]) => [key, cleanAiReadable(value)])) : value;
export function budgetAiRead<T>(ctx: AiToolContext, result: T): T {
  const safe = cleanAiReadable(result) as T, length = JSON.stringify(safe).length;
  if (length + ctx.readCharacters > 100000 || length > 60000) fail('本次资料读取已达到上限，请缩小范围或分段读取。');
  ctx.readCharacters += length;
  return safe;
}
export function addReadRange(ranges: [number, number][], start: number, end: number): void {
  ranges.push([start, end]); ranges.sort((a, b) => a[0] - b[0]);
  for (let index = 1; index < ranges.length;) {
    if (ranges[index][0] > ranges[index - 1][1]) { index++; continue; }
    ranges[index - 1][1] = Math.max(ranges[index - 1][1], ranges[index][1]); ranges.splice(index, 1);
  }
}
const blockKey = (noteId: string, blockId: string) => JSON.stringify([noteId, blockId]);
function blockReadRequired(ctx: AiToolContext, note: ResearchNote, blockId: unknown): ResearchNotebookBlock {
  const block = findResearchBlock(note.blocks, id(blockId))?.block ?? fail('目标内容块已不存在。');
  if (!ctx.readBlockIds.has(blockKey(note.id, block.id))) fail('请先完整读取目标内容块再提出修改。删除整个容器时可用 read_block 传 includeDescendants:true，并按 nextOffset 读完。');
  return block;
}
/** Project nested native structures through the same explicit field contract used for edits. */
function project(value: unknown, contract: unknown): unknown {
  if (!contract || typeof contract !== 'object') return undefined;
  const rule = contract as Record<string, unknown>;
  if (Array.isArray(rule.anyOf)) {
    const match = rule.anyOf.find(candidate => {
      const properties = (candidate as { properties?: Record<string, { const?: unknown; enum?: unknown[] }> }).properties;
      return properties && value && typeof value === 'object' && Object.entries(properties).every(([key, item]) => !('const' in item) || (value as Record<string, unknown>)[key] === item.const)
        && (!properties.type?.enum || properties.type.enum.includes((value as Record<string, unknown>).type));
    });
    return match ? project(value, match) : undefined;
  }
  if (Array.isArray(value)) return value.map(item => project(item, rule.items)).filter(item => item !== undefined);
  if (value && typeof value === 'object') {
    if (rule.properties && typeof rule.properties === 'object') return projectAiFields(value, rule.properties as Record<string, unknown>);
    if (rule.additionalProperties && typeof rule.additionalProperties === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, project(item, rule.additionalProperties)]).filter(([, item]) => item !== undefined));
    return undefined;
  }
  return value;
}
export function projectAiFields(value: object, properties: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([key]) => Object.hasOwn(properties, key)).map(([key, item]) => [key, project(item, properties[key])]).filter(([, item]) => item !== undefined));
}
export function nativeBlockLocation(note: ResearchNote, block: ResearchNotebookBlock, includeChildren = true) {
  const location = findResearchBlock(note.blocks, block.id)!;
  return { id: block.id, type: block.type, editableText: ['paragraph', 'heading', 'markdown'].includes(block.type),
    path: location.path.map(container => {
      const parent = findResearchBlock(note.blocks, researchContainerId(container))?.block;
      const title = 'calloutBlockId' in container && parent?.type === 'callout' ? parent.title
        : 'exampleBlockId' in container && parent?.type === 'examples' ? parent.tabs.find(tab => tab.id === container.tabId)?.title : undefined;
      return { ...container, title: (title ?? '').slice(0, 1000) };
    }),
    operations: ['block-update', 'block-delete', 'block-move', ...(block.type === 'flow' ? ['flow-step-update'] : []), ...(block.type === 'examples' ? ['tab-insert', 'tab-update', 'tab-delete', 'tab-move'] : [])],
    ...(block.type === 'examples' ? { tabCount: block.tabs.length, ...(includeChildren ? { tabs: block.tabs.map(tab => ({ id: tab.id, title: tab.title, blockIds: tab.blocks.map(child => child.id) })) } : {}) } : {}),
    ...(block.type === 'callout' ? { childCount: block.blocks?.length ?? 0, ...(includeChildren ? { childBlockIds: block.blocks?.map(child => child.id) ?? [] } : {}) } : {}),
  };
}
function blockFields(block: ResearchNotebookBlock) {
  if (block.type === 'diagram' && block.mode === 'megraph') return {
    title: block.title, section: block.section, mode: block.mode, graphView: block.graph && readGraphView(block.graph),
  };
  if (block.type === 'external') return { title: block.title, summary: block.summary, note: block.note };
  if (block.type === 'evidence') return { runTitle: block.runTitle, time: block.time, eventLabel: block.eventLabel, note: block.note };
  return projectAiFields(block, aiBlockFields[block.type]);
}
function knownAssets(ctx: AiToolContext): Set<string> {
  const result = new Set<string>();
  const textAssets = (value: unknown): void => {
    if (typeof value === 'string') for (const match of value.matchAll(/webbench-asset:([a-f0-9]{64})\b/g)) result.add(match[1]);
    else if (Array.isArray(value)) value.forEach(textAssets);
    else if (value && typeof value === 'object') Object.values(value).forEach(textAssets);
  };
  for (const note of ctx.state.notes.filter(note => ctx.noteIds.has(note.id))) for (const block of flattenResearchBlocks(note.blocks)) {
    textAssets(blockFields(block));
    const sources = block.type === 'media' ? [block.source, block.illustratorOriginal, block.poster] : block.type === 'citation' ? [block.pdf] : block.type === 'dataset' ? [block.source] : [];
    for (const source of sources) if (source?.type === 'asset' && /^[a-f0-9]{64}$/.test(source.assetId)) result.add(source.assetId);
  }
  return result;
}
function dictionaryReadRequired(ctx: AiToolContext, kind: 'symbol' | 'term', entryId: unknown): void {
  const target = id(entryId), entries = kind === 'symbol' ? ctx.state.symbols : ctx.state.terms;
  if (!entries?.some(entry => entry.id === target)) fail('目标词条已不存在。');
  if (!ctx.readDictionaryIds.has(`${kind}:${target}`)) fail('请先完整读取目标词条再提出修改或引用。');
}
function referenceReadRequired(ctx: AiToolContext, reference: unknown): void {
  if (!reference || typeof reference !== 'object') fail('引用目标无效。');
  const ref = reference as { noteId?: unknown; blockId?: unknown };
  const note = fullReadRequired(ctx, ref.noteId);
  if (ref.blockId !== undefined) blockReadRequired(ctx, note, ref.blockId);
}
function mapCardReadRequired(ctx: AiToolContext, card: TheoryMapCard): void {
  if (card.type === 'symbol') return dictionaryReadRequired(ctx, 'symbol', card.symbolId);
  if (card.type === 'term') return dictionaryReadRequired(ctx, 'term', card.termId);
  const note = fullReadRequired(ctx, card.noteId);
  if (card.type === 'line') for (const blockId of new Set([card.blockId, ...theoryMapCardBlockIds(card)]))
    blockReadRequired(ctx, note, blockId);
}
function mapCardReadable(ctx: AiToolContext, card: TheoryMapCard): boolean {
  if (card.type === 'symbol') return ctx.readDictionaryIds.has(`symbol:${card.symbolId}`);
  if (card.type === 'term') return ctx.readDictionaryIds.has(`term:${card.termId}`);
  return ctx.noteIds.has(card.noteId) && ctx.readFullNoteIds.has(card.noteId) &&
    (card.type !== 'line' || [card.blockId, ...theoryMapCardBlockIds(card)].every(blockId => ctx.readBlockIds.has(blockKey(card.noteId, blockId))));
}
function nodeReference(value: unknown): { noteId: string; blockId?: string } | null {
  if (typeof value !== 'string') return null;
  try {
    const parts: unknown = JSON.parse(value);
    return Array.isArray(parts) && parts.length === 2 && typeof parts[0] === 'string' && (parts[1] === null || typeof parts[1] === 'string')
      ? { noteId: parts[0], ...(typeof parts[1] === 'string' ? { blockId: parts[1] } : {}) } : null;
  } catch { return null; }
}
function requireKnownResources(ctx: AiToolContext, fields: Record<string, unknown>, args: Record<string, unknown> = {}): void {
  const allowed = knownAssets(ctx);
  const scanAssets = (value: unknown): void => {
    if (typeof value === 'string') {
      if (/data:/i.test(value)) fail('AI 不接受内联附件原件，请使用已有附件引用。');
      for (const match of value.matchAll(/webbench-asset:([a-f0-9]{64})\b/g)) if (!allowed.has(match[1])) fail('只能引用本次授权资料中已有的附件。');
      return;
    }
    if (Array.isArray(value)) { value.forEach(scanAssets); return; }
    if (!value || typeof value !== 'object') return;
    const record = value as Record<string, unknown>;
    if (record.type === 'asset' && (typeof record.assetId !== 'string' || !allowed.has(record.assetId))) fail('只能引用本次授权资料中已有的附件。');
    Object.values(record).forEach(scanAssets);
  };
  scanAssets(fields);
  if (args.action === 'tab-insert' || args.action === 'tab-update') scanAssets(args.title);
  for (const key of ['basisNoteIds', 'noteIds']) if (Array.isArray(fields[key])) fields[key].forEach(noteId => fullReadRequired(ctx, noteId));
  if (fields.sourceNoteId !== undefined) {
    const note = fullReadRequired(ctx, fields.sourceNoteId);
    if (Array.isArray(fields.blockIds)) fields.blockIds.forEach(blockId => blockReadRequired(ctx, note, blockId));
  }
  for (const key of ['parts', 'outputs']) if (Array.isArray(fields[key])) for (const item of fields[key]) {
    if (item && typeof item === 'object' && typeof item.entryId === 'string') dictionaryReadRequired(ctx, 'symbol', item.entryId);
    if (item?.source) {
      const source = item.source as { noteId?: unknown; formulaId?: unknown };
      blockReadRequired(ctx, fullReadRequired(ctx, source.noteId), source.formulaId);
    }
  }
  for (const key of ['source', 'target']) if (fields[key] && typeof fields[key] === 'object' && 'noteId' in fields[key]) referenceReadRequired(ctx, fields[key]);
  if (Array.isArray(fields.annotations)) for (const item of fields.annotations) referenceReadRequired(ctx, item.ref);
  const suppliedCards = Array.isArray(fields.cards) ? fields.cards as TheoryMapCard[] : undefined;
  suppliedCards?.forEach(card => mapCardReadRequired(ctx, card));
  if (fields.view && typeof fields.view === 'object') {
    const view = fields.view as { expandedNoteIds?: unknown[]; selectedNodeId?: unknown; layout?: { positions?: object } };
    view.expandedNoteIds?.forEach(noteId => fullReadRequired(ctx, noteId));
    const map = args.mapId === undefined ? undefined : ensureAiTheoryMaps(ctx.state).theoryMaps!.documents.find(item => item.id === args.mapId);
    const readNode = (key: unknown) => {
      const ref = nodeReference(key);
      if (ref) return referenceReadRequired(ctx, ref);
      if (typeof key === 'string' && key.startsWith('map-card:')) {
        const cardId = key.slice('map-card:'.length);
        const card = (suppliedCards ?? map?.cards ?? []).find(item => item.id === cardId);
        if (!card) fail('地图卡片标识无效。');
        return mapCardReadRequired(ctx, card);
      }
      fail('地图节点标识无效。');
    };
    if (view.selectedNodeId) readNode(view.selectedNodeId);
    if (view.layout?.positions) Object.keys(view.layout.positions).forEach(readNode);
  }
}

const actionKeys: Record<AiNativeAction, string[]> = {
  'folder-create': ['fields'], 'folder-rename': ['folderId', 'fields'],
  'folder-move': ['folderId', 'fields'], 'folder-delete': ['folderId'],
  'note-create': ['fields'], 'note-update': ['noteId', 'fields'], 'note-delete': ['noteId'],
  'block-insert': ['noteId', 'blockType', 'fields', 'container', 'beforeBlockId'],
  'block-update': ['noteId', 'blockId', 'fields'], 'block-delete': ['noteId', 'blockId'],
  'flow-step-update': ['noteId', 'blockId', 'stepId', 'fields'],
  'block-move': ['noteId', 'blockId', 'container', 'beforeBlockId'],
  'tab-insert': ['noteId', 'blockId', 'title', 'beforeTabId'], 'tab-update': ['noteId', 'blockId', 'tabId', 'title'],
  'tab-delete': ['noteId', 'blockId', 'tabId'], 'tab-move': ['noteId', 'blockId', 'tabId', 'beforeTabId'],
  'symbol-save': ['entryId', 'fields'], 'symbol-delete': ['entryId'], 'term-save': ['entryId', 'fields'], 'term-delete': ['entryId'],
  'literature-save': ['entryId', 'fields'], 'literature-delete': ['entryId'],
  'map-create': ['fields'], 'map-update': ['mapId', 'fields'], 'map-delete': ['mapId'],
  'relation-save': ['noteId', 'mapId', 'relationId', 'fields'], 'relation-delete': ['noteId', 'mapId', 'relationId'],
};
function nativeEditContract(action: AiNativeAction, blockType?: unknown) {
  let fields: Record<string, unknown> = {};
  if (action === 'block-insert' || action === 'block-update') {
    if (typeof blockType !== 'string' || !Object.hasOwn(aiBlockFields, blockType)) fail('读取内容块字段契约时必须指定有效的 blockType 内容类型。');
    fields = aiBlockFields[blockType as keyof typeof aiBlockFields];
    if (blockType === 'diagram' && action === 'block-update')
      fields = { ...fields, mode: { type: 'string', enum: ['mermaid', 'drawing'] } };
  } else if (action === 'flow-step-update') fields = aiFlowStepFields;
  else if (isFolderAction(action)) fields = aiFolderFields[action];
  else if (action === 'note-create') fields = aiNoteCreateFields;
  else if (action === 'note-update') fields = aiNoteFields;
  else if (action === 'symbol-save') fields = aiSymbolFields;
  else if (action === 'term-save') fields = aiTermFields;
  else if (action === 'literature-save') fields = aiLiteratureFields;
  else if (action === 'map-create' || action === 'map-update') fields = aiMapFields;
  else if (action === 'relation-save') fields = aiRelationFields;
  const fieldRequired = action === 'folder-create' || action === 'folder-rename' ? ['name'] : action === 'folder-move' ? ['parentId']
    : action === 'note-create' ? ['title'] : action === 'map-create' ? ['noteIds'] : action === 'relation-save' ? ['source', 'target', 'kind', 'description'] : [];
  const requiresFields = fieldRequired.length > 0 || ['note-update', 'block-update', 'literature-save', 'symbol-save', 'term-save'].includes(action);
  const fieldSchema = aiObject(fields, fieldRequired);
  const base = aiNativeEditSchema.properties as Record<string, unknown>;
  const properties = { action: { const: action }, ...Object.fromEntries(actionKeys[action].map(key => [key, key === 'fields' ? fieldSchema : base[key]])) };
  const required = ['action'];
  if (action.startsWith('folder-') && action !== 'folder-create') required.push('folderId');
  if (action === 'flow-step-update') required.push('noteId', 'blockId', 'stepId', 'fields');
  if (action === 'note-update' || action === 'note-delete' || action.startsWith('block-') || action.startsWith('tab-')) required.push('noteId');
  if ((action.startsWith('block-') && action !== 'block-insert') || action.startsWith('tab-')) required.push('blockId');
  if (action === 'block-insert') required.push('blockType');
  if (action.startsWith('tab-') && action !== 'tab-insert') required.push('tabId');
  if (action === 'tab-update') required.push('title');
  if (action === 'symbol-delete' || action === 'term-delete') required.push('entryId');
  if (action === 'literature-delete') required.push('entryId');
  if (action === 'map-update' || action === 'map-delete') required.push('mapId');
  if (action === 'relation-delete') required.push('relationId');
  if (requiresFields) required.push('fields');
  return { parameters: aiObject(properties, required), fields: fieldSchema };
}
function mapNoteIds(ctx: AiToolContext, doc: TheoryMapDocument): Set<string> {
  const ids = new Set(doc.kind === 'global' ? ctx.state.notes.filter(note => !isMeWikiManualNote(note)).map(note => note.id) : doc.noteIds);
  for (const item of doc.annotations) ids.add(item.ref.noteId);
  for (const item of doc.relations) { ids.add(item.source.noteId); ids.add(item.target.noteId); }
  for (const card of doc.cards ?? []) if ('noteId' in card) ids.add(card.noteId);
  doc.view.expandedNoteIds.forEach(noteId => ids.add(noteId));
  const selected = nodeReference(doc.view.selectedNodeId); if (selected) ids.add(selected.noteId);
  for (const key of Object.keys(doc.view.layout.positions)) { const ref = nodeReference(key); if (ref) ids.add(ref.noteId); }
  return ids;
}

/** Shared by completed tool calls and streaming previews; authorization never grants reads or writes. */
export function assertNativeEditAccess(ctx: AiToolContext, args: Record<string, unknown>): void {
  validateAiFields(args, aiNativeEditSchema.properties, ['action']);
  const action = args.action as AiNativeAction;
  if (ctx.editTask && (args.noteId !== ctx.editTask.noteId || !isAiEditTaskAction(action))) fail('长笔记编辑只允许提出当前笔记的修改。');
  const note = action === 'note-update' || action === 'note-delete' || action.startsWith('block-') || action.startsWith('tab-') || args.noteId !== undefined ? nativeReadNote(ctx, args.noteId) : undefined;
  if (note && isMeWikiManualNote(note)) fail('应用手册为只读内容，请复制为个人笔记后编辑。');
  const current = action === 'block-update' && note ? findResearchBlock(note.blocks, id(args.blockId))?.block : undefined;
  const contract = nativeEditContract(action, args.blockType ?? current?.type);
  validateAiFields(args, contract.parameters.properties, contract.parameters.required);
  const fields = (args.fields ?? {}) as Record<string, unknown>;
  if (action.startsWith('folder-')) {
    if (!canManageFolders(ctx)) fail('管理目录需要整库授权。');
    for (const key of [args.folderId, fields.parentId, fields.beforeFolderId]) {
      if (typeof key !== 'string' || !key || ctx.readFolderIds.has(key)) continue;
      if (![...ctx.pendingEditProposals, ...ctx.proposals].some(p => p.kind === 'native' && p.libraryId === ctx.libraryId &&
          p.edit.action === 'folder-create' && p.targetId === key))
        fail('请先用 list_notes 传 foldersOnly:true 读取目标目录、父目录和排序参照目录。');
    }
  }
  if (action === 'flow-step-update') {
    const block = blockReadRequired(ctx, note!, args.blockId);
    if (block.type !== 'flow' || !block.steps.some(step => step.id === args.stepId)) fail('目标流程步骤已不存在。');
  }
  if (action === 'note-update' || action === 'note-delete') fullReadRequired(ctx, note!.id);
  if ((action === 'note-create' || action === 'note-update') && typeof fields.folderId === 'string' && fields.folderId &&
      !readableNoteFolders(ctx).has(fields.folderId)) fail('目标目录不存在或不在本次授权范围内。');
  if (action.startsWith('block-') || action.startsWith('tab-')) {
    const block = action === 'block-insert' ? undefined : blockReadRequired(ctx, note!, args.blockId);
    if (action === 'block-insert' && ['external', 'evidence'].includes(args.blockType as string)) fail('外部来源内容由用户通过对应插件插入。');
    if (action === 'block-insert' || action === 'block-move') {
      const container = args.container as ResearchBlockContainer | undefined;
      if (container) {
        blockReadRequired(ctx, note!, researchContainerId(container));
      } else if (action === 'block-move' || !ctx.sectionAnchors.get(note!.id)?.has(typeof args.beforeBlockId === 'string' ? args.beforeBlockId : null)) fullReadRequired(ctx, note!.id);
      const siblings = getResearchBlockContainer(note!.blocks, container) ?? fail('目标内容容器无效。');
      if (args.beforeBlockId !== undefined && !siblings.some(item => item.id === args.beforeBlockId)) fail('排序目标不在指定容器中。');
      if (args.beforeBlockId !== undefined) blockReadRequired(ctx, note!, args.beforeBlockId);
    }
    if (action.startsWith('tab-')) {
      if (block?.type !== 'examples') fail('目标内容不是标签页容器。');
      const tab = block.tabs.find(tab => tab.id === args.tabId);
      if (action !== 'tab-insert' && !tab) fail('目标标签页已不存在。');
      if (args.beforeTabId !== undefined && !block.tabs.some(tab => tab.id === args.beforeTabId)) fail('排序目标不在此标签页容器中。');
      if (action === 'tab-delete') for (const child of flattenResearchBlocks(tab!.blocks)) blockReadRequired(ctx, note!, child.id);
    }
    if (action === 'block-delete' && block) for (const child of flattenResearchBlocks([block]).slice(1)) blockReadRequired(ctx, note!, child.id);
    if (current?.type === 'noteEmbed' && fields.blockIds && !fields.sourceNoteId) requireKnownResources(ctx, { sourceNoteId: current.sourceNoteId, blockIds: fields.blockIds });
    if (Array.isArray(fields.derivationReferences)) {
      for (const reference of changedDerivationReferences(current, fields.derivationReferences as FormulaDerivationReference[])) {
        const source = fullReadRequired(ctx, reference.sourceNoteId);
        for (const blockId of reference.blockIds) blockReadRequired(ctx, source, blockId);
      }
    }
  }
  if (action.startsWith('symbol-') || action.startsWith('term-')) {
    if (args.entryId !== undefined) dictionaryReadRequired(ctx, action.startsWith('symbol-') ? 'symbol' : 'term', args.entryId);
  }
  if (action.startsWith('literature-') && args.entryId !== undefined) {
    const entryId = id(args.entryId);
    if (!ctx.state.literature?.some(entry => entry.id === entryId)) fail('目标文献已不存在。');
    if (!ctx.readLiteratureIds.has(entryId)) fail('请先用 read_literature_entry 完整读取目标文献。');
  }
  if (action === 'term-save') {
    const symbolId = fields.symbolId ?? ((fields.symbolBindings || fields.symbolMatch) && ctx.state.terms?.find(term => term.id === args.entryId)?.symbolId);
    if (typeof symbolId === 'string' && symbolId) dictionaryReadRequired(ctx, 'symbol', symbolId);
  }
  if (args.mapId !== undefined) {
    const doc = ensureAiTheoryMaps(ctx.state).theoryMaps!.documents.find(doc => doc.id === args.mapId) ?? fail('目标理论地图已不存在。');
    const members = mapNoteIds(ctx, doc);
    for (const noteId of members) nativeReadNote(ctx, noteId);
    if (!ctx.readMapIds.has(doc.id)) fail('请先完整读取目标理论地图再提出修改。');
    for (const noteId of members) fullReadRequired(ctx, noteId);
  }
  if (action === 'map-create' && !Array.isArray(fields.noteIds)) fail('新建地图必须明确指定 noteIds，且先完整读取这些笔记。');
  if (action.startsWith('relation-') && args.noteId !== undefined) {
    const target = fullReadRequired(ctx, args.noteId);
    const relation = target.theory?.relations.find(relation => relation.id === args.relationId);
    if (relation) { referenceReadRequired(ctx, relation.source); referenceReadRequired(ctx, relation.target); }
  }
  requireKnownResources(ctx, fields, args);
}

/** Convert a complete replacement of existing card fields to independently reviewable proposals. */
function separateFlowSteps(ctx: AiToolContext, proposal: AiNativeProposal): AiNativeProposal[] {
  const { edit, before } = proposal;
  if (edit.action !== 'block-update' || !Array.isArray(edit.fields.steps) || !before || !('blocks' in before)) return [proposal];
  const original = findResearchBlock(before.blocks, edit.blockId!)?.block;
  if (original?.type !== 'flow') return [proposal];
  const nextNote = runNativeEdit(ctx.state, edit).notes.find(note => note.id === edit.noteId)!;
  const next = findResearchBlock(nextNote.blocks, original.id)?.block;
  if (next?.type !== 'flow' || next.steps.length !== original.steps.length) return [proposal];
  const keys = Object.keys(aiFlowStepFields) as (keyof typeof aiFlowStepFields)[];
  const geometry = (step: typeof original.steps[number]) => {
    const { title: _title, text: _text, number: _number, appearance: _appearance, ...rest } = step;
    return nativeFingerprint(rest);
  };
  const requests: Record<string, unknown>[] = [];
  for (const [index, step] of original.steps.entries()) {
    const updated = next.steps[index];
    if (geometry(step) !== geometry(updated) || step.appearance && !updated.appearance) return [proposal];
    const fields = Object.fromEntries(keys.filter(key => nativeFingerprint(step[key]) !== nativeFingerprint(updated[key]))
      .map(key => [key, updated[key] ?? '']));
    if (Object.keys(fields).length) requests.push({ action: 'flow-step-update', noteId: edit.noteId, blockId: original.id, stepId: step.id, fields });
  }
  if (!requests.length) return [proposal];
  const { steps: _steps, ...fields } = edit.fields;
  if (nativeFingerprint(original) !== nativeFingerprint({ ...next, steps: original.steps })) {
    requests.push({ action: 'block-update', noteId: edit.noteId, blockId: original.id, fields });
  }
  if (ctx.proposals.length + requests.length > (ctx.nativeProposalLimit ?? 20)) fail('本次建议数量已达到上限。');
  return requests.map(input => createNativeProposal(ctx.state, ctx.libraryId, input));
}

/** An unapproved symbol can only be used as a link by a term in this same batch. */
function linkedSymbolContext(ctx: AiToolContext, args: Record<string, unknown>): AiToolContext {
  const id = (args.fields as Record<string, unknown> | undefined)?.symbolId;
  if (typeof id !== 'string' || !id) return ctx;
  const pending = ctx.proposals.find(p => p.kind === 'native' && p.libraryId === ctx.libraryId &&
    p.target === 'symbol' && p.targetId === id && (p.before === null || p.edit.action === 'symbol-delete'));
  if (!pending || pending.kind !== 'native') return ctx;
  if (pending.edit.action === 'symbol-delete') fail('该符号已暂存删除建议，请先核对关联。');
  if (pending.edit.action !== 'symbol-save' || pending.edit.generatedId !== id) return ctx;
  return { ...ctx, state: runNativeEdit(ctx.state, pending.edit),
    readDictionaryIds: new Set(ctx.readDictionaryIds).add('symbol:' + id) };
}

function readAiTerm(ctx: AiToolContext, term: ResearchTermEntry) {
  const symbol = term.symbolId && ctx.state.symbols.find(entry => entry.id === term.symbolId);
  return {
    ...projectAiFields(term, aiTermFields),
    referenceMarkdown: termReferenceMarkdown(term),
    ...(symbol ? {
      linkedSymbol: { id: symbol.id, name: symbol.name, resolved: aiSymbolNotation(symbol, term.symbolBindings) },
      referenceWithSymbolMarkdown: termReferenceMarkdown(term, { form: 'name', symbolId: symbol.id }),
    } : {}),
  };
}

export const readAiNoteSections: AiExecutableTool = {
  name: 'read_note_sections',
  description: '先读取笔记的大纲，再按 sectionId 读取该章节直属内容块和原生字段。根据标签页和 Callout 返回的子块 ID 用 read_block 读取子块。sectionId=null 读取开头正文。用 nextOffset 翻页，子章节单独读。draft=true 查看当前编辑任务的待审草稿。',
  parameters: aiObject({ noteId: aiString, sectionId: { anyOf: [aiString, { type: 'null' }] }, offset: { type: 'integer', minimum: 0 }, draft: { type: 'boolean' } }, ['noteId']),
  execute: (ctx, args) => {
    const note = nativeReadNote(ctx, args.noteId);
    const draftStatus = { draft: !!args.draft, ...noteFolderInfo(readableNoteFolders(ctx), note) };
    const sections = noteSections(note);
    const offset = typeof args.offset === 'number' ? args.offset : 0;
    if (args.sectionId === undefined) {
      if (offset > sections.length) fail('章节分页位置无效。');
      const page = sections.slice(offset, offset + 100);
      const result = budgetAiRead(ctx, { noteId: note.id, title: note.title, ...draftStatus,
        sections: page.map(({ id, title, level, parentId, blocks }) => ({ id, title, level, parentId, blockCount: blocks.length })),
        nextOffset: offset + page.length < sections.length ? offset + page.length : null });
      ctx.sourceIds.add(note.id);
      return result;
    }
    const section = sections.find(item => item.id === args.sectionId);
    if (!section) return fail('目标章节已不存在。');
    if (offset > section.blocks.length) return fail('章节分页位置无效。');
    const page: { id: string; type: string; fields: unknown; tabs?: unknown; childBlockIds?: string[]; readBlockRequired: boolean }[] = [];
    let size = 0;
    for (const block of section.blocks.slice(offset, offset + 12)) {
      const tabs = block.type === 'examples' ? block.tabs.map(tab => ({ id: tab.id, title: tab.title, blockIds: tab.blocks.map(child => child.id) })) : undefined;
      const childBlockIds = block.type === 'callout' ? block.blocks?.map(child => child.id) ?? [] : undefined;
      let entry: typeof page[number] = { id: block.id, type: block.type, fields: blockFields(block), ...(tabs ? { tabs } : {}),
        ...(childBlockIds ? { childBlockIds } : {}), readBlockRequired: false };
      let length = JSON.stringify(entry).length;
      if (length > 16000) {
        entry = { id: block.id, type: block.type, fields: {}, readBlockRequired: true };
        length = JSON.stringify(entry).length;
      }
      if (size + length > 20000) break;
      size += length; page.push(entry);
    }
    const end = offset + page.length;
    const shown = section.blocks.slice(offset, end).filter((_, index) => !page[index]?.readBlockRequired && page[index]?.type !== 'examples')
      .map(block => block.type === 'callout' ? { ...block, blocks: undefined } : block);
    const readable = readableAiNote({ ...note, title: '', blocks: shown }, [], ctx.state.symbols, ctx.state.literature);
    const result = budgetAiRead(ctx, { noteId: note.id, sectionId: section.id, title: section.title, ...draftStatus, blocks: page, symbolConventions: aiSymbolConventions(readable, ctx.state.symbols),
      nextOffset: end < section.blocks.length ? end : null });
    ctx.sourceIds.add(note.id);
    if (!args.draft) {
      const anchors = ctx.sectionAnchors.get(note.id) ?? new Set<string | null>();
      for (const entry of page) {
        if (entry.readBlockRequired) continue;
        ctx.readBlockIds.add(blockKey(note.id, entry.id));
        anchors.add(entry.id);
      }
      if (end === section.blocks.length && section === sections.at(-1) && (!section.blocks.length || anchors.has(section.blocks.at(-1)!.id))) anchors.add(null);
      ctx.sectionAnchors.set(note.id, anchors);
      if (ctx.editTask?.noteId === note.id) ctx.sectionReads.add(section.id);
    }
    return result;
  },
};

export function aiSectionWasRead(ctx: AiToolContext, noteId: string, rootBlocks: ResearchNotebookBlock[]): boolean {
  return flattenResearchBlocks(rootBlocks).every(block => ctx.readBlockIds.has(blockKey(noteId, block.id)));
}

export const nativeAiTools: AiExecutableTool[] = [
  { name: 'get_edit_schema', description: '读取原生操作的精确字段契约。action 指定操作，内容块更新/插入还应传 blockType。fields 只接受返回的属性；省略属性保留原值，数组整体替换，空字符串清除可选文字。', parameters: aiObject({ action: aiNativeEditSchema.properties.action, blockType: aiNativeEditSchema.properties.blockType }, ['action']), execute: (_ctx, args) => {
    const action = id(args.action) as AiNativeAction;
    const canCite = action === 'note-create' || action === 'literature-save' || (action === 'block-insert' || action === 'block-update') &&
      ['paragraph', 'markdown', 'callout', 'list', 'formula', 'citation'].includes(String(args.blockType));
    const contract = nativeEditContract(action, args.blockType);
    if (action === 'note-create' || action === 'block-insert') Object.assign(contract.parameters.properties, { alias: draftAliasSchema });
    if (action === 'block-insert' || action === 'block-update') {
      const refs = { type: 'array', minItems: 1, items: draftAliasSchema, description: '使用同一来源笔记的内容块别名，代替 sourceNoteId 和 blockIds。' };
      // The saved schema remains strict. These shortcuts are resolved before validating native fields.
      if (args.blockType === 'noteEmbed') contract.fields.properties = { ...contract.fields.properties, refs };
      if (args.blockType === 'formula') {
        const original = aiBlockFields.formula.derivationReferences;
        const byAlias = aiObject({ title: aiString, refs }, ['title', 'refs']);
        contract.fields.properties = { ...contract.fields.properties,
          derivationReferences: { ...original, items: { anyOf: [original.items, byAlias] } } };
      }
    }
    return { action, ...contract,
      ...(args.blockType === 'diagram' && (action === 'block-insert' || action === 'block-update') ? {
        megraph: '新建时设 mode 为 megraph。已有白板先 read_block 查看 fields.graphView，更新只传 graphPatch、title 或 section，不传 mode、graphView、graph、code、strokes。其它模式不能转为白板。编号取自可见图，新编号自行指定。edit 为 geometry 的卡片只能改 x、y、width、height 和接线，none 不可编辑。',
        graphPatchExample: { addNodes: [{ id: 's', label: '采样 s', x: 0, y: 0 }, { id: 'a', label: '采纳 aₙ', x: 350, y: 0 }],
          addEdges: [{ id: 'age', source: 's', target: 'a', label: '采纳包龄', dashed: true, from: 'top', to: 'top', route: 'step' }] },
      } : {}),
      ...(['note-create', 'block-insert', 'block-update'].includes(action) ? { draftReferences: draftInstructions } : {}),
      ...(args.blockType === 'formula' && (action === 'block-insert' || action === 'block-update') ? { formulaExample } : {}),
      ...(canCite ? { literatureReferences: literatureReferenceInstructions } : {}), notes: action.startsWith('folder-') ? folderInstructions : action === 'note-create' ? noteCreateInstructions : noteEditInstructions + '稳定 ID 由读取结果提供。' + tabInstructions + 'Callout 子块单独读取和编辑，插入或移入时用 container: {calloutBlockId} 指定提示块。修改已有流程卡的标题、编号、正文或样式时，每张卡使用一次 flow-step-update，stepId 取自 read_block 的 steps。增删步骤、调整布局或连线用 block-update。符号槽位使用 x1/x2/x3。新标签页及新词条子项 ID 可省略，由程序生成。' };
  } },
  { name: 'read_block', description: '读取授权笔记中一个内容块的完整可编辑字段、容器路径、子块 ID 和操作列表。修改时保留 fields 内的 mewiki-cite 链接源码。段落的 literatureReferences 提供已有角标在 fields.text 中的起止位置和 items。不要将 readable 的编号写回。修改、删除或移动前先读取。删除容器前传 includeDescendants:true 一并读取全部后代。超大内容返回 blockJson 片段，保持原参数，按 nextOffset 传 offset 读到末尾，拼接后解析。不读取附件原件和插件私有数据。', parameters: aiObject({ noteId: aiString, blockId: aiString, includeDescendants: { type: 'boolean' }, offset: { type: 'integer', minimum: 0 } }, ['noteId', 'blockId']), execute: (ctx, args) => {
    const note = nativeReadNote(ctx, args.noteId), block = findResearchBlock(note.blocks, id(args.blockId))?.block ?? fail('目标内容块已不存在。');
    const readable = readableAiNote({ ...note, title: '', blocks: [block] }, ctx.state.notes.filter(item => ctx.noteIds.has(item.id)), ctx.state.symbols, ctx.state.literature).slice(0, 12000);
    const fields = blockFields(block);
    const literatureReferences = 'text' in fields && typeof fields.text === 'string' ? literatureReferencesInMarkdown(fields.text) : [];
    const blocks = args.includeDescendants ? flattenResearchBlocks([block]) : [block];
    const projection = { noteId: note.id, ...nativeBlockLocation(note, block), fields,
      ...(args.includeDescendants ? { descendants: blocks.slice(1).map(child => ({
        ...nativeBlockLocation(note, child), fields: blockFields(child),
      })) } : {}),
      ...(literatureReferences.length ? { literatureReferences } : {}),
      readable, symbolConventions: aiSymbolConventions(readable, ctx.state.symbols) };
    const offset = typeof args.offset === 'number' ? args.offset : 0;
    const json = JSON.stringify(cleanAiReadable(projection));
    if (offset >= json.length) fail('内容块分页位置无效。');
    if (json.length > 60000 || offset > 0) {
      const end = Math.min(offset + 24000, json.length);
      const result = budgetAiRead(ctx, { noteId: note.id, id: block.id, type: block.type, offset,
        nextOffset: end < json.length ? end : null, blockJson: json.slice(offset, end), characters: json.length });
      const key = JSON.stringify([note.id, block.id, !!args.includeDescendants]);
      const ranges = ctx.blockReadRanges.get(key) ?? [];
      addReadRange(ranges, offset, end);
      ctx.blockReadRanges.set(key, ranges);
      ctx.sourceIds.add(note.id);
      if (ranges[0][0] === 0 && ranges[0][1] === json.length)
        for (const item of blocks) ctx.readBlockIds.add(blockKey(note.id, item.id));
      return result;
    }
    const result = budgetAiRead(ctx, projection);
    for (const item of blocks) ctx.readBlockIds.add(blockKey(note.id, item.id));
    ctx.sourceIds.add(note.id);
    return result;
  } },
  { name: 'read_dictionary_entry', description: '读取完整符号或术语字段及稳定 ID。符号的 entry.resolved.markdown 和术语的 entry.referenceMarkdown 可直接插入正文或公式解释说明。术语有可用关联符号时还返回 entry.linkedSymbol 和组合引用 entry.referenceWithSymbolMarkdown；符号的 entry.linkedTerms 列出各角标关联的术语，entry.linkedTerm 提供默认实例的术语定义摘要。修改/删除已有词条前必须逐个读取。', parameters: aiObject({ kind: { type: 'string', enum: ['symbol', 'term'] }, entryId: aiString }, ['kind', 'entryId']), execute: (ctx, args) => {
    if (args.kind !== 'symbol' && args.kind !== 'term') fail('词条类型无效。');
    const entryId = id(args.entryId);
    const symbol = args.kind === 'symbol' ? ctx.state.symbols.find(item => item.id === entryId) : undefined;
    const term = args.kind === 'term' ? ctx.state.terms?.find(item => item.id === entryId) : undefined;
    const linkedTerm = symbol && termForSymbol(ctx.state.terms, entryId, aiSymbolNotation(symbol).bindings);
    const variants = symbol ? ctx.state.terms?.filter(item => item.symbolId === entryId) ?? [] : [];
    const fields = symbol
      ? { ...projectAiFields(symbol, aiSymbolSnapshotFields), resolved: aiSymbolNotation(symbol),
        ...(variants.length ? { linkedTerms: variants.slice(0, 50).map(item => ({
          id: item.id, name: item.name, symbolBindings: item.symbolBindings, symbolMatch: item.symbolMatch,
          resolved: aiSymbolNotation(symbol, item.symbolBindings), referenceMarkdown: termReferenceMarkdown(item),
        })), linkedTermCount: variants.length } : {}),
        ...(linkedTerm ? { linkedTerm: { id: linkedTerm.id, name: linkedTerm.name, meaning: linkedTerm.meaning.slice(0, 3000), referenceMarkdown: termReferenceMarkdown(linkedTerm) } } : {}) }
      : term ? readAiTerm(ctx, term)
        : fail('目标词条已不存在。');
    const result = budgetAiRead(ctx, { kind: args.kind, entry: { id: entryId, ...fields } });
    ctx.readDictionaryIds.add(`${args.kind}:${entryId}`);
    return result;
  } },
  { name: 'read_theory_maps', description: '浏览理论地图，或传 mapId 读取一张地图。列表用 offset 分页。卡片需要先读取来源笔记、所选内容块或词典条目。只有完整范围均获授权并读取原文后才能修改地图，全局地图要求全库范围。', parameters: aiObject({ mapId: aiString, offset: { type: 'integer', minimum: 0 } }), execute: (ctx, args) => {
    const documents = ensureAiTheoryMaps(ctx.state).theoryMaps!.documents;
    const fullScope = ctx.state.notes.every(note => isMeWikiManualNote(note) || ctx.noteIds.has(note.id));
    const readableMap = (doc: TheoryMapDocument) => fullScope || !!ctx.support?.references.some(reference => reference.kind === 'map' && reference.id === doc.id) || [...mapNoteIds(ctx, doc)].some(noteId => ctx.noteIds.has(noteId));
    const scoped = (doc: typeof documents[number]) => {
      const selected = nodeReference(doc.view.selectedNodeId);
      const cards = (doc.cards ?? []).filter(card => mapCardReadable(ctx, card));
      const visibleCardIds = new Set(cards.map(card => card.id));
      const cardEdges = doc.cardEdges?.filter(edge => visibleCardIds.has(edge.source) && visibleCardIds.has(edge.target));
      return { id: doc.id, kind: doc.kind, createdAt: doc.createdAt, updatedAt: doc.updatedAt,
        ...projectAiFields({ ...doc, cards, cardEdges }, aiMapFields),
        noteIds: (doc.kind === 'global' ? ctx.state.notes.map(note => note.id) : doc.noteIds).filter(noteId => ctx.noteIds.has(noteId)),
        annotations: doc.annotations.filter(item => ctx.noteIds.has(item.ref.noteId)).map(item => projectAiFields(item, (aiMapFields.annotations.items as { properties: Record<string, unknown> }).properties)),
        relations: doc.relations.filter(item => ctx.noteIds.has(item.source.noteId) && ctx.noteIds.has(item.target.noteId)).map(item => ({ id: item.id, ...projectAiFields(item, aiRelationFields) })),
        scopeComplete: cards.length === (doc.cards?.length ?? 0) && [...mapNoteIds(ctx, doc)].every(noteId => ctx.noteIds.has(noteId)),
        view: { expandedNoteIds: doc.view.expandedNoteIds.filter(noteId => ctx.noteIds.has(noteId)), showAllBlocks: doc.view.showAllBlocks,
          ...(selected && ctx.noteIds.has(selected.noteId) ? { selectedNodeId: doc.view.selectedNodeId } : {}),
          layout: { positions: Object.fromEntries(Object.entries(doc.view.layout.positions).filter(([key]) => { const ref = nodeReference(key); return ref ? ctx.noteIds.has(ref.noteId) : key.startsWith('map-card:') && visibleCardIds.has(key.slice('map-card:'.length)); }).map(([key, point]) => [key, { x: point.x, y: point.y }])), ...(doc.view.layout.viewport ? { viewport: { x: doc.view.layout.viewport.x, y: doc.view.layout.viewport.y, zoom: doc.view.layout.viewport.zoom } } : {}) } },
      };
    };
    if (!args.mapId) {
      const offset = typeof args.offset === 'number' ? args.offset : 0;
      const visible = documents.filter(readableMap);
      const maps = visible.slice(offset, offset + 50).map(doc => ({ id: doc.id, title: doc.title, kind: doc.kind, noteCount: scoped(doc).noteIds.length }));
      return budgetAiRead(ctx, { maps, offset, nextOffset: offset + maps.length < visible.length ? offset + maps.length : null, mapCount: visible.length });
    }
    const doc = documents.find(doc => doc.id === args.mapId) ?? fail('目标理论地图已不存在。');
    if (!readableMap(doc)) fail('理论地图不在本次授权笔记的相关范围内。');
    const result = budgetAiRead(ctx, scoped(doc)); if (result.scopeComplete) ctx.readMapIds.add(doc.id); return result;
  } },
  { name: 'propose_edit', description: '提出待用户审阅的原生操作，不保存。整库授权可新建、重命名、移动、排序和删除目录。支持新建笔记（note-create，传 fields.title 和可选的 library、folderId、tags、content）、笔记属性/删除，所有原生块的字段修改/插入/删除/移动，标签页增删改排序，符号、术语和文献增删改（literature-save、literature-delete），理论地图和关系。先 get_edit_schema 了解 fields；已有目标必须先读取。通过 flow-step-update 逐张修改已有流程卡，布局及连线通过 block-update 修改。examples 内文字可通过具体子块 ID 编辑。外部来源仅能改备注或移动/删除，不改插件私有数据。', parameters: aiNativeEditSchema, execute: (ctx, args) => {
    const action = id(args.action);
    const context = ['note-create', 'block-insert', 'block-update', 'flow-step-update', 'tab-insert', 'tab-update'].includes(action)
      ? citationContext(ctx) : action === 'term-save' ? linkedSymbolContext(ctx, args) : ctx;
    const draft = pendingInsertionOwner(context, args);
    if (!draft && ctx.proposals.length >= (ctx.nativeProposalLimit ?? 20)) fail('本次建议数量已达到上限。');
    const working = action.startsWith('block-') || action.startsWith('tab-') || action === 'flow-step-update' || draft
      ? insertionContext(context) : action.startsWith('folder-') || action === 'note-create' || action === 'note-update'
        ? folderContext(context, action === 'folder-delete') : context;
    assertNativeEditAccess(working, args);
    const created = createNativeProposal(working.state, ctx.libraryId, args, ctx.readDictionaryIds);
    // Insertion overlays are visible for reference resolution, not part of a saved baseline.
    // A note moved after its directory was deleted starts from the promoted position.
    const original = !draft && action !== 'note-update' && created.target === 'note' && created.before && working !== context
      ? context.state.notes.find(note => note.id === created.targetId) : undefined;
    const proposals = draft ? [created] : separateFlowSteps(working, created);
    if (original) for (const proposal of proposals) proposal.before = structuredClone(original);
    for (const proposal of proposals) assertAiProposalSymbolNotation(working.state, proposal);
    const first = proposals[0];
    if (draft) {
      const combined = combineInsertionDraft(working.state, draft.proposal, first.edit);
      const next = ctx.proposals.slice();
      next[draft.index] = combined;
      insertionContext({ ...context, proposals: next });
      ctx.proposals[draft.index] = combined;
    } else ctx.proposals.push(...proposals);
    if (first.target === 'folder') {
      const tree = action === 'folder-delete' ? working.state : runNativeEdit(working.state, first.edit);
      const folders = new Map(tree.folders?.map(folder => [folder.id, folder]));
      const folder = folders.get(first.targetId)!;
      return { proposalId: first.id, folderId: folder.id, library: folder.library, parentId: folder.parentId,
        path: noteFolderPath(folders, folder.id), status: '等待用户审阅', title: first.title, action };
    }
    return { proposalId: draft?.proposal.id ?? first.id, ...(draft ? { combined: true } : {}),
      ...(proposals.length > 1 ? { proposalIds: proposals.map(proposal => proposal.id) } : {}),
      ...insertionReceipt(first.edit), status: '等待用户审阅', title: first.title, action };
  } },
];
export function nativeNoteMetadata(note: ResearchNote): unknown { return cleanAiReadable(getResearchNoteMetadata(note)); }
export function nativeNoteTheory(note: ResearchNote): unknown {
  return cleanAiReadable({
    annotations: (note.theory?.annotations ?? []).map(item => projectAiFields(item, (aiMapFields.annotations.items as { properties: Record<string, unknown> }).properties)),
    relations: (note.theory?.relations ?? []).map(item => ({ id: item.id, ...projectAiFields(item, aiRelationFields) })),
  });
}
export function nativeBlockPage(note: ResearchNote, offset: number) {
  const all = flattenResearchBlocks(note.blocks);
  if (offset > all.length) fail('内容块分页位置无效。');
  const blocks: ReturnType<typeof nativeBlockLocation>[] = [];
  for (const block of all.slice(offset, offset + 100)) {
    const location = nativeBlockLocation(note, block, false);
    if (blocks.length && JSON.stringify([...blocks, location]).length > 12000) break;
    blocks.push(location);
  }
  return { blocks, blockOffset: offset, nextBlockOffset: offset + blocks.length < all.length ? offset + blocks.length : null, blockCount: all.length };
}
