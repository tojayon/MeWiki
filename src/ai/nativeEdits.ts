import { checkLiteratureReferences } from './literatureReferences.ts';
import { checkDraftNoteReferences } from './proposalDependencies.ts';
import { parseMarkdownBlocks } from '../domain/researchMarkdown.ts';
import { normalizeResearchTags } from '../domain/researchTags.ts';
import { getNoteLibrary } from '../domain/researchNoteLibraries.ts';
import { validateNoteFolder } from './noteFolders.ts';
import type { ResearchFolder } from '../domain/researchFolders.ts';
import { folderBaseline, folderEffects, restoreFolderEffects, runFolderEdit, type FolderEffect } from './folderEdits.ts';
import { createResearchNote, createResearchContentBlock, deleteResearchNote, insertResearchBlock, normalizeResearchBlock, removeResearchBlock, researchBlockText, updateResearchNote, type FormulaDerivationReference, type ResearchNote, type ResearchNotebookBlock, type ResearchNotebookState } from '../domain/researchNotebook.ts';
import { findResearchBlock, flattenResearchBlocks, getResearchBlockContainer, updateResearchBlockTree, type ResearchBlockContainer } from '../domain/researchBlockTree.ts';
import { diagramEditFields } from './diagramEdits.ts';
import { moveResearchBlock } from '../domain/researchBlockMovement.ts';
import type { ResearchExampleTab } from '../domain/researchExamples.ts';
import { addSymbolEntry, createSymbolEntry, deleteSymbolEntry, symbolEntryError, updateSymbolEntry, formulaPartsToTex, type FormulaLayout, type FormulaPart, type ResearchSymbolEntry } from '../domain/researchDictionary.ts';
import { addTermEntry, createTermEntry, deleteTermEntry, dictionaryReferenceId, dictionaryReferenceKind, researchTermAliases, termEntryError, termReferenceSelection, updateTermEntry, type ResearchTermEntry } from '../domain/researchTerms.ts';
import { applyResearchNoteMetadata, getResearchNoteMetadata, noteMetadataKeys, type ResearchFrontmatter } from '../domain/researchFrontmatter.ts';
import { addTheoryMapDocument, deleteTheoryMapDocument, ensureTheoryMaps, removeTheoryRelation, saveTheoryRelation, theoryRelationError, updateTheoryMapDocument, type ResearchTheoryMapState, type TheoryDocumentView, type TheoryMapDocument, type TheoryMapWorkspace, type TheoryRelation } from '../domain/researchTheoryMap.ts';
import { formulaLatexError } from '../domain/formulaLatex.ts';
import { convertFormulaTex, formulaTransferError } from '../domain/formulaTransfer.ts';
import { assertEditableFormulaParts } from './formulaWriting.ts';
import { formulaMetadataError, formulaSourceError, resolveFormulaSource } from '../domain/researchFormulaLinks.ts';
import { isResearchRichBlock, normalizeResearchRichBlock } from '../domain/researchRichContent.ts';
import { normalizeMediaBlock } from '../domain/researchMedia.ts';
import { normalizeBookmarkBlock } from '../domain/researchBookmark.ts';
import { blockContentReferences, normalizeNoteEmbed, noteEmbedSelectionError } from '../domain/researchNoteEmbed.ts';
import { normalizeTheoryMapCardEdges } from '../domain/theoryMapCardEdges.ts';
import { aiBlockFields, aiFlowStepFields, aiLiteratureFields, aiMapFields, aiNoteFields, aiRelationFields, aiSymbolFields, aiTermFields, isFolderAction, validateAiFields, validateAiNativeInput, type AiNativeAction } from './nativeSchema.ts';
import { literatureCitationKey, literatureDoiKey, literatureEntryInUse, normalizeLiteratureEntry, type ResearchLiteratureEntry } from '../domain/researchCitation.ts';
import { researchTextNoteLinks } from '../domain/researchNoteLinks.ts';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { AI_SNAPSHOT_BLOCK_LIMIT, AI_SNAPSHOT_CHAR_LIMIT, AI_SNAPSHOT_DEPTH_LIMIT } from './limits.ts';

export type AiNativeTarget = 'note' | 'folder' | 'symbol' | 'term' | 'literature' | 'map';
export type AiNativeEntity = ResearchNote | ResearchFolder | ResearchSymbolEntry | ResearchTermEntry | ResearchLiteratureEntry | TheoryMapDocument;
export interface AiNativeEdit {
  action: AiNativeAction; noteId?: string; blockId?: string; blockType?: ResearchNotebookBlock['type']; tabId?: string; stepId?: string;
  entryId?: string; mapId?: string; relationId?: string; title?: string; beforeBlockId?: string; beforeTabId?: string;
  folderId?: string;
  /** Frozen directory placements for replay and approval. Never a tool input. */
  folderBaseline?: string;
  container?: ResearchBlockContainer; fields: Record<string, unknown>; generatedId: string; generatedAt?: string; block?: ResearchNotebookBlock;
  /** Generated only by combining validated block insertions into a pending tab. Never a tool input. */
  tabBlocks?: ResearchNotebookBlock[];
  /** Frozen Markdown and composed native blocks. Never accepted from the tool caller. */
  noteBlocks?: ResearchNotebookBlock[];
}
export function insertedTab(edit: AiNativeEdit): ResearchExampleTab {
  return { id: edit.generatedId, title: edit.title?.trim() || '标签页', blocks: edit.tabBlocks ?? [] };
}
export type AiNativeEffect = { collection: 'notes' | 'symbols' | 'terms' | 'literature'; id: string; before: AiNativeEntity | null; after: AiNativeEntity | null; index: number }
  | FolderEffect
  | { collection: 'theoryMaps' | 'theoryMap'; before: ResearchNotebookState['theoryMaps'] | ResearchNotebookState['theoryMap'] | null; after: ResearchNotebookState['theoryMaps'] | ResearchNotebookState['theoryMap'] | null };
const clone = <T>(value: T): T => structuredClone(value);
function fail(message: string): never { throw new Error(message); }
const requiredId = (value: string | undefined): string => value?.trim() ? value : fail('AI 操作缺少目标 ID。');
const noteFor = (state: ResearchNotebookState, edit: AiNativeEdit) => state.notes.find(note => note.id === edit.noteId) ?? fail('目标笔记已不存在。');
const blockFor = (state: ResearchNotebookState, edit: AiNativeEdit) => findResearchBlock(noteFor(state, edit).blocks, requiredId(edit.blockId))?.block ?? fail('目标内容块已不存在。');

