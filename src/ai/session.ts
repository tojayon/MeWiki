import { restoreExternalReview, type ExternalReview } from './reviewEvents.ts';
import { AI_MAX_CONTENT, type AiChange, type AiProposal } from './proposals.ts';
import type { AiMessage, AiProvider } from './types.ts';
import { sha256 } from '@noble/hashes/sha2.js';
import type { AiRunProgress } from './runner.ts';
import { isBlankResearchText, normalizeResearchBlock } from '../domain/researchNotebook.ts';
import { termEntryError, type ResearchTermEntry } from '../domain/researchTerms.ts';
import { symbolEntryError, type ResearchSymbolEntry } from '../domain/researchDictionary.ts';
import { aiBlockFields, aiLiteratureFields, aiLiteratureSnapshotFields, aiMapFields, aiNoteFields, aiNoteSnapshotFields, aiObject, aiRelationFields, aiSymbolFields, aiSymbolSnapshotFields, aiTermFields, validateAiFields, validateAiNativeInput } from './nativeSchema.ts';
import { normalizeLiteratureEntry } from '../domain/researchCitation.ts';
import { findResearchBlock, flattenResearchBlocks } from '../domain/researchBlockTree.ts';
import { nativeEditTarget, nativeFingerprint, type AiNativeEffect, type AiNativeTarget } from './nativeEdits.ts';
import type { AiNativeProposal } from './nativeProposals.ts';
import { replayStoredFolderEdit } from './folderEdits.ts';
import { restoreAiCachedUsage, restoreAiUsageHistory, type AiUsageRecord } from './usage.ts';
import { normalizeFormulaRecipe } from '../domain/researchRecipeMetadata.ts';
import { aiRequestScopeKey, restoreAiTextSelection, type AiTextSelection } from './textSelection.ts';
import type { AiChatRequestRecord } from './chatActions.ts';
import { aiMaterialContext, restoreAiMaterials, restoreAiMaterialIds, type AiMaterial } from './materials.ts';
import { restoreAiTaskCheckpoint } from './checkpoint.ts';
import { restoreAiEditTask, type AiEditTask } from './editTask.ts';
import { AI_CHAT_MESSAGE_LIMIT, AI_SESSION_CHAR_LIMIT } from './memory.ts';
import { restoreAiFailure, type AiFailure } from './failures.ts';
import { restoreAiExecutionSteps, restoreAiRunMetrics, type AiExecutionStep } from './execution.ts';
import { AI_MAX_TOOL_CALLS, AI_SESSION_PROPOSAL_LIMIT, AI_SNAPSHOT_BLOCK_LIMIT, AI_SNAPSHOT_CHAR_LIMIT, AI_SNAPSHOT_DEPTH_LIMIT } from './limits.ts';
import { restoreAiReferences, type AiObjectReference } from './references.ts';
import { hasAiTaskSupport, restoreAiSkillIds, restoreAiTaskSupport, type AiTaskSupport } from './taskSupport.ts';
import { reconcileAiInlineReferences, restoreAiInlineReferences, type AiInlineReference } from './inlineReferences.ts';
import { aiImageSize, AI_CONVERSATION_IMAGE_LIMIT, restoreAiImages, type AiImage } from './images.ts';