/** Field order and volatile save timestamps do not change the content baseline. */
export function nativeFingerprint(value: unknown): string {
  const content = value && typeof value === 'object' && !Array.isArray(value) && 'updatedAt' in value ? { ...value, updatedAt: undefined } : value;
  const sorted = (item: unknown): unknown => Array.isArray(item) ? item.map(sorted) : item && typeof item === 'object'
    ? Object.fromEntries(Object.entries(item).filter(([, value]) => value !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => [key, sorted(value)])) : item;
  return JSON.stringify(sorted(content ?? null));
}
/** Unchanged references can survive a missing source. Each old group exempts only one occurrence. */
export function changedDerivationReferences(previous: ResearchNotebookBlock | undefined, references: FormulaDerivationReference[]) {
  const existing = previous?.type === 'formula' ? previous.derivationReferences : undefined;
  if (!existing?.length) return references;
  const counts = new Map<string, number>();
  for (const key of existing.map(nativeFingerprint)) counts.set(key, (counts.get(key) ?? 0) + 1);
  return references.filter(reference => {
    const key = nativeFingerprint(reference), count = counts.get(key) ?? 0;
    if (!count) return true;
    counts.set(key, count - 1);
    return false;
  });
}
/** Approved history may contain either legacy JSON order or the canonical native order. */
export function nativeStoredSnapshotMatches(serialized: string | undefined, value: unknown): boolean {
  if (typeof serialized !== 'string') return false;
  try { return nativeFingerprint(JSON.parse(serialized)) === nativeFingerprint(value); } catch { return false; }
}
export function nativeEditTarget(edit: AiNativeEdit): { target: AiNativeTarget; id: string } {
  if (isFolderAction(edit.action)) return { target: 'folder', id: requiredId(edit.action === 'folder-create' ? edit.generatedId : edit.folderId) };
  if (edit.action.startsWith('symbol-')) return { target: 'symbol', id: edit.entryId ?? edit.generatedId };
  if (edit.action.startsWith('term-')) return { target: 'term', id: edit.entryId ?? edit.generatedId };
  if (edit.action.startsWith('literature-')) return { target: 'literature', id: edit.entryId ?? edit.generatedId };
  if (edit.action.startsWith('map-') || (edit.action.startsWith('relation-') && edit.mapId)) return { target: 'map', id: edit.mapId ?? edit.generatedId };
  return { target: 'note', id: requiredId(edit.action === 'note-create' ? edit.generatedId : edit.noteId) };
}
export function nativeEntity(state: ResearchNotebookState, target: AiNativeTarget, id: string): AiNativeEntity | null {
  if (target === 'folder') return state.folders?.find(item => item.id === id) ?? null;
  return (target === 'note' ? state.notes : target === 'symbol' ? state.symbols : target === 'term' ? state.terms : target === 'literature' ? state.literature : ensureAiTheoryMaps(state).theoryMaps?.documents)?.find(item => item.id === id) ?? null;
}
/** AI projections and approval share deterministic system-map initialization. */
export function ensureAiTheoryMaps(state: ResearchNotebookState): ResearchNotebookState {
  if (state.theoryMaps) return state;
  const dates = state.notes.map(note => Date.parse(note.createdAt)).filter(Number.isFinite);
  const stamp = new Date(dates.length ? Math.min(...dates) : Date.UTC(2000, 0, 1)).toISOString();
  const next = ensureTheoryMaps(state);
  return { ...next, theoryMaps: { ...next.theoryMaps!, documents: next.theoryMaps!.documents.map(doc => ({ ...doc, createdAt: stamp, updatedAt: stamp })) } };
}
type ReferenceNode = { type: string; url?: string; identifier?: string; children?: ReferenceNode[] };
const referenceParser = unified().use(remarkParse).use(remarkGfm).use(remarkMath);
function dictionaryLinks(text: string, kind: AiNativeTarget, id: string): boolean {
  const root = referenceParser.parse(text) as ReferenceNode, definitions = new Map<string, string>();
  const ignored = ['code', 'inlineCode', 'math', 'inlineMath', 'html', 'image'];
  const visit = (node: ReferenceNode, collect: boolean): boolean => {
    if (ignored.includes(node.type)) return false;
    if (!collect && node.type === 'definition' && node.identifier && node.url) definitions.set(node.identifier, node.url);
    const url = node.type === 'link' ? node.url : node.type === 'linkReference' ? definitions.get(node.identifier ?? '') : undefined;
    return collect && (dictionaryReferenceKind(url) === kind && dictionaryReferenceId(url) === id ||
      kind === 'symbol' && termReferenceSelection(url).symbolId === id) || !!node.children?.some(child => visit(child, collect));
  };
  visit(root, false); return visit(root, true);
}
function blockReferences(block: ResearchNotebookBlock, id: string, target: AiNativeTarget): boolean {
  const privateData = block.type === 'external' || block.type === 'evidence';
  const visit = (value: unknown, key = ''): boolean => {
    if (typeof value === 'string') {
      if ((target === 'note' ? ['noteId', 'sourceNoteId'] : ['entryId']).includes(key) && value === id || privateData && value === id) return true;
      return target === 'note' ? researchTextNoteLinks(value).includes(id) : dictionaryLinks(value, target, id);
    }
    return Array.isArray(value) ? value.some(item => visit(item, key)) : !!value && typeof value === 'object' && Object.entries(value).some(([key, child]) => (key !== 'id' || privateData && value !== block) && visit(child, key));
  };
  return visit(block);
}
function referenceGuard(state: ResearchNotebookState, id: string, target: AiNativeTarget) {
  if (target === 'literature') {
    if (literatureEntryInUse(state, id)) fail('文献仍被笔记引用，请先处理正文中的引用。');
    return;
  }
  if (target === 'symbol' && state.terms?.some(term => term.symbolId === id)) fail('符号仍有关联术语，请先解除关联。');
  if ((target === 'symbol' || target === 'term') && state.theoryMaps?.documents.some(map => map.cards?.some(card =>
    card.type === 'symbol' && target === 'symbol' && card.symbolId === id ||
    card.type === 'term' && target === 'term' && card.termId === id)))
    fail('目标词条仍有地图引用，请先处理引用。');
  const references = state.notes.filter(note => target !== 'note' || note.id !== id);
  if (references.some(note => target === 'note' && note.basisNoteIds?.includes(id) || flattenResearchBlocks(note.blocks).some(block => blockReferences(block, id, target)))) fail('目标内容仍有引用，请先处理引用。');
  if (target === 'note' && (state.theoryMaps?.documents.some(map => map.noteIds.includes(id) || map.cards?.some(card => 'noteId' in card && card.noteId === id)) || theoryReferences(state, id))) fail('目标内容仍有地图引用，请先处理引用。');
}
function theoryReferences(state: ResearchNotebookState, noteId: string, blockIds?: Set<string>): boolean {
  const matches = (ref: { noteId: string; blockId?: string }) => ref.noteId === noteId && (!blockIds || !!ref.blockId && blockIds.has(ref.blockId));
  const knowledge = [...state.notes.map(note => note.theory), ...state.theoryMaps?.documents ?? [], state.theoryMaps?.unresolvedKnowledge, state.theoryMap];
  return knowledge.some(value => value?.annotations.some(item => matches(item.ref)) || value?.relations.some(item => matches(item.source) || matches(item.target)));
}
export function guardRemovedContent(before: ResearchNotebookState, after: ResearchNotebookState) {
  checkDraftNoteReferences(before, after);
  for (const note of before.notes) {
    const current = after.notes.find(item => item.id === note.id);
    if (!current) { referenceGuard(after, note.id, 'note'); continue; }
    if (current.blocks === note.blocks) continue;
    const removed = new Set(flattenResearchBlocks(note.blocks).filter(block => !findResearchBlock(current.blocks, block.id)).map(block => block.id));
    if (removed.size && (theoryReferences(after, note.id, removed) || after.notes.some(owner => flattenResearchBlocks(owner.blocks).some(block =>
      blockContentReferences(block).some(reference => reference.sourceNoteId === note.id && reference.blockIds.some(id => removed.has(id))) ||
      block.type === 'formula' && block.parts?.some(part => part.type === 'symbol' && part.source?.noteId === note.id && removed.has(part.source.formulaId)),
    )))) fail('内容仍有引用，无法删除或撤回。');
    for (const block of flattenResearchBlocks(current.blocks)) if (block.type === 'formula') {
      const previous = findResearchBlock(note.blocks, block.id)?.block;
      if (previous?.type === 'formula' && nativeFingerprint(previous.outputs) !== nativeFingerprint(block.outputs)) {
        const error = formulaMetadataError(before, { noteId: note.id, formulaId: block.id }, block.outputs ?? []);
        if (error) fail(error);
      }
    }
  }
}
export function checkedBlock(state: ResearchNotebookState, value: ResearchNotebookBlock, ownerNoteId?: string, referenceState = state): ResearchNotebookBlock {
  if (value.type === 'external' || value.type === 'evidence') return value;
  let result: ResearchNotebookBlock = value;
  if (isResearchRichBlock(value)) result = normalizeResearchRichBlock(value);
  else if (value.type === 'media') result = normalizeMediaBlock(value);
  else if (value.type === 'bookmark') result = normalizeBookmarkBlock(value);
  else if (value.type === 'noteEmbed') {
    result = normalizeNoteEmbed(value);
    const error = noteEmbedSelectionError(referenceState.notes, { noteId: ownerNoteId ?? '', blockId: value.id }, result);
    if (error) fail(error);
  } else {
    const normalized = normalizeResearchBlock(value);
    if (!normalized || normalized.type !== value.type) fail('内容块字段无效，原内容保持不变。');
    result = normalized;
  }
  if (value.section) result = { ...result, section: value.section };
  // Match the notebook's numbering projection. Nested blocks are checked separately.
  if (result.type !== 'examples') checkLiteratureReferences(state, researchBlockText(result), () => {
    const owner = state.notes.find(note => note.id === ownerNoteId);
    const previous = owner && findResearchBlock(owner.blocks, value.id)?.block;
    return previous ? researchBlockText(previous) : '';
  });
  if (result.type === 'formula') {
    const error = formulaLatexError(result.tex);
    if (error) fail(error);
    for (const part of result.parts ?? []) {
      if (part.type === 'symbol') {
        if (!state.symbols.some(entry => entry.id === part.entryId)) fail('公式引用的符号已不存在。');
        if (part.source && !resolveFormulaSource(state, part.source)) fail('公式来源已不存在。');
      }
      if (part.type === 'latex') { const error = formulaLatexError(part.tex); if (error) fail(error); }
    }
    if (result.outputs?.some(output => !state.symbols.some(entry => entry.id === output.entryId))) fail('公式结果引用的符号已不存在。');
    if (value.type === 'formula' && value.parts?.length !== undefined && value.parts.length !== result.parts?.length) fail('公式片段无效。');
    const address = { noteId: ownerNoteId ?? '', formulaId: value.id };
    if (result.derivationReferences?.length) {
      const owner = state.notes.find(note => note.id === ownerNoteId);
      const previous = owner && findResearchBlock(owner.blocks, value.id)?.block;
      for (const reference of changedDerivationReferences(previous, result.derivationReferences)) {
        const referenceError = noteEmbedSelectionError(referenceState.notes, { noteId: address.noteId, blockId: value.id }, reference);
        if (referenceError) fail(referenceError);
      }
    }
    const metadataError = formulaMetadataError(state, address, result.outputs ?? []);
    if (metadataError) fail(metadataError);
    for (const part of result.parts ?? []) if (part.type === 'symbol') {
      const sourceError = formulaSourceError(state, address, part);
      if (sourceError) fail(sourceError);
    }
    if (result.parts?.length === 0) { const { parts: _parts, ...formula } = result; result = formula; }
  }
  return result;
}
function preserveView(previous: ResearchNotebookState, next: ResearchNotebookState): ResearchNotebookState {
  return { ...next, view: previous.view, activeNoteId: next.notes.some(note => note.id === previous.activeNoteId) ? previous.activeNoteId : next.activeNoteId,
    ...(next.theoryMaps && previous.theoryMaps && next.theoryMaps.documents.some(doc => doc.id === previous.theoryMaps!.activeMapId) ? { theoryMaps: { ...next.theoryMaps, activeMapId: previous.theoryMaps.activeMapId } } : {}) };
}
function mapContext(state: ResearchNotebookState, mapId: string): ResearchNotebookState {
  const next = ensureAiTheoryMaps(state);
  if (!next.theoryMaps!.documents.some(doc => doc.id === mapId)) fail('目标理论地图已不存在。');
  return { ...next, view: 'maps', theoryMaps: { ...next.theoryMaps!, activeMapId: mapId } };
}