export interface AiReplyActivity { tools: string[]; proposalIds: string[]; steps?: AiExecutionStep[] }
export type AiConversationMessage = AiMessage & { id?: string; status?: AiSession['status']; selection?: AiTextSelection; materialIds?: string[]; references?: AiObjectReference[]; pinnedReferences?: AiObjectReference[]; inlineReferences?: AiInlineReference[]; inlineReferencesInvalid?: boolean; referenceNames?: string[]; libraryScope?: boolean; skillIds?: string[]; skillNames?: string[]; libraryGuidance?: boolean; providerName?: string; model?: string; contextKey?: string; activity?: AiReplyActivity };
export interface AiSession extends AiRunProgress {
  version: 1; libraryId: string; status: 'idle' | 'running' | 'interrupted' | 'cancelled' | 'complete' | 'partial' | 'error';
  contextKey?: string;
  conversationId?: string;
  conversationTitle?: string;
  externalReview?: ExternalReview;
  updatedAt?: string;
  draft?: string;
  draftImages?: AiImage[];
  longEdit?: boolean;
  editTask?: AiEditTask;
  sectionReviewGroups?: Record<string, string>;
  memoryInstructions?: string;
  references?: AiObjectReference[];
  referenceMode?: 'auto' | 'explicit';
  libraryScope?: boolean;
  inlineReferences?: AiInlineReference[];
  inlineReferencesInvalid?: boolean;
  skillIds?: string[];
  failure?: AiFailure;
  messageEdit?: { index: number; content: string; inlineReferences?: AiInlineReference[]; inlineReferencesInvalid?: boolean };
  selection?: AiTextSelection;
  materials?: AiMaterial[];
  activeMaterialIds?: string[];
  lastRequest?: AiChatRequestRecord;
  usageHistory?: AiUsageRecord[];
  mergedIds?: string[];
  rejectedIds?: string[];
  history: AiConversationMessage[]; changes: AiChange[]; appliedIds: string[]; error: string; providerName: string; model: string;
}
/** Reuse natural-language history only within the same configured destination and scope. */
export function aiHistoryContextKey(provider: Pick<AiProvider, 'id' | 'baseUrl' | 'protocol'>, model: string, noteIds: string[], selection?: AiTextSelection, materials: AiMaterial[] = [], support?: AiTaskSupport): string {
  const ids = [...new Set(noteIds)].sort();
  // The current single note was already identified by the v1 scope. Keep its old history usable.
  const redundantNote = support?.scope !== 'library' && support?.references.length === 1 && support.references[0].kind === 'note' && ids.length === 1 && support.references[0].id === ids[0] && !support.guidance.instructions && !support.guidance.skills.length;
  const bytes = new TextEncoder().encode(JSON.stringify([provider.id, provider.baseUrl, provider.protocol, model, ids, ...(selection ? [selection] : []), ...(materials.length ? [aiMaterialContext(materials)] : []), ...(hasAiTaskSupport(support) && !redundantNote ? [support] : [])]));
  return [...sha256(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
export function createAiSession(libraryId: string): AiSession {
  return { version: 1, libraryId, status: 'idle', output: '', tools: [], sourceIds: [], proposals: [], changes: [], appliedIds: [], history: [], usageHistory: [], usage: { inputTokens: 0, outputTokens: 0 }, error: '', providerName: '', model: '' };
}
/** appliedIds records past approvals; only a retained change or merge is active. */
export function isAiProposalApplied(session: Pick<AiSession, 'appliedIds' | 'changes' | 'mergedIds'>, id: string): boolean {
  return session.appliedIds.includes(id) && (session.changes.some(change => change.proposalId === id) || !!session.mergedIds?.includes(id));
}
export const legacyAiSessionKey = (libraryId: string) => `mewiki:library:${encodeURIComponent(libraryId)}:ai-session:v1`;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max;
const contextKey = (value: unknown) => value === undefined || (typeof value === 'string' && /^[a-f0-9]{64}$/.test(value));
const strings = (value: unknown, max: number, length = 1000): value is string[] => Array.isArray(value) && value.length <= max && value.every(item => text(item, length));
function restoredReplyActivity(message: AiConversationMessage, available: Set<string>, claimed: Set<string>): AiReplyActivity | undefined {
  const activity = message.activity;
  if (message.role !== 'assistant' || !record(activity) || !strings(activity.tools, AI_MAX_TOOL_CALLS) || !strings(activity.proposalIds, 40)) return undefined;
  return { tools: [...activity.tools], ...(restoreAiExecutionSteps(activity.steps) ? { steps: restoreAiExecutionSteps(activity.steps) } : {}), proposalIds: activity.proposalIds.filter(id => {
    if (!available.has(id) || claimed.has(id)) return false;
    claimed.add(id); return true;
  }) };
}
const snapshotId = (value: unknown): value is string => text(value, 1000) && !!value.trim();
const snapshotList = (items: unknown) => ({ type: 'array', items, maxItems: 10000 });
const snapshotString = { type: 'string', maxLength: 1000000 };
const snapshotKnowledge = {
  annotations: aiMapFields.annotations,
  relations: snapshotList(aiObject({ id: { type: 'string', minLength: 1, maxLength: 1000 }, ...aiRelationFields }, ['id', 'source', 'target', 'kind', 'description'])),
};
const snapshotView = aiObject(aiMapFields.view.properties, ['expandedNoteIds', 'showAllBlocks', 'layout']);
// Only report schema locations. The source text and field values must stay out of MCP errors.
type SnapshotIssue = { path: string };
function fieldIssue(issue: SnapshotIssue | undefined, error: unknown): false {
  const path = error instanceof Error && /^AI 操作字段无效：(\/[\w/-]+)。$/.exec(error.message);
  if (issue && path) issue.path += path[1].slice(0, 200);
  return false;
}
function snapshotFields(value: unknown, properties: Record<string, unknown>, required: string[] = [], issue?: SnapshotIssue): boolean {
  // Snapshots retain complete existing content, including blocks larger than one proposed edit.
  const wider = (item: unknown): unknown => Array.isArray(item) ? item.map(wider) : record(item)
    ? Object.fromEntries(Object.entries(item).map(([key, value]) => [key, key === 'maxLength' ? 1000000 : key === 'maxItems' ? 10000 : wider(value)])) : item;
  try { validateAiFields(value, wider(properties) as Record<string, unknown>, required); return true; }
  catch (error) {
    const missing = record(value) && required.find(key => value[key] === undefined);
    if (issue && missing) issue.path += '/' + missing;
    return fieldIssue(issue, error);
  }
}
function nativeBlockSnapshot(value: unknown, ids: Set<string>, depth = 0, inserted: boolean | 'note' = false, issue?: SnapshotIssue, path = ''): boolean {
  if (issue) issue.path = path;
  if (!record(value) || !snapshotId(value.id) || typeof value.type !== 'string' || !Object.hasOwn(aiBlockFields, value.type) || ids.has(value.id) ||
    ids.size >= AI_SNAPSHOT_BLOCK_LIMIT || depth > AI_SNAPSHOT_DEPTH_LIMIT) return false;
  ids.add(value.id);
  if (value.type === 'external' || value.type === 'evidence') return !inserted && normalizeResearchBlock(value)?.type === value.type;
  const { id: _id, type, ...fields } = value;
  const properties: Record<string, unknown> = { ...aiBlockFields[type as keyof typeof aiBlockFields] };
  if (type === 'examples') {
    properties.tabs = snapshotList(aiObject({ id: snapshotString, title: snapshotString, blocks: snapshotList({ type: 'object' }) }, ['id', 'title', 'blocks']));
    if (!Array.isArray(value.tabs) || !value.tabs.length) return false;
    const tabs = new Set<string>();
    for (const [index, tab] of value.tabs.entries()) {
      if (issue) issue.path = path + '/tabs/' + index;
      if (!record(tab) || !snapshotId(tab.id) || tabs.has(tab.id) || !Array.isArray(tab.blocks) ||
        !tab.blocks.every((block, i) => nativeBlockSnapshot(block, ids, depth + 1, inserted, issue, issue ? path + '/tabs/' + index + '/blocks/' + i : ''))) return false;
      tabs.add(tab.id);
    }
  }
  if (type === 'callout' && value.blocks !== undefined) {
    if (!Array.isArray(value.blocks) ||
      !value.blocks.every((block, i) => nativeBlockSnapshot(block, ids, depth + 1, inserted, issue, issue ? path + '/blocks/' + i : ''))) return false;
    properties.blocks = snapshotList({ type: 'object' });
  }
  if (type === 'media') properties.legacySource = snapshotString;
  if (type === 'diagram') {
    // Stored snapshots carry a complete graph. Only graphPatch is accepted as tool input.
    delete properties.graphPatch;
    if (fields.graph !== undefined) {
      if (!record(fields.graph) || fields.graph.version !== 2) return false;
      properties.graph = { type: 'object' };
    }
  }
  if (type === 'formula' && Array.isArray(fields.outputs)) {
    const outputs = new Set<string>();
    fields.outputs = fields.outputs.map((output, index) => {
      if (issue) issue.path = path + '/outputs/' + index;
      if (!record(output) || !snapshotId(output.id) || outputs.has(output.id)) throw new Error('invalid output');
      outputs.add(output.id);
      const { recipe, ...rest } = output;
      if (recipe !== undefined && !normalizeFormulaRecipe(recipe)) throw new Error('invalid recipe');
      return rest;
    });
  }
  if (issue) issue.path = path;
  const required = type === 'heading' ? ['text', 'level'] : type === 'markdown' ? ['text', 'kind'] : ['paragraph', 'callout'].includes(String(type)) ? ['text']
    : type === 'list' ? ['items'] : type === 'formula' ? ['tex'] : type === 'examples' ? ['tabs'] : type === 'decoration' ? ['kind'] : [];
  if (!snapshotFields(fields, properties, required, issue)) return false;
  // Import normalization drops blank editor rows. Existing snapshots need the exact rows and
  // stable IDs for undo, while generated inserts must still pass full domain normalization.
  const normalized = normalizeResearchBlock(value);
  if (normalized) return normalized.type === type;
  const blank = (text: unknown) => typeof text === 'string' && isBlankResearchText(text);
  if (issue) issue.path += type === 'list' ? '/items' : '/text';
  return !inserted && (type === 'list'
    ? Array.isArray(fields.items) && fields.items.every(blank)
    : (type === 'paragraph' || type === 'heading' || type === 'markdown') && blank(fields.text));
}
function termSnapshot(value: unknown, id: string, native = false): boolean {
  const limit = native ? 1000000 : AI_MAX_CONTENT, shortLimit = native ? limit : 1000, countLimit = native ? 10000 : 250;
  if (!record(value) || value.id !== id || !text(value.name, shortLimit) || !text(value.meaning, limit) || !strings(value.aliases, countLimit, shortLimit)) return false;
  for (const field of ['englishName', 'englishAbbreviation', 'chineseAbbreviation', 'scope']) if (value[field] !== undefined && !text(value[field], field === 'scope' ? limit : shortLimit)) return false;
  if (value.tags !== undefined && !strings(value.tags, countLimit, shortLimit)) return false;
  if (value.aliasEntries !== undefined && (!Array.isArray(value.aliasEntries) || value.aliasEntries.some(alias => !record(alias) || !text(alias.id, 1000) || !text(alias.name, shortLimit)))) return false;
  try {
    const { id: _id, ...fields } = value;
    if (!snapshotFields(fields, aiTermFields, ['name', 'meaning', 'aliases'])) return false;
    if (value.aliasEntries !== undefined && (value.aliasEntries as Record<string, unknown>[]).some(item => !snapshotId(item.id))) return false;
    if (value.atoms !== undefined && ((value.atoms as Record<string, unknown>[]).some(item => !snapshotId(item.id)) || new Set((value.atoms as Record<string, unknown>[]).map(item => item.id)).size !== (value.atoms as unknown[]).length)) return false;
    return !termEntryError(value as unknown as ResearchTermEntry, []);
  } catch { return false; }
}
function noteSnapshotShape(value: unknown, id: string, requireStamp: boolean): value is Record<string, unknown> & { blocks: unknown[] } {
  if (!record(value) || value.id !== id || !text(value.title, 10000) || !Array.isArray(value.blocks) || value.blocks.length > 10000) return false;
  if (requireStamp && (!text(value.createdAt, 100) || !text(value.updatedAt, 100))) return false;
  return true;
}
function noteSnapshot(value: unknown, id: string, requireStamp = true): boolean {
  if (!noteSnapshotShape(value, id, requireStamp)) return false;
  try { return value.blocks.every(block => record(block) && (!!normalizeResearchBlock(block) || nativeBlockSnapshot(block, new Set()))); } catch { return false; }
}
function nativeSnapshot(value: unknown, target: AiNativeTarget, id: string, requireStamp = true, issue?: SnapshotIssue): boolean {
  if (!record(value) || value.id !== id) return false;
  if (target === 'folder') return snapshotId(id) && (value.library === 'foundation' || value.library === 'research') &&
    (value.parentId === null || snapshotId(value.parentId) && value.parentId !== id) &&
    text(value.name, AI_SNAPSHOT_CHAR_LIMIT) && !!value.name.trim() && value.name === value.name.trim() &&
    !/[\\/\r\n]/.test(value.name) && Number.isSafeInteger(value.order) && (value.order as number) >= 0 &&
    Object.keys(value).every(key => ['id', 'name', 'library', 'parentId', 'order'].includes(key));
  if (target === 'note') {
    if (!noteSnapshotShape(value, id, requireStamp)) return false;
    const { id: _id, blocks, theory, ...fields } = value;
    const ids = new Set<string>();
    if (!snapshotFields(fields, aiNoteSnapshotFields, ['title', 'createdAt', ...(requireStamp ? ['updatedAt'] : [])], issue)) return false;
    if (issue) issue.path = 'before/theory';
    if (theory !== undefined && !snapshotFields(theory, snapshotKnowledge, ['annotations', 'relations'], issue)) return false;
    return blocks.every((block, i) => nativeBlockSnapshot(block, ids, 0, false, issue, issue ? 'before/blocks/' + i : ''));
  }
  if (target === 'term') return termSnapshot(value, id, true);
  if (target === 'literature') {
    try {
      const { id: _id, ...fields } = value;
      return snapshotFields(fields, aiLiteratureSnapshotFields, [], issue) && normalizeLiteratureEntry(value).id === id;
    } catch { return false; }
  }
  try {
    if (target === 'symbol') {
      const { id: _id, ...fields } = value;
      if (!snapshotFields(fields, aiSymbolSnapshotFields, ['name', 'meaning', 'notation', 'category', 'slots'])) return false;
      return !symbolEntryError(value as unknown as ResearchSymbolEntry, []);
    }
    const { id: _id, ...fields } = value;
    return snapshotFields(fields, { ...aiMapFields, ...snapshotKnowledge, kind: { enum: ['topic', 'global'] }, createdAt: snapshotString, updatedAt: snapshotString, view: snapshotView }, ['title', 'kind', 'noteIds', 'annotations', 'relations', 'view', 'createdAt', ...(requireStamp ? ['updatedAt'] : [])]);
  } catch { return false; }
}
function storedNativeProposal(value: Record<string, unknown>, issue?: SnapshotIssue): boolean {
  if (issue) issue.path = 'edit';
  if (!record(value.edit) || !['note', 'folder', 'symbol', 'term', 'literature', 'map'].includes(value.target as string) || typeof value.targetId !== 'string') return false;
  const edit = value.edit;
  if (!text(edit.generatedId, 1000) || !edit.generatedId || !record(edit.fields)) return false;
  try {
    const { generatedId: _id, generatedAt, block, tabBlocks, noteBlocks, folderBaseline, ...input } = edit;
    if (generatedAt !== undefined && (!text(generatedAt, 100) || !Number.isFinite(Date.parse(generatedAt)))) return false;
    validateAiNativeInput(input);
    const target = nativeEditTarget(edit as unknown as AiNativeProposal['edit']);
    if (issue) issue.path = 'targetId';
    if (target.target !== value.target || target.id !== value.targetId) return false;
    if (target.target === 'folder') {
      if (issue) issue.path = 'edit/folderBaseline';
      const primary = replayStoredFolderEdit(edit as unknown as AiNativeProposal['edit']).find(effect => effect.collection === 'folders' && effect.id === target.id);
      if (!primary || !snapshotId(target.id) || nativeFingerprint(primary.before) !== nativeFingerprint(value.before)) return false;
    } else if (folderBaseline !== undefined) return false;
    if (issue) issue.path = 'before';
    if (value.before !== null && !nativeSnapshot(value.before, target.target, target.id, true, issue)) return false;
    if (issue) issue.path = 'edit/fields';
    const action = String(edit.action);
    if (action === 'note-create') {
      const ids = new Set<string>();
      if (!generatedAt || !snapshotId(edit.generatedId) || value.title !== edit.fields.title || edit.fields.content !== undefined ||
        !edit.fields.library || !Array.isArray(edit.fields.tags) || !Array.isArray(noteBlocks) ||
        !noteBlocks.every((item, i) => nativeBlockSnapshot(item, ids, 0, 'note', issue, issue ? 'edit/noteBlocks/' + i : ''))) return false;
    } else if (noteBlocks !== undefined) return false;
    if (tabBlocks !== undefined && action !== 'tab-insert') return false;
    if (action.startsWith('tab-')) {
      if (!record(value.before) || !Array.isArray(value.before.blocks)) return false;
      const blocks = value.before.blocks as Parameters<typeof findResearchBlock>[0];
      const location = findResearchBlock(blocks, String(edit.blockId));
      if (location?.block.type !== 'examples') return false;
      const tabs = location.block.tabs;
      if (action !== 'tab-insert' && !tabs.some(item => item.id === edit.tabId)) return false;
      if (action === 'tab-move' && edit.beforeTabId !== undefined &&
          (edit.tabId === edit.beforeTabId || !tabs.some(item => item.id === edit.beforeTabId))) return false;
      if (action === 'tab-insert' && (tabs.some(item => item.id === edit.generatedId) ||
        (edit.beforeTabId !== undefined && !tabs.some(item => item.id === edit.beforeTabId)))) return false;
      if (tabBlocks !== undefined) {
        const ids = new Set(flattenResearchBlocks(blocks).map(item => item.id));
        if (!Array.isArray(tabBlocks) || !tabBlocks.every((item, i) => nativeBlockSnapshot(item, ids, location.path.length + 1, true, issue, issue ? 'edit/tabBlocks/' + i : ''))) return false;
      }
    }
    const creates = action === 'note-create' || action === 'folder-create' || action === 'map-create' || (action === 'symbol-save' || action === 'term-save' || action === 'literature-save') && !edit.entryId;
    if (creates !== (value.before === null)) return false;
    if (action === 'block-delete' || action === 'block-move') {
      if (!record(value.before) || !Array.isArray(value.before.blocks) ||
          !findResearchBlock(value.before.blocks as Parameters<typeof findResearchBlock>[0], String(edit.blockId))) return false;
    }
    if (action === 'block-insert' || action === 'block-update') {
      const original = action === 'block-update' && record(value.before) && Array.isArray(value.before.blocks) ? findResearchBlock(value.before.blocks as Parameters<typeof findResearchBlock>[0], String(edit.blockId))?.block : null;
      const type = action === 'block-insert' ? edit.blockType : original?.type;
      if (typeof type !== 'string' || !(type in aiBlockFields)) return false;
      validateAiFields(edit.fields, aiBlockFields[type as keyof typeof aiBlockFields]);
      if (action === 'block-insert' && (!record(block) || block.id !== edit.generatedId || block.type !== type ||
        !nativeBlockSnapshot(block, new Set<string>(), 0, true, issue, 'edit/block'))) return false;
    } else if (block !== undefined) return false;
    if (action === 'flow-step-update') {
      const original = record(value.before) && Array.isArray(value.before.blocks)
        ? findResearchBlock(value.before.blocks as Parameters<typeof findResearchBlock>[0], String(edit.blockId))?.block : undefined;
      if (original?.type !== 'flow' || !original.steps.some(step => step.id === edit.stepId)) return false;
    }
    if (action === 'symbol-save') validateAiFields(edit.fields, aiSymbolFields);
    if (action === 'term-save') validateAiFields(edit.fields, aiTermFields);
    if (action === 'literature-save') validateAiFields(edit.fields, aiLiteratureFields);
    if (action === 'note-update') validateAiFields(edit.fields, aiNoteFields);
    if (action === 'map-create' || action === 'map-update') validateAiFields(edit.fields, aiMapFields);
    if (action === 'relation-save') validateAiFields(edit.fields, aiRelationFields, ['source', 'target', 'kind', 'description']);
    return true;
  } catch (error) { return fieldIssue(issue, error); }
}
function mapWorkspaceSnapshot(value: unknown, legacy = false): boolean {
  if (!record(value)) return false;
  if (legacy) return snapshotFields(value, { version: { const: 1 }, open: { type: 'boolean' }, scope: { enum: ['local', 'topic', 'global'] }, topicId: snapshotString, depth: { type: 'number' },
    expandedNoteIds: snapshotList(snapshotString), showAllBlocks: { type: 'boolean' }, selectedNodeId: snapshotString, ...snapshotKnowledge,
    topics: snapshotList(aiObject({ id: snapshotString, title: snapshotString, noteIds: snapshotList(snapshotString) }, ['id', 'title', 'noteIds'])),
    layouts: { type: 'object', additionalProperties: aiMapFields.view.properties.layout },
  }, ['version', 'open', 'scope', 'topicId', 'depth', 'expandedNoteIds', 'showAllBlocks', 'annotations', 'relations', 'topics', 'layouts']);
  if (!snapshotFields(value, { version: { const: 1 }, activeMapId: snapshotString, documents: snapshotList({ type: 'object' }), deletedMapIds: snapshotList(snapshotString),
    unresolvedKnowledge: aiObject(snapshotKnowledge, ['annotations', 'relations']), noteViewOpen: { type: 'boolean' },
    noteViews: { type: 'object', additionalProperties: aiObject({ ...aiMapFields.view.properties, depth: { type: 'number' } }, ['expandedNoteIds', 'showAllBlocks', 'layout', 'depth']) },
  }, ['version', 'activeMapId', 'documents', 'deletedMapIds', 'noteViewOpen', 'noteViews'])) return false;
  const docs = value.documents as Record<string, unknown>[];
  return docs.length > 0 && new Set(docs.map(doc => doc.id)).size === docs.length && docs.every(doc => snapshotId(doc.id) && nativeSnapshot(doc, 'map', doc.id)) && docs.some(doc => doc.id === value.activeMapId);
}
function storedEffects(value: unknown, target: AiNativeTarget, targetId: string, before: unknown, after: unknown): value is AiNativeEffect[] {
  if (!Array.isArray(value) || !value.length || value.length > 1000) return false;
  const keys = new Set<string>();
  let primary = false;
  const valid = value.every(effect => {
    if (!record(effect)) return false;
    const key = `${effect.collection}:${effect.id ?? ''}`;
    if (keys.has(key) || nativeFingerprint(effect.before) === nativeFingerprint(effect.after)) return false;
    keys.add(key);
    if (effect.collection === 'theoryMaps' || effect.collection === 'theoryMap') {
      if (!['note', 'map'].includes(target) || Object.keys(effect).some(key => !['collection', 'before', 'after'].includes(key))) return false;
      if (!(effect.before === null || mapWorkspaceSnapshot(effect.before, effect.collection === 'theoryMap')) || !(effect.after === null || mapWorkspaceSnapshot(effect.after, effect.collection === 'theoryMap'))) return false;
      if (target === 'map' && effect.collection === 'theoryMaps') {
        const document = (workspace: unknown) => record(workspace) && Array.isArray(workspace.documents) ? workspace.documents.find(doc => record(doc) && doc.id === targetId) ?? null : null;
        primary = nativeFingerprint(document(effect.before)) === nativeFingerprint(before) && nativeFingerprint(document(effect.after)) === nativeFingerprint(after);
      }
      return true;
    }
    const entityTarget = effect.collection === 'notes' ? 'note' : effect.collection === 'symbols' ? 'symbol' : effect.collection === 'terms' ? 'term' : effect.collection === 'literature' ? 'literature' : null;
    if (!entityTarget || Object.keys(effect).some(key => !['collection', 'id', 'before', 'after', 'index'].includes(key)) || !snapshotId(effect.id) || !Number.isSafeInteger(effect.index) || (effect.index as number) < 0 || (effect.index as number) > 10000 ||
      !(effect.before === null || nativeSnapshot(effect.before, entityTarget, effect.id)) || !(effect.after === null || nativeSnapshot(effect.after, entityTarget, effect.id))) return false;
    if (entityTarget === target && effect.id === targetId) {
      primary = nativeFingerprint(effect.before) === nativeFingerprint(before) && nativeFingerprint(effect.after) === nativeFingerprint(after);
      return primary;
    }
    if (entityTarget !== 'note' || !record(effect.before) || !record(effect.after)) return false;
    if (effect.before.reviewStatus !== effect.after.reviewStatus && !(effect.before.reviewStatus === 'reviewed' && effect.after.reviewStatus === 'pending')) return false;
    const migrated = ['note', 'map'].includes(target) && effect.before.theory === undefined;
    const sideEffect = (note: Record<string, unknown>) => ({ ...note, reviewStatus: undefined, ...(migrated ? { theory: undefined } : {}) });
    return nativeFingerprint(sideEffect(effect.before)) === nativeFingerprint(sideEffect(effect.after));
  });
  return valid && primary;
}
function storedProposal(value: unknown, libraryId: string, issue?: SnapshotIssue): value is AiProposal {
  if (!record(value) || value.libraryId !== libraryId || !text(value.id, 1000) || !text(value.targetId, 1000) || !text(value.title, 300) || !text(value.content, AI_MAX_CONTENT) || (value.kind === 'delete-text' ? value.content !== '' : !value.content.trim())) return false;
  if (value.kind === 'native') return storedNativeProposal(value, issue);
  if (value.kind === 'term') return termSnapshot(value.term, value.targetId) && (value.before === null || termSnapshot(value.before, value.targetId));
  if (!['create', 'append', 'replace-text', 'delete-text'].includes(value.kind as string)) return false;
  if (value.kind === 'create') return value.before === null &&
    (value.library === undefined || value.library === 'foundation' || value.library === 'research');
  return noteSnapshot(value.before, value.targetId) && (!['replace-text', 'delete-text'].includes(value.kind as string) || text(value.blockId, 1000));
}
function storedChange(value: unknown, libraryId: string, proposals: AiProposal[]): value is AiChange {
  if (!record(value) || value.libraryId !== libraryId || !text(value.proposalId, 1000) || !text(value.targetId, 1000) || !text(value.after, AI_SNAPSHOT_CHAR_LIMIT) || (value.baseline !== undefined && !text(value.baseline, AI_SNAPSHOT_CHAR_LIMIT))) return false;
  try {
    const after = JSON.parse(value.after);
    if (value.effects !== undefined) {
      const target = value.target as AiNativeTarget;
      if (!['note', 'folder', 'symbol', 'term', 'literature', 'map'].includes(target) || !(value.before === null || nativeSnapshot(value.before, target, value.targetId)) ||
        !(after === null || nativeSnapshot(after, target, value.targetId, false))) return false;
      if (value.baseline !== undefined) {
        const baseline = JSON.parse(value.baseline as string);
        if (!(baseline === null || nativeSnapshot(baseline, target, value.targetId, false))) return false;
      }
      if (target === 'folder') {
        const proposal = proposals.find(item => item.id === value.proposalId);
        if (proposal?.kind !== 'native' || proposal.target !== 'folder' || !Array.isArray(value.effects)) return false;
        const expected = replayStoredFolderEdit(proposal.edit);
        const primary = expected.find(effect => effect.collection === 'folders' && effect.id === value.targetId);
        if (!primary || nativeFingerprint(primary.before) !== nativeFingerprint(value.before) || nativeFingerprint(primary.after) !== nativeFingerprint(after)) return false;
        // Indices refer to the complete library, the frozen baseline omits unrelated branches.
        return expected.length === value.effects.length && value.effects.every((effect, index) => record(effect) &&
          Number.isSafeInteger(effect.index) && (effect.index as number) >= 0 && (effect.index as number) <= 10000 &&
          nativeFingerprint([effect]) === nativeFingerprint([{ ...expected[index], index: effect.index }]));
      }
      return storedEffects(value.effects, target, value.targetId, value.before, after);
    }
    if (value.target === 'term') return termSnapshot(after, value.targetId) && (value.before === null || termSnapshot(value.before, value.targetId));
    return value.target === 'note' && noteSnapshot(after, value.targetId, false) && (value.before === null || noteSnapshot(value.before, value.targetId));
  } catch { return false; }
}
/** Run the ordinary recovery check first, diagnosing only failed submissions. */
export function externalReviewProblem(libraryId: string, session: AiSession): string | undefined {
  if (!session || session.libraryId !== libraryId) return '送审失败，资料库标识 libraryId 不匹配。';
  if (restoreAiSessionSnapshot(libraryId, session)) return;
  if (!Array.isArray(session.proposals) || session.proposals.length > AI_SESSION_PROPOSAL_LIMIT)
    return `送审失败，proposals 应为最多 ${AI_SESSION_PROPOSAL_LIMIT} 项的数组。`;
  for (const [index, proposal] of session.proposals.entries()) {
    const issue = { path: 'proposal' };
    const id = typeof proposal?.id === 'string' && /^[\w:-]{1,100}$/.test(proposal.id) ? '（' + proposal.id + '）' : '';
    if (storedProposal(proposal, libraryId, issue)) continue;
    return `送审失败，第 ${index + 1} 项建议${id}的 ${issue.path} 未通过校验。请核对该项后重试。`;
  }
  if (!strings(session.sourceIds, 1000)) return '送审失败，sourceIds 格式无效或超过 1000 项。';
  return '送审失败，提交的 AI 会话数据未通过校验。';
}

/** Share the same validation for the active v1 slot and archived conversations. */
export function restoreAiSession(libraryId: string, value: string): AiSession | null {
  try {
    if (!value || value.length > AI_SESSION_CHAR_LIMIT) return null;
    return restoreAiSessionSnapshot(libraryId, JSON.parse(value));
  } catch { return null; }
}

export function restoreAiSessionSnapshot(libraryId: string, value: unknown): AiSession | null {
  try {
    const session = value as AiSession;
    if (session.version !== 1 || session.libraryId !== libraryId || typeof session.output !== 'string' || session.output.length > 100000 ||
      !['idle', 'running', 'interrupted', 'cancelled', 'complete', 'partial', 'error'].includes(session.status) ||
      !contextKey(session.contextKey) || !Array.isArray(session.history) || session.history.length > AI_CHAT_MESSAGE_LIMIT || session.history.some(message => !record(message) || !['user', 'assistant'].includes(message.role) || !text(message.content, 100000) || !contextKey(message.contextKey) || (message.providerName !== undefined && !text(message.providerName, 300)) || (message.model !== undefined && !text(message.model, 300))) ||
      !Array.isArray(session.proposals) || session.proposals.length > AI_SESSION_PROPOSAL_LIMIT || session.proposals.some(proposal => !storedProposal(proposal, libraryId)) ||
      !Array.isArray(session.changes) || session.changes.length > AI_SESSION_PROPOSAL_LIMIT || session.changes.some(change => !storedChange(change, libraryId, session.proposals)) ||
      !strings(session.appliedIds, AI_SESSION_PROPOSAL_LIMIT) || !strings(session.tools, AI_MAX_TOOL_CALLS) || !strings(session.sourceIds, 1000) ||
      !text(session.error, 1000) || !text(session.providerName, 300) || !text(session.model, 300) ||
      !Number.isFinite(session.usage?.inputTokens) || session.usage.inputTokens < 0 || !Number.isFinite(session.usage?.outputTokens) || session.usage.outputTokens < 0) return null;
    if (session.changes.some(change => {
      const proposal = session.proposals.find(item => item.id === change.proposalId);
      return proposal?.kind === 'native' && (change.target !== proposal.target || change.targetId !== proposal.targetId ||
        (change.baseline !== undefined && change.baseline !== nativeFingerprint(proposal.before)));
    })) return null;
    const available = new Set(session.proposals.map(proposal => proposal.id)), claimed = new Set<string>();
    const draftImages = restoreAiImages(session.draftImages ?? []);
    if (!draftImages) return null;
    let imageSize = aiImageSize(draftImages);
    const history: AiConversationMessage[] = session.history.map(message => {
      const images = restoreAiImages(message.images ?? []);
      if (!images || (images.length && message.role !== 'user')) throw new Error('Invalid chat images');
      imageSize += aiImageSize(images);
      if (imageSize > AI_CONVERSATION_IMAGE_LIMIT) throw new Error('Chat images exceed the conversation limit');
      const activity = restoredReplyActivity(message, available, claimed);
      const selection = message.role === 'user' ? restoreAiTextSelection(message.selection, libraryId) : undefined;
      const materialIds = message.role === 'user' ? restoreAiMaterialIds(message.materialIds) : undefined;
      const references = message.role === 'user' ? restoreAiReferences(message.references) : undefined;
      const pinnedReferences = message.role === 'user' ? restoreAiReferences(message.pinnedReferences) : undefined;
      const inlineReferences = message.role === 'user' ? restoreAiInlineReferences(message.inlineReferences, message.content) : undefined;
      const invalidReferences = message.role === 'user' && (message.inlineReferencesInvalid === true
        || message.inlineReferences !== undefined && !inlineReferences || message.pinnedReferences !== undefined && !pinnedReferences
        || [...(pinnedReferences ?? []), ...(inlineReferences ?? []).map(item => item.reference)].some(item => !references?.some(reference => reference.kind === item.kind && reference.id === item.id)));
      const skillIds = message.role === 'user' ? restoreAiSkillIds(message.skillIds) : undefined;
      return { role: message.role, content: message.content, ...(images.length ? { images } : {}),
        ...(text(message.id, 100) && /^[\w-]+$/.test(message.id) ? { id: message.id } : {}),
        ...(message.role === 'assistant' && ['running', 'complete', 'partial', 'error', 'cancelled', 'interrupted'].includes(message.status ?? '') ? { status: message.status === 'running' ? 'interrupted' : message.status } : {}),
        ...(message.role === 'user' && strings(message.referenceNames, 12, 180) ? { referenceNames: message.referenceNames } : {}),
        ...(inlineReferences ? { inlineReferences } : {}),
        ...(pinnedReferences ? { pinnedReferences } : {}), ...(invalidReferences ? { inlineReferencesInvalid: true } : {}),
        ...(message.role === 'user' && typeof message.libraryScope === 'boolean' ? { libraryScope: message.libraryScope } : {}),
        ...(selection ? { selection } : {}), ...(materialIds ? { materialIds } : {}), ...(references ? { references } : {}), ...(skillIds ? { skillIds } : {}), ...(message.role === 'user' && strings(message.skillNames, 6, 100) ? { skillNames: message.skillNames } : {}), ...(message.role === 'user' && message.libraryGuidance === true ? { libraryGuidance: true } : {}), ...(message.contextKey ? { contextKey: message.contextKey } : {}), ...(message.providerName ? { providerName: message.providerName } : {}), ...(message.model ? { model: message.model } : {}), ...(activity ? { activity } : {}) };
    });
    const request = session.lastRequest, lastUser = history.findLast(message => message.role === 'user');
    const rawLastUser = session.history.findLast(message => message.role === 'user');
    const requestSupport = restoreAiTaskSupport(request?.support);
    const requestInline = request && lastUser ? restoreAiInlineReferences(request.inlineReferences ?? [], lastUser.content) : undefined;
    const messageInline = rawLastUser ? restoreAiInlineReferences(rawLastUser.inlineReferences ?? [], rawLastUser.content) : undefined;
    const inlineSnapshotValid = !!requestInline && !!messageInline && JSON.stringify(requestInline) === JSON.stringify(messageInline)
      && requestInline.every(item => requestSupport?.references.some(reference => reference.kind === item.reference.kind && reference.id === item.reference.id));
    const lastRequest = record(request) && text(request.messageId, 100) && lastUser?.id === request.messageId &&
      text(request.providerId, 300) && !!request.providerId && text(request.model, 300) && !!request.model &&
      strings(request.noteIds, 1000) && new Set(request.noteIds).size === request.noteIds.length &&
      text(request.contextKey, 64) && /^[a-f0-9]{64}$/.test(request.contextKey) && request.contextKey === lastUser.contextKey &&
      request.scopeKey === aiRequestScopeKey(request.noteIds, lastUser.selection) && typeof request.baseline === 'string' && /^[a-f0-9]{64}$/.test(request.baseline) && (!lastUser.selection || request.noteIds.length === 1 && request.noteIds[0] === lastUser.selection.noteId)
      && (request.memoryInstructions === undefined || text(request.memoryInstructions, 4000))
      && (request.support === undefined || !!requestSupport)
      && (lastUser.libraryScope === true) === (requestSupport?.scope === 'library')
      && (lastUser.libraryScope === undefined || requestSupport?.scope === (lastUser.libraryScope ? 'library' : 'references'))
      && (!(lastUser.references?.length || lastUser.skillIds?.length || lastUser.libraryGuidance) || request.support !== undefined)
      && inlineSnapshotValid
      && !lastUser.inlineReferencesInvalid
      ? { messageId: request.messageId, providerId: request.providerId, model: request.model, noteIds: request.noteIds, contextKey: request.contextKey, scopeKey: request.scopeKey, baseline: request.baseline, ...(text(request.memoryInstructions, 4000) ? { memoryInstructions: request.memoryInstructions } : {}), ...(requestSupport ? { support: requestSupport } : {}), ...(request.inlineReferences ? { inlineReferences: requestInline! } : {}), ...(text(request.editTaskId, 1000) ? { editTaskId: request.editTaskId } : {}) } : undefined;
    const checkpoint = lastRequest && restoreAiTaskCheckpoint(session.checkpoint, libraryId, lastRequest, session.proposals.map(item => item.id));
    const restoredTask = restoreAiEditTask(session.editTask, session.proposals);
    const editTask = restoredTask && lastRequest?.editTaskId === restoredTask.id && lastRequest.contextKey === restoredTask.contextKey && lastRequest.noteIds.length === 1 && lastRequest.noteIds[0] === restoredTask.noteId && !lastUser?.selection ? restoredTask : undefined;
    const reviewGroups = record(session.sectionReviewGroups) ? Object.fromEntries(Object.entries(session.sectionReviewGroups).filter(([id, group]) => available.has(id) && text(group, 100) && /^[\w-]+$/.test(group))) : undefined;
    const selection = restoreAiTextSelection(session.selection, libraryId);
    const materials = session.materials === undefined ? undefined : restoreAiMaterials(session.materials, libraryId);
    const activeMaterialIds = restoreAiMaterialIds(session.activeMaterialIds);
    const edit = session.messageEdit;
    const validEdit = record(edit) && Number.isInteger(edit.index) && typeof edit.index === 'number' && edit.index >= 0 && history[edit.index]?.role === 'user' &&
      history[edit.index].content.length <= 12000 && text(edit.content, 12000);
    const editedInline = validEdit && edit.inlineReferences !== undefined ? restoreAiInlineReferences(edit.inlineReferences, edit.content) : undefined;
    const messageEdit = validEdit ? { index: edit.index, content: edit.content,
      ...(editedInline ? { inlineReferences: editedInline } : history[edit.index].inlineReferences ? { inlineReferences: reconcileAiInlineReferences(history[edit.index].content, edit.content, history[edit.index].inlineReferences!) } : {}),
      ...(edit.inlineReferencesInvalid === true || edit.inlineReferences !== undefined && !editedInline
        || edit.inlineReferences === undefined && (history[edit.index].inlineReferencesInvalid || session.history[edit.index].inlineReferences !== undefined && !history[edit.index].inlineReferences) ? { inlineReferencesInvalid: true } : {}) } : undefined;
    const draftInline = restoreAiInlineReferences(session.inlineReferences, session.draft ?? '');
    const mergedIds = strings(session.mergedIds, AI_SESSION_PROPOSAL_LIMIT) ? [...new Set(session.mergedIds)].filter(id => available.has(id) && session.appliedIds.includes(id) && !session.changes.some(change => change.proposalId === id)) : [];
    const externalReview = restoreExternalReview(session.externalReview, available);
    const approvals = { appliedIds: session.appliedIds, changes: session.changes, mergedIds };
    return { version: 1, libraryId, status: session.status === 'running' ? 'interrupted' : session.status,
      ...(session.contextKey ? { contextKey: session.contextKey } : {}),
      ...(text(session.conversationId, 100) && /^[\w-]+$/.test(session.conversationId) ? { conversationId: session.conversationId } : {}),
      ...(text(session.conversationTitle, 300) ? { conversationTitle: session.conversationTitle } : {}),
      ...(externalReview ? { externalReview } : {}),
      ...(text(session.updatedAt, 40) && Number.isFinite(Date.parse(session.updatedAt)) ? { updatedAt: session.updatedAt } : {}),
      ...(text(session.draft, 12000) ? { draft: session.draft } : {}),
      ...(draftImages.length ? { draftImages } : {}),
      ...(session.longEdit === true ? { longEdit: true } : {}), ...(editTask ? { editTask } : {}),
      ...(reviewGroups && Object.keys(reviewGroups).length ? { sectionReviewGroups: reviewGroups } : {}),
      ...(text(session.memoryInstructions, 4000) ? { memoryInstructions: session.memoryInstructions } : {}),
      ...(restoreAiReferences(session.references) ? { references: restoreAiReferences(session.references) } : {}),
      ...(session.referenceMode === 'auto' || session.referenceMode === 'explicit' ? { referenceMode: session.referenceMode }
        : session.referenceMode !== undefined || session.libraryScope !== undefined || session.references?.length || session.inlineReferences?.length || session.selection || session.references !== undefined && !restoreAiReferences(session.references) ? { referenceMode: 'explicit' as const } : {}),
      ...(session.libraryScope === true ? { libraryScope: true } : {}),
      ...(draftInline ? { inlineReferences: draftInline } : {}),
      ...(session.inlineReferencesInvalid === true || session.inlineReferences !== undefined && !draftInline ? { inlineReferencesInvalid: true } : {}),
      ...(restoreAiSkillIds(session.skillIds) ? { skillIds: restoreAiSkillIds(session.skillIds) } : {}),
      ...(restoreAiFailure(session.failure) ? { failure: restoreAiFailure(session.failure) } : {}),
      ...(restoreAiExecutionSteps(session.steps) ? { steps: restoreAiExecutionSteps(session.steps) } : {}),
      ...(restoreAiRunMetrics(session.metrics) ? { metrics: restoreAiRunMetrics(session.metrics) } : {}),
      ...(['thinking', 'tool', 'responding', 'review', 'complete', 'partial'].includes(session.phase ?? '') ? { phase: session.phase } : {}),
      ...(messageEdit ? { messageEdit } : {}),
      ...(materials ? { materials } : {}), ...(activeMaterialIds ? { activeMaterialIds } : {}),
      ...(selection ? { selection } : {}), ...(lastRequest ? { lastRequest } : {}),
      ...(checkpoint ? { checkpoint } : {}), ...(['complete', 'budget', 'stalled'].includes(session.finishReason ?? '') ? { finishReason: session.finishReason } : {}),
      output: session.output, history,
      tools: session.tools, sourceIds: session.sourceIds, proposals: session.proposals, changes: session.changes, appliedIds: session.appliedIds,
      ...(session.mergedIds !== undefined ? { mergedIds } : {}),
      ...(session.rejectedIds !== undefined ? { rejectedIds: strings(session.rejectedIds, AI_SESSION_PROPOSAL_LIMIT) ? [...new Set(session.rejectedIds)].filter(id => available.has(id) && !isAiProposalApplied(approvals, id)) : [] } : {}),
      error: session.error, providerName: session.providerName, model: session.model,
      usageHistory: restoreAiUsageHistory(session),
      usage: { inputTokens: session.usage.inputTokens, outputTokens: session.usage.outputTokens, ...restoreAiCachedUsage(session.usage) } };
  } catch { return null; }
}
export function readAiSession(libraryId: string, storage: Pick<Storage, 'getItem'>): AiSession {
  try { return restoreAiSession(libraryId, storage.getItem(legacyAiSessionKey(libraryId)) ?? '') ?? createAiSession(libraryId); }
  catch { return createAiSession(libraryId); }
}
export function writeAiSession(session: AiSession, storage: Pick<Storage, 'setItem'>): void {
  try {
    const text = JSON.stringify(session);
    if (text.length > AI_SESSION_CHAR_LIMIT || session.history.length > AI_CHAT_MESSAGE_LIMIT) throw new Error('limit');
    storage.setItem(legacyAiSessionKey(session.libraryId), text);
  } catch { throw new Error('AI 会话未能保存，请保持窗口打开。'); }
}