// Freeze the actual visual items in the proposal. Approval and replay must not
// resolve the same notation against a newer (or wider) dictionary.
function prepareFormulaFields(state: ResearchNotebookState, fields: Record<string, unknown>, readDictionaryIds?: ReadonlySet<string>,
  previous?: Extract<ResearchNotebookBlock, { type: 'formula' }>) {
  validateAiFields(fields, aiBlockFields.formula);
  let parts = fields.parts as FormulaPart[] | undefined;
  if (!parts?.length) {
    if (parts && !fields.tex) fail('可视化公式需要完整的公式项。');
    // Leave existing source-only blocks in source mode unless explicitly converted.
    if (typeof fields.tex !== 'string' || (previous && !previous.parts)) return;
    if (previous && fields.tex === previous.tex) {
      delete fields.parts;
      delete fields.tex;
      return;
    }
    if (previous?.parts?.some(part => part.type === 'symbol' && part.source)) {
      fail('公式包含结果来源，请提交完整 parts 并保留未改动的 source。');
    }
    const symbols = state.symbols.filter(entry => readDictionaryIds?.has('symbol:' + entry.id));
    const parsed = convertFormulaTex(fields.tex, symbols, aiBlockFields.formula.parts.maxItems);
    if (parsed.error) fail(parsed.error);
    parts = parsed.parts;
    fields.parts = parts;
    fields.layout ??= previous?.layout ?? parsed.layout;
  }
  assertEditableFormulaParts(parts, previous?.parts, aiBlockFields.formula.parts.maxItems);
  const layout = (fields.layout as FormulaLayout | undefined) ?? previous?.layout ?? 'aligned';
  const error = formulaTransferError(parts, state, undefined, layout);
  if (error) fail(error);
  fields.tex = formulaPartsToTex(parts, state.symbols, layout).tex;
  validateAiFields(fields, aiBlockFields.formula);
}

/** Validate and freeze generated IDs once, before exposing the concrete review proposal. */
export function prepareNativeEdit(state: ResearchNotebookState, input: unknown, readDictionaryIds?: ReadonlySet<string>): AiNativeEdit {
  validateAiNativeInput(input);
  if (JSON.stringify(input).length > 40000) fail('AI 内容为空或超过允许长度。');
  const edit: AiNativeEdit = { ...clone(input), fields: clone(input.fields ?? {}) as Record<string, unknown>, generatedId: crypto.randomUUID(), generatedAt: new Date().toISOString() } as unknown as AiNativeEdit;
  if (isFolderAction(edit.action)) {
    if (edit.action === 'folder-create') edit.fields = { library: 'research', parentId: '', ...edit.fields };
    if (typeof edit.fields.name === 'string') edit.fields.name = edit.fields.name.trim();
    edit.folderBaseline = folderBaseline(state, edit);
  }
  if (edit.action === 'note-create') {
    const { title, content, library, tags, folderId } = edit.fields;
    edit.fields = { title: (title as string).trim(), library: library ?? 'research', tags: normalizeResearchTags(tags), ...(folderId ? { folderId } : {}) };
    edit.noteBlocks = typeof content === 'string' && content.trim()
      ? parseMarkdownBlocks(content, '', () => crypto.randomUUID(), normalizeResearchBlock, false)
        .map(block => {
          if (block.type === 'formula') {
            const fields = { tex: block.tex };
            prepareFormulaFields(state, fields, readDictionaryIds);
            block = { ...block, ...fields };
          }
          return checkedBlock(state, block, edit.generatedId);
        }) : [];
  }
  if (edit.action === 'note-update' && edit.fields.library && edit.fields.folderId === undefined) {
    const note = noteFor(state, edit);
    if (note.folderId && getNoteLibrary(note) !== edit.fields.library) edit.fields.folderId = '';
  }
  if (edit.fields.outputs && ['block-insert', 'block-update'].includes(edit.action)) {
    edit.fields.outputs = (edit.fields.outputs as { id?: string }[]).map(output => ({ ...output, id: output.id ?? crypto.randomUUID() }));
  }
  if (edit.action === 'block-update') {
    const current = blockFor(state, edit);
    if (current.type === 'formula') prepareFormulaFields(state, edit.fields, readDictionaryIds, current);
    if (current.type === 'decoration' && (edit.fields.kind ?? current.kind) === 'pageBreak' && edit.fields.height !== undefined)
      fail('分页符不设置高度。请省略 height，或将 kind 设为 spacer。');
  }
  if (edit.action === 'block-insert') {
    const type = edit.blockType ?? fail('请选择要插入的内容类型。');
    if (type === 'formula') prepareFormulaFields(state, edit.fields, readDictionaryIds);
    if (type === 'decoration' && edit.fields.kind === 'pageBreak' && edit.fields.height !== undefined)
      fail('分页符不设置高度。请省略 height，或将 kind 设为 spacer。');
    if (type === 'external' || type === 'evidence') fail('外部来源内容由用户通过对应插件插入。');
    validateAiFields(edit.fields, aiBlockFields[type]);
    const initial = type === 'noteEmbed' ? { id: edit.generatedId, type: 'noteEmbed' } : createResearchContentBlock(type === 'media' ? 'image' : type) ?? fail('不支持创建此内容类型。');
    const layout = type === 'flow' && Array.isArray(edit.fields.steps) && edit.fields.layout === undefined
      ? { layout: undefined } : {};
    const values = type === 'diagram' ? diagramEditFields(edit.fields) : edit.fields;
    edit.block = checkedBlock(state, { ...initial, ...layout, ...values, id: edit.generatedId } as ResearchNotebookBlock, edit.noteId);
  }
  if (edit.action === 'term-save') {
    validateAiFields(edit.fields, aiTermFields);
    const before = state.terms?.find(term => term.id === edit.entryId);
    if (edit.fields.aliasEntries) edit.fields.aliasEntries = (edit.fields.aliasEntries as { id?: string; name: string }[]).map(alias => ({ ...alias, id: alias.id ?? researchTermAliases(before ?? { id: '', name: '', meaning: '', aliases: [] }).find(item => item.name === alias.name)?.id ?? crypto.randomUUID() }));
    else if (edit.fields.aliases) edit.fields.aliasEntries = (edit.fields.aliases as string[]).map(name => ({ id: before ? researchTermAliases(before).find(alias => alias.name === name)?.id ?? crypto.randomUUID() : crypto.randomUUID(), name }));
    if (before && typeof edit.fields.name === 'string' && before.name.trim().toLocaleLowerCase() !== edit.fields.name.trim().toLocaleLowerCase()) {
      const aliases = clone(edit.fields.aliasEntries ?? researchTermAliases(before)) as { id: string; name: string }[];
      if (!aliases.some(alias => alias.name.trim().toLocaleLowerCase() === before.name.trim().toLocaleLowerCase())) aliases.push({ id: `legacy:${encodeURIComponent(before.name)}`, name: before.name });
      edit.fields.aliasEntries = aliases;
    }
    if (edit.fields.atoms) edit.fields.atoms = (edit.fields.atoms as { id?: string; text: string; meaning: string }[]).map(atom => ({ ...atom, id: atom.id ?? before?.atoms?.find(item => item.text === atom.text)?.id ?? crypto.randomUUID() }));
  }
  const next = runNativeEdit(state, edit);
  if (!nativeEditEffects(state, next).length) fail('此操作没有产生内容变化，或当前引用不允许执行。');
  return edit;
}

/** Validate only newly composed children, including references against the final tree. */
function checkInsertedTabs(state: ResearchNotebookState, next: ResearchNotebookState, note: ResearchNote, groupId: string, tabs: ResearchExampleTab[]) {
  const group = findResearchBlock(next.notes.find(item => item.id === note.id)!.blocks, groupId);
  if (group?.block.type !== 'examples') fail('目标标签页已不存在。');
  if (group.path.length > AI_SNAPSHOT_DEPTH_LIMIT) fail('内容嵌套层数过多，无法保存修改记录。');
  const ids = new Set(flattenResearchBlocks(note.blocks).map(block => block.id));
  ids.add(groupId);
  if (ids.size > AI_SNAPSHOT_BLOCK_LIMIT || group.block.tabs.length > AI_SNAPSHOT_BLOCK_LIMIT) fail('内容过多，无法保存修改记录。');
  for (const tab of tabs) checkInsertedBlocks(state, next, note.id, tab.blocks, ids, group.path.length + 1);
}

function checkInsertedBlocks(state: ResearchNotebookState, next: ResearchNotebookState, noteId: string,
  blocks: ResearchNotebookBlock[], ids = new Set<string>(), startDepth = 0) {
  function check(block: ResearchNotebookBlock, depth: number) {
    if (depth > AI_SNAPSHOT_DEPTH_LIMIT) fail('内容嵌套层数过多，无法保存修改记录。');
    if (ids.size >= AI_SNAPSHOT_BLOCK_LIMIT) fail('内容过多，无法保存修改记录。');
    if (!block.id || ids.has(block.id)) fail('插入位置无效或内容 ID 已存在。');
    ids.add(block.id);
    if (block.type === 'external' || block.type === 'evidence') fail('外部来源内容由用户通过对应插件插入。');
    if (block.type === 'callout' && block.blocks?.length) {
      for (const child of block.blocks) check(child, depth + 1);
    }
    checkedBlock(state, block, noteId, next);
    for (const reference of blockContentReferences(block)) {
      const error = noteEmbedSelectionError(next.notes, { noteId, blockId: block.id }, reference);
      if (error) fail(error);
    }
    if (block.type === 'examples') {
      if (block.tabs.length > AI_SNAPSHOT_BLOCK_LIMIT) fail('内容过多，无法保存修改记录。');
      for (const tab of block.tabs) for (const child of tab.blocks) check(child, depth + 1);
    }
  }
  for (const block of blocks) check(block, startDepth);
}

/** Reconstruct only the originally generated note, without reparsing Markdown or assigning new IDs. */
export function createdNote(edit: AiNativeEdit): ResearchNote {
  const { title, library, tags, folderId } = edit.fields;
  if (edit.action !== 'note-create' || !edit.generatedAt || !edit.noteBlocks || !edit.generatedId ||
      typeof title !== 'string' || !title.trim() || title.length > 300 ||
      (library !== 'foundation' && library !== 'research') || (folderId !== undefined && typeof folderId !== 'string')) fail('新建笔记建议无效。');
  return { ...createResearchNote(title, edit.generatedAt), id: edit.generatedId, library,
    tags: normalizeResearchTags(tags), blocks: edit.noteBlocks, ...(folderId ? { folderId } : {}) };
}

/** Uses the same domain operations as user editing; never saves or mutates its input. */
export function runNativeEdit(state: ResearchNotebookState, edit: AiNativeEdit): ResearchNotebookState {
  const fields = edit.fields;
  switch (edit.action) {
    case 'folder-create': case 'folder-rename': case 'folder-move': case 'folder-delete':
      return runFolderEdit(state, edit);
    case 'note-create': {
      const note = createdNote(edit);
      validateNoteFolder(state, note);
      if (state.notes.some(item => item.id === note.id)) fail('相同编号的笔记已存在，无法新建。');
      if (nativeFingerprint(note).length > AI_SNAPSHOT_CHAR_LIMIT) fail('内容过多，无法保存修改记录。');
      const next = { ...state, notes: [...state.notes, note], activeNoteId: state.notes.length ? state.activeNoteId : note.id };
      checkInsertedBlocks(state, next, note.id, note.blocks);
      return next;
    }
    case 'note-update': {
      validateAiFields(fields, aiNoteFields);
      const note = noteFor(state, edit), metadata = getResearchNoteMetadata(note);
      const { frontmatter, folderId, ...patch } = fields;
      if (frontmatter !== undefined) {
        const custom = frontmatter as ResearchFrontmatter;
        if (Object.keys(custom).some(key => [...noteMetadataKeys, 'id', 'blocks', 'frontmatter', 'folderId', '__proto__', 'prototype', 'constructor'].includes(key as typeof noteMetadataKeys[number]))) fail('自定义属性不能覆盖笔记内部字段。');
        for (const key of Object.keys(note.frontmatter ?? {})) delete metadata[key];
        Object.assign(metadata, custom);
      }
      const next = frontmatter !== undefined || Object.keys(patch).length
        ? applyResearchNoteMetadata(state, note.id, { ...metadata, ...patch } as ResearchFrontmatter) : state;
      const changedLibrary = getNoteLibrary(noteFor(next, edit)) !== getNoteLibrary(note);
      if (!changedLibrary && (folderId === undefined || folderId === (note.folderId ?? ''))) return preserveView(state, next);
      // Folder assignment touches only this note. Reindexing siblings would modify unrelated notes.
      const notes = next.notes.map(item => {
        if (item.id !== note.id) return item;
        const { folderId: _oldFolder, order: _oldOrder, ...rest } = item;
        const moved = typeof folderId === 'string' && folderId ? { ...rest, folderId } : rest;
        validateNoteFolder(next, moved);
        return moved;
      });
      return preserveView(state, { ...next, notes });
    }
    case 'note-delete': {
      const note = noteFor(state, edit); referenceGuard(state, note.id, 'note');
      const next = deleteResearchNote(state, note.id);
      if (next.notes.some(item => item.id === note.id)) fail('笔记仍有引用或为最后一篇笔记，无法删除。');
      return next;
    }
    case 'block-insert': {
      const note = noteFor(state, edit);
      if (!edit.block || !getResearchBlockContainer(note.blocks, edit.container)) fail('目标内容容器或插入内容无效。');
      if (edit.block.id !== edit.generatedId || edit.block.type !== edit.blockType || ['external', 'evidence'].includes(edit.block.type)) fail('AI 插入内容标识无效。');
      const next = insertResearchBlock(state, note.id, checkedBlock(state, edit.block, note.id), edit.beforeBlockId, edit.container);
      if (next === state) fail('插入位置无效或内容 ID 已存在。');
      if (edit.block.type === 'examples') checkInsertedTabs(state, next, note, edit.block.id, edit.block.tabs);
      if (edit.block.type === 'callout' && edit.block.blocks?.length) {
        const root = findResearchBlock(next.notes.find(n => n.id === note.id)!.blocks, edit.block.id)!;
        const ids = new Set(flattenResearchBlocks(note.blocks).map(block => block.id));
        checkInsertedBlocks(state, next, note.id, [edit.block], ids, root.path.length);
      }
      return next;
    }
    case 'block-update': {
      const note = noteFor(state, edit), block = blockFor(state, edit);
      validateAiFields(fields, aiBlockFields[block.type]);
      const values = block.type === 'diagram' ? diagramEditFields(fields, block) : fields;
      const candidate = checkedBlock(state, { ...block, ...values,
        ...(block.type === 'formula' && typeof fields.tex === 'string' && fields.parts === undefined ? { parts: undefined } : {}),
        ...('appearance' in fields && 'appearance' in block ? { appearance: { ...(block.appearance ?? {}), ...fields.appearance as object } } : {}),
      } as ResearchNotebookBlock, note.id);
      const updated = block.type === 'callout' && candidate.type === 'callout' && block.blocks
        ? { ...candidate, blocks: block.blocks }
        : candidate;
      return updateResearchNote(state, note.id, { blocks: updateResearchBlockTree(note.blocks, block.id, () => updated) });
    }
    case 'flow-step-update': {
      const note = noteFor(state, edit), block = blockFor(state, edit);
      if (block.type !== 'flow' || !block.steps.some(step => step.id === edit.stepId)) fail('目标流程步骤已不存在。');
      validateAiFields(fields, aiFlowStepFields);
      const steps = block.steps.map(step => step.id === edit.stepId ? { ...step, ...fields } : step);
      const candidate = checkedBlock(state, { ...block, steps }, note.id);
      return updateResearchNote(state, note.id, { blocks: updateResearchBlockTree(note.blocks, block.id, () => candidate) });
    }
    case 'block-delete': {
      const block = blockFor(state, edit), next = removeResearchBlock(state, requiredId(edit.noteId), block.id);
      if (next === state) fail('内容块仍有引用，无法删除。');
      guardRemovedContent(state, next);
      return next;
    }
    case 'block-move': {
      blockFor(state, edit);
      const next = moveResearchBlock(state, requiredId(edit.noteId), requiredId(edit.blockId), { container: edit.container, beforeBlockId: edit.beforeBlockId });
      if (next === state) fail('移动位置无效，或不能把容器放入自身。');
      return next;
    }
    case 'tab-insert': case 'tab-update': case 'tab-delete': case 'tab-move': {
      const note = noteFor(state, edit), block = blockFor(state, edit);
      if (block.type !== 'examples') fail('目标内容不是标签页容器。');
      const tab = block.tabs.find(tab => tab.id === edit.tabId);
      if (edit.action !== 'tab-insert' && !tab) fail('目标标签页已不存在。');
      let tabs = block.tabs;
      if (edit.action === 'tab-delete') {
        if (tabs.length <= 1) fail('请至少保留一个标签页。');
        tabs = tabs.filter(item => item.id !== tab!.id);
      } else if (edit.action === 'tab-update') {
        validateAiFields({ title: edit.title }, { title: aiBlockFields.examples.title }, ['title']);
        if (!edit.title?.trim()) fail('标签页标题不能为空。');
        tabs = tabs.map(item => item.id === tab!.id ? { ...item, title: edit.title! } : item);
      } else {
        if (edit.beforeTabId && !tabs.some(item => item.id === edit.beforeTabId)) fail('标签页排序位置已不存在。');
        const moved = edit.action === 'tab-insert' ? insertedTab(edit) : tab!;
        if (edit.action === 'tab-move') tabs = tabs.filter(item => item.id !== moved.id);
        else if (tabs.some(item => item.id === moved.id)) fail('标签页 ID 已存在。');
        const index = edit.beforeTabId ? tabs.findIndex(item => item.id === edit.beforeTabId) : tabs.length;
        if (index < 0) fail('不能将标签页移动到自身之前。');
        tabs = [...tabs.slice(0, index), moved, ...tabs.slice(index)];
      }
      const next = updateResearchNote(state, note.id, { blocks: updateResearchBlockTree(note.blocks, block.id, () => ({ ...block, tabs })) });
      if (edit.action === 'tab-insert') checkInsertedTabs(state, next, note, block.id, [insertedTab(edit)]);
      if (edit.action === 'tab-delete') guardRemovedContent(state, next);
      return next;
    }
    case 'symbol-save': {
      validateAiFields(fields, aiSymbolFields);
      if (fields.slots && (fields.slots as { key: string }[]).some((slot, index) => slot.key !== ['x1', 'x2', 'x3'][index])) fail('符号位置字段必须按 x1、x2、x3 排列。');
      const before = edit.entryId ? state.symbols.find(item => item.id === edit.entryId) ?? fail('目标符号已不存在。') : null;
      const candidate = createSymbolEntry({ ...(before ?? { name: '', meaning: '', notation: '', category: 'custom', slots: [] }), ...fields } as Omit<ResearchSymbolEntry, 'id'>, before?.id ?? edit.generatedId);
      const error = symbolEntryError(candidate, state.symbols); if (error) fail(error);
      const next = before ? updateSymbolEntry(state, candidate) : addSymbolEntry(state, candidate);
      if (next === state) fail('符号字段无效或没有变化。');
      return next;
    }
    case 'symbol-delete': {
      const id = requiredId(edit.entryId);
      if (!state.symbols.some(entry => entry.id === id)) fail('目标符号已不存在。');
      referenceGuard(state, id, 'symbol');
      const next = deleteSymbolEntry(state, id);
      if (next === state) fail('符号仍有引用，无法删除。');
      return next;
    }
    case 'term-save': {
      validateAiFields(fields, aiTermFields);
      for (const key of ['aliasEntries', 'atoms'] as const) if (fields[key]) {
        const entries = fields[key] as { id: string }[];
        if (entries.some(entry => !entry.id?.trim()) || new Set(entries.map(entry => entry.id)).size !== entries.length) fail('术语子项标识不能为空或重复。');
      }
      const before = edit.entryId ? state.terms?.find(item => item.id === edit.entryId) ?? fail('目标术语已不存在。') : null;
      const reset = fields.symbolId !== undefined && fields.symbolId !== before?.symbolId;
      const candidate = createTermEntry({ ...(before ?? { name: '', meaning: '', aliases: [] }),
        ...(reset ? { symbolBindings: undefined, symbolMatch: undefined } : {}), ...fields } as Omit<ResearchTermEntry, 'id'>, before?.id ?? edit.generatedId);
      if ((fields.symbolMatch || fields.symbolBindings) && !candidate.symbolId) fail('请先指定关联符号。');
      if (Array.isArray(fields.symbolMatch) && new Set(fields.symbolMatch).size !== fields.symbolMatch.length) fail('角标匹配位置不能重复。');
      if (fields.symbolId && !candidate.symbolId) fail('关联的符号标识无效。');
      const error = termEntryError(candidate, state.terms ?? [], state.symbols); if (error) fail(error);
      return before ? updateTermEntry(state, candidate) : addTermEntry(state, candidate);
    }
    case 'term-delete': {
      const id = requiredId(edit.entryId);
      if (!state.terms?.some(entry => entry.id === id)) fail('目标术语已不存在。');
      referenceGuard(state, id, 'term');
      const next = deleteTermEntry(state, id);
      // The legacy domain guard matches URL prefixes; exact references were checked above.
      return next === state ? { ...state, terms: state.terms!.filter(entry => entry.id !== id) } : next;
    }
    case 'literature-save': {
      validateAiFields(fields, aiLiteratureFields);
      const before = edit.entryId ? state.literature?.find(item => item.id === edit.entryId) ?? fail('目标文献已不存在。') : null;
      if (!before && state.literature?.some(item => item.id === edit.generatedId)) fail('相同编号的文献已存在，无法新建。');
      const candidate = normalizeLiteratureEntry({ ...(before ?? {}), ...fields, id: before?.id ?? edit.generatedId });
      if (!candidate.title?.trim() && !candidate.doi) fail('文献至少需要标题或 DOI。');
      const doi = literatureDoiKey(candidate.doi);
      if (doi && state.literature?.some(item => item.id !== candidate.id && literatureDoiKey(item.doi) === doi)) fail('文献库已有该 DOI。');
      const citationKey = literatureCitationKey(candidate.citationKey);
      if (citationKey && citationKey !== literatureCitationKey(before?.citationKey) && state.literature?.some(item => item.id !== candidate.id && literatureCitationKey(item.citationKey) === citationKey)) fail('文献库已有该引用键。');
      const items = state.literature ?? [];
      return { ...state, literature: before ? items.map(item => item.id === candidate.id ? candidate : item) : [...items, candidate] };
    }
    case 'literature-delete': {
      const literatureId = requiredId(edit.entryId);
      if (!state.literature?.some(item => item.id === literatureId)) fail('目标文献已不存在。');
      referenceGuard(state, literatureId, 'literature');
      return { ...state, literature: state.literature!.filter(item => item.id !== literatureId) };
    }
    case 'map-create': case 'map-update': {
      validateAiFields(fields, aiMapFields);
      let next = edit.action === 'map-create' ? addTheoryMapDocument(ensureAiTheoryMaps(state), typeof fields.title === 'string' ? fields.title : '未命名地图', fields.noteIds as string[] | undefined) : mapContext(state, requiredId(edit.mapId));
      const existing = next.theoryMaps!.documents.find(doc => doc.id === next.theoryMaps!.activeMapId)!;
      const id = edit.action === 'map-create' ? edit.generatedId : existing.id;
      if (edit.action === 'map-create') next = { ...next, theoryMaps: { ...next.theoryMaps!, documents: next.theoryMaps!.documents.map(doc => doc.id === existing.id ? { ...doc, id } : doc), activeMapId: id } };
      const document = { ...existing, ...fields, id, ...(fields.view ? { view: { ...existing.view, ...fields.view as object } } : {}) } as TheoryMapDocument;
      if (document.noteIds.some(id => !state.notes.some(note => note.id === id))) fail('地图引用的笔记已不存在。');
      if (document.cardEdges) {
        const edges = normalizeTheoryMapCardEdges(document.cardEdges, new Set(document.cards?.map(card => card.id)));
        if (fields.cardEdges !== undefined && edges.length !== document.cardEdges.length) fail('卡片连线的端点无效或重复。');
        document.cardEdges = edges;
      }
      next = updateTheoryMapDocument(next, document);
      if (edit.action === 'map-create') {
        const stamp = edit.generatedAt ?? state.notes[0]?.createdAt ?? '2000-01-01T00:00:00.000Z';
        next = { ...next, theoryMaps: { ...next.theoryMaps!, documents: next.theoryMaps!.documents.map(doc => doc.id === id ? { ...doc, createdAt: stamp, updatedAt: stamp } : doc) } };
      }
      return preserveView(state, next);
    }
    case 'map-delete': {
      const id = requiredId(edit.mapId); mapContext(state, id);
      if (id === 'global') fail('全局理论地图不能删除。');
      return preserveView(state, deleteTheoryMapDocument(ensureAiTheoryMaps(state), id));
    }
    case 'relation-save': case 'relation-delete': {
      if (!!edit.mapId === !!edit.noteId) fail('请选择一个笔记或理论地图保存关系。');
      const context = edit.mapId ? mapContext(state, edit.mapId) : { ...ensureAiTheoryMaps(state), view: 'notes' as const, activeNoteId: noteFor(state, edit).id };
      if (edit.action === 'relation-save') {
        validateAiFields(fields, aiRelationFields, ['source', 'target', 'kind', 'description']);
        const relation = { ...fields, id: edit.relationId ?? edit.generatedId } as unknown as TheoryRelation;
        if (edit.noteId && relation.target.noteId !== edit.noteId) fail('笔记关系必须保存在目标笔记中。');
        const error = theoryRelationError(context, relation); if (error) fail(error);
        return preserveView(state, saveTheoryRelation(context, relation));
      }
      const relationId = requiredId(edit.relationId);
      const relations = edit.mapId ? nativeEntity(state, 'map', edit.mapId) as TheoryMapDocument : noteFor(state, edit).theory;
      if (!relations?.relations.some(relation => relation.id === relationId)) fail('目标关系已不存在。');
      return preserveView(state, removeTheoryRelation(context, relationId));
    }
    default: { const exhaustive: never = edit.action; return exhaustive; }
  }
}

const documentNavigation = ['expandedNoteIds', 'showAllBlocks', 'selectedNodeId'] as const;
const legacyNavigation = ['open', 'scope', 'topicId', 'depth', ...documentNavigation] as const;
const changed = (before: unknown, after: unknown) => nativeFingerprint(before) !== nativeFingerprint(after);
function viewProjection(view: TheoryDocumentView, before?: TheoryDocumentView, after?: TheoryDocumentView, all = false) {
  return {
    ...Object.fromEntries(documentNavigation.filter(key => all || before && after && changed(before[key], after[key])).map(key => [key, view[key]])),
    layout: { positions: view.layout.positions, ...(all || before && after && changed(before.layout.viewport, after.layout.viewport) ? { viewport: view.layout.viewport } : {}) },
  };
}
function mapWorkspaceProjection(value: TheoryMapWorkspace | null | undefined, before?: TheoryMapWorkspace | null, after?: TheoryMapWorkspace | null, all = false) {
  return value ? { ...value, activeMapId: undefined, noteViewOpen: undefined, noteViews: undefined,
    documents: value.documents.map(doc => ({ ...doc, updatedAt: undefined,
      view: viewProjection(doc.view, before?.documents.find(item => item.id === doc.id)?.view, after?.documents.find(item => item.id === doc.id)?.view, all),
    })),
  } : null;
}
function legacyMapProjection(value: ResearchTheoryMapState | null | undefined, before?: ResearchTheoryMapState | null, after?: ResearchTheoryMapState | null) {
  if (!value) return null;
  return { ...value, ...Object.fromEntries(legacyNavigation.filter(key => !(before && after && changed(before[key], after[key]))).map(key => [key, undefined])),
    layouts: Object.fromEntries(Object.entries(value.layouts).flatMap(([key, layout]) => {
      const viewportChanged = before && after && changed(before.layouts[key]?.viewport, after.layouts[key]?.viewport);
      return Object.keys(layout.positions).length || viewportChanged ? [[key, { positions: layout.positions, ...(viewportChanged ? { viewport: layout.viewport } : {}) }]] : [];
    })),
  };
}
function mapEffectProjection(effect: Extract<AiNativeEffect, { collection: 'theoryMaps' | 'theoryMap' }>, value: unknown) {
  return effect.collection === 'theoryMaps'
    ? mapWorkspaceProjection(value as TheoryMapWorkspace | null, effect.before as TheoryMapWorkspace | null, effect.after as TheoryMapWorkspace | null)
    : legacyMapProjection(value as ResearchTheoryMapState | null, effect.before as ResearchTheoryMapState | null, effect.after as ResearchTheoryMapState | null);
}
function restoreDocumentNavigation(value: TheoryDocumentView, current: TheoryDocumentView, before?: TheoryDocumentView, after?: TheoryDocumentView): TheoryDocumentView {
  const next = clone(value);
  for (const key of documentNavigation) if (!(before && after && changed(before[key], after[key]))) Object.assign(next, { [key]: clone(current[key]) });
  if (!(before && after && changed(before.layout.viewport, after.layout.viewport))) next.layout.viewport = clone(current.layout.viewport);
  return next;
}
function restoreMapNavigation(value: TheoryMapWorkspace, current: TheoryMapWorkspace, before: TheoryMapWorkspace | null, after: TheoryMapWorkspace | null): TheoryMapWorkspace {
  return { ...value,
    activeMapId: value.documents.some(doc => doc.id === current.activeMapId) ? current.activeMapId : value.documents.some(doc => doc.id === value.activeMapId) ? value.activeMapId : value.documents.find(doc => doc.kind === 'global')?.id ?? value.documents[0].id,
    noteViewOpen: current.noteViewOpen, noteViews: clone(current.noteViews),
    documents: value.documents.map(doc => {
      const existing = current.documents.find(item => item.id === doc.id);
      return existing ? { ...doc, view: restoreDocumentNavigation(doc.view, existing.view, before?.documents.find(item => item.id === doc.id)?.view, after?.documents.find(item => item.id === doc.id)?.view) } : doc;
    }),
  };
}
function restoreLegacyNavigation(value: ResearchTheoryMapState | null, current: ResearchTheoryMapState | undefined, after: ResearchTheoryMapState | null): ResearchTheoryMapState | undefined {
  if (!value || !current) return clone(value) ?? undefined;
  const next = clone(value);
  for (const key of legacyNavigation) if (!(after && changed(value[key], after[key]))) Object.assign(next, { [key]: clone(current[key]) });
  for (const key of new Set([...Object.keys(next.layouts), ...Object.keys(current.layouts)])) {
    if (after && changed(value.layouts[key]?.viewport, after.layouts[key]?.viewport)) continue;
    const layout = next.layouts[key] ?? { positions: {} };
    next.layouts[key] = { ...layout, viewport: clone(current.layouts[key]?.viewport) };
  }
  return next;
}

/** Full v1 snapshots retain content; workspace navigation does not create an edit effect. */
export function nativeEditEffects(before: ResearchNotebookState, after: ResearchNotebookState): AiNativeEffect[] {
  if (before.folders !== after.folders && changed(before.folders ?? [], after.folders ?? [])) return folderEffects(before, after);
  const effects: AiNativeEffect[] = [];
  for (const collection of ['notes', 'symbols', 'terms', 'literature'] as const) {
    const left = before[collection] ?? [], right = after[collection] ?? [];
    if (left === right) continue;
    const previous = new Map(left.map((item, index) => [item.id, { item, index }]));
    const current = new Map(right.map(item => [item.id, item]));
    for (const id of new Set([...previous.keys(), ...current.keys()])) {
      const row = previous.get(id), a = row?.item ?? null, b = current.get(id) ?? null;
      if (a !== b && nativeFingerprint(a) !== nativeFingerprint(b))
        effects.push({ collection, id, before: clone(a), after: clone(b), index: row?.index ?? 0 });
    }
  }
  const beforeMaps = before.theoryMaps ?? (after.theoryMaps ? ensureAiTheoryMaps(before).theoryMaps : undefined);
  if (changed(mapWorkspaceProjection(beforeMaps, undefined, undefined, true), mapWorkspaceProjection(after.theoryMaps, undefined, undefined, true))) {
    effects.push({ collection: 'theoryMaps', before: clone(beforeMaps ?? null), after: clone(after.theoryMaps ?? null) });
  }
  if (changed(legacyMapProjection(before.theoryMap), legacyMapProjection(after.theoryMap))) effects.push({ collection: 'theoryMap', before: clone(before.theoryMap ?? null), after: clone(after.theoryMap ?? null) });
  return effects;
}

/** Recognize a single step's content-only change in the existing v1 note effect. */
function restoreFlowStepEffect(state: ResearchNotebookState, before: ResearchNote, after: ResearchNote, current: ResearchNote): ResearchNote | undefined {
  const fields = Object.keys(aiFlowStepFields) as (keyof typeof aiFlowStepFields)[];
  for (const block of flattenResearchBlocks(before.blocks)) {
    if (block.type !== 'flow') continue;
    const saved = findResearchBlock(after.blocks, block.id);
    if (saved?.block.type !== 'flow' || !changed(block, saved.block)) continue;
    const savedBlock = saved.block;
    const edited = block.steps.filter((step, index) => changed(step, savedBlock.steps[index]));
    if (edited.length !== 1) return;
    const original = edited[0], updated = savedBlock.steps.find(step => step.id === original.id);
    if (!updated) return;
    const touched = fields.filter(key => changed(original[key], updated[key]));
    if (!touched.length) return;
    const restore = (step: typeof original) => ({ ...step, ...Object.fromEntries(touched.map(key => [key, original[key]])) });
    const withStep = (note: ResearchNote, flow: typeof block, replacement: typeof original) =>
      updateResearchBlockTree(note.blocks, flow.id, () => ({ ...flow, steps: flow.steps.map(step => step.id === original.id ? replacement : step) }));
    if (changed(before, { ...after, updatedAt: before.updatedAt, blocks: withStep(after, savedBlock, restore(updated)) })) return;
    const active = findResearchBlock(current.blocks, block.id);
    if (active?.block.type !== 'flow' || changed(saved.path, active.path) || savedBlock.section !== active.block.section || after.library !== current.library) return;
    const step = active.block.steps.find(item => item.id === original.id);
    if (!step || touched.some(key => changed(step[key], updated[key]))) return;
    const blocks = withStep(current, active.block, restore(step));
    const restored = findResearchBlock(blocks, active.block.id)!.block;
    checkedBlock(state, restored, current.id);
    return { ...current, blocks, updatedAt: new Date().toISOString() };
  }
}

export function restoreNativeEffects(state: ResearchNotebookState, allEffects: AiNativeEffect[]): ResearchNotebookState {
  const effects = allEffects.filter((effect): effect is Exclude<AiNativeEffect, FolderEffect> => effect.collection !== 'folders' && !('placement' in effect));
  if (effects.length !== allEffects.length) return restoreFolderEffects(state, allEffects);
  const restoredNotes = new Map<string, ResearchNote>();
  for (const effect of effects) {
    if (effect.collection === 'notes' && effect.before && 'blocks' in effect.before) validateNoteFolder(state, effect.before);
    if ('id' in effect && effect.collection === 'literature' && effect.before) {
      const entry = effect.before as ResearchLiteratureEntry;
      const others = (state.literature ?? []).filter(item => item.id !== effect.id);
      const doi = literatureDoiKey(entry.doi), citationKey = literatureCitationKey(entry.citationKey);
      if (doi && others.some(item => literatureDoiKey(item.doi) === doi)) fail('撤回会造成 DOI 重复，请先处理冲突文献。');
      if (citationKey && others.some(item => literatureCitationKey(item.citationKey) === citationKey)) fail('撤回会造成引用键重复，请先处理冲突文献。');
    }
    const current = 'id' in effect ? state[effect.collection]?.find(item => item.id === effect.id) ?? null : state[effect.collection] ?? null;
    if (changed('id' in effect ? current : mapEffectProjection(effect, current), 'id' in effect ? effect.after : mapEffectProjection(effect, effect.after))) {
      const restored = 'id' in effect && effect.collection === 'notes' && effect.before && 'blocks' in effect.before &&
        effect.after && 'blocks' in effect.after && current && 'blocks' in current
        ? restoreFlowStepEffect(state, effect.before, effect.after, current as ResearchNote) : undefined;
      if (!restored) fail('目标内容或关联内容已变化，无法安全撤回。');
      restoredNotes.set(restored.id, restored);
    }
    if ('id' in effect && effect.before && effect.collection === 'symbols') { const error = symbolEntryError(effect.before as ResearchSymbolEntry, state.symbols); if (error) fail(error); }
    if ('id' in effect && effect.before && effect.collection === 'terms') { const error = termEntryError(effect.before as ResearchTermEntry, state.terms ?? [], state.symbols); if (error) fail(error); }
  }
  let next = { ...state };
  for (const effect of effects) {
    if ('id' in effect) {
      const items: AiNativeEntity[] = [...next[effect.collection] ?? []].filter(item => item.id !== effect.id);
      const restored = restoredNotes.get(effect.id);
      if (effect.before) items.splice(restored ? next.notes.findIndex(note => note.id === effect.id) : effect.index, 0, clone(restored ?? effect.before));
      next = { ...next, [effect.collection]: items };
    } else next = { ...next, [effect.collection]: effect.collection === 'theoryMap'
      ? restoreLegacyNavigation(effect.before as ResearchTheoryMapState | null, state.theoryMap, effect.after as ResearchTheoryMapState | null)
      : clone(effect.before) ?? undefined };
  }
  const maps = effects.find(effect => effect.collection === 'theoryMaps');
  if (maps && !('id' in maps)) {
    if (next.theoryMap && effects.some(effect => effect.collection === 'theoryMap' && effect.before && !effect.after)) {
      const { theoryMaps: _maps, ...legacy } = next;
      next = ensureAiTheoryMaps(legacy);
    } else if (!next.theoryMaps) next = ensureAiTheoryMaps(next);
    if (state.theoryMaps) next = { ...next, theoryMaps: restoreMapNavigation(next.theoryMaps!, state.theoryMaps, maps.before as TheoryMapWorkspace | null, maps.after as TheoryMapWorkspace | null) };
  }
  const removed = new Set(effects.flatMap(effect =>
    effect.collection === 'notes' && effect.before === null ? [effect.id] : []));
  if (removed.has(next.activeNoteId)) {
    const previous = state.notes.find(note => note.id === state.activeNoteId);
    next.activeNoteId = (previous && next.notes.find(note => getNoteLibrary(note) === getNoteLibrary(previous))?.id) || next.notes[0]?.id || '';
  }
  if (removed.size && next.librarySelections) next.librarySelections = Object.fromEntries(
    Object.entries(next.librarySelections).filter(([, id]) => !removed.has(id)));
  guardRemovedContent(state, next);
  for (const effect of effects) if ('id' in effect && effect.before === null) referenceGuard(next, effect.id, effect.collection === 'notes' ? 'note' : effect.collection === 'symbols' ? 'symbol' : effect.collection === 'terms' ? 'term' : 'literature');
  return preserveView(state, next);
}
