import { findResearchBlock, flattenResearchBlocks, getResearchBlockContainer, researchContainerId, updateResearchBlockTree } from '../domain/researchBlockTree.ts';
import { applyResearchNoteMetadata, getResearchNoteMetadata } from '../domain/researchFrontmatter.ts';
import { blockContentReferences, noteEmbedSelectionError } from '../domain/researchNoteEmbed.ts';
import { restoreRemovedResearchBlock, updateResearchNote, type ResearchNote, type ResearchNotebookBlock, type ResearchNotebookState } from '../domain/researchNotebook.ts';
import { patchDiagramGraph } from './diagramEdits.ts';
import type { Graph } from 'megraph-commands';
import { mergeIndependentAiText } from './diff.ts';
import { normalizeSpacerHeight } from '../domain/researchDecoration.ts';
import { noteEditDependenciesUnchanged, retainedPosition } from './editDependencies.ts';
import { checkedBlock, createdNote, guardRemovedContent, insertedTab, nativeEditTarget, nativeEntity, nativeFingerprint, runNativeEdit, type AiNativeEdit, type AiNativeEntity } from './nativeEdits.ts';
import type { AiNativeProposal } from './nativeProposals.ts';
import { isFolderAction } from './nativeSchema.ts';
import { applyAiProposal, undoAiChange, type AiChange } from './proposals.ts';
import type { ReviewFields } from './reviewEvents.ts';

const same = (a: unknown, b: unknown) => nativeFingerprint(a) === nativeFingerprint(b);
const asRecord = (value: unknown): ReviewFields => value && typeof value === 'object' ? value as ReviewFields : {};
const expression = ['tex', 'parts', 'layout'];
const freeText = new Set(['abstract','text','title','caption','conditions','description','notes','meaning','scope']);
const entryCollections = { literature: 'literature', symbol: 'symbols', term: 'terms' } as const;
type EntryTarget = keyof typeof entryCollections;
function entryTarget(edit: AiNativeEdit) {
  const prefix = edit.action.split('-')[0];
  return Object.hasOwn(entryCollections, prefix) ? prefix as EntryTarget : undefined;
}
export const missingTarget = '原笔记、内容行、标签页或步骤已移除，不能直接应用。';
export const movedTarget = '内容类型、所属分区或位置已变化，请核对原位置。';
export const overlap = '同一处内容有不同改动，请选择保留的版本。';

export function reviewBlockId(edit: AiNativeEdit) {
  return edit.action === 'block-insert' ? edit.generatedId : edit.blockId!;
}

/** Fields with coupled semantics must be reviewed together. Separate step and style fields remain independent. */
export function reviewAddresses(edit: AiNativeEdit) {
  if (isFolderAction(edit.action)) return [JSON.stringify(['folder', nativeEditTarget(edit).id, 'structure'])];
  if (edit.action === 'note-create') return [JSON.stringify([edit.generatedId, 'create'])];
  const kind = entryTarget(edit);
  if (kind) {
    const target = edit.entryId ?? edit.generatedId;
    const fields = edit.action.endsWith('-delete') ? ['delete'] : Object.keys(edit.fields);
    return [...new Set(fields.map(field => JSON.stringify([kind, target, field === 'aliasEntries' ? 'aliases' : field])))];
  }
  if (edit.action.startsWith('tab-')) {
    const tabId = edit.action === 'tab-insert' ? edit.generatedId : edit.tabId;
    return [JSON.stringify([edit.noteId, edit.blockId, 'tab', tabId, edit.action])];
  }
  const root = [edit.noteId, reviewBlockId(edit), edit.stepId];
  const keys = edit.action === 'block-insert' ? ['insert'] : Object.keys(edit.fields).flatMap(key => {
    if (key === 'graphPatch') return ['graph'];
    if (expression.includes(key)) return ['expression'];
    if (key === 'height' || key === 'kind' && ['spacer', 'pageBreak'].includes(String(edit.fields.kind))) return ['decoration'];
    if (key === 'appearance') return Object.keys(asRecord(edit.fields.appearance)).map(field => 'appearance.' + field);
    return [key];
  });
  return [...new Set(keys.length ? keys : ['block'])].map(key => JSON.stringify([...root, key]));
}

function subject(block: ResearchNotebookBlock | undefined, edit: AiNativeEdit) {
  if (edit.action.startsWith('tab-')) {
    const id = edit.action === 'tab-insert' ? edit.generatedId : edit.tabId;
    return block?.type === 'examples' ? block.tabs.find(tab => tab.id === id) : undefined;
  }
  if (edit.action === 'flow-step-update')
    return block?.type === 'flow' ? block.steps.find(step => step.id === edit.stepId) : undefined;
  return block;
}

function metadata(note: ResearchNote): ReviewFields {
  return { ...getResearchNoteMetadata(note), folderId: note.folderId ?? '', frontmatter: note.frontmatter ?? {}, basisNoteIds: note.basisNoteIds ?? [] };
}

export function versionFields(note: ResearchNote | Record<string, unknown> | null | undefined, edit: AiNativeEdit): ReviewFields {
  if (isFolderAction(edit.action)) {
    const folder = asRecord(note);
    return note ? { name: folder.name, library: folder.library, parentId: folder.parentId ?? '', order: folder.order } : {};
  }
  if (edit.action === 'note-create' || edit.action === 'note-delete') return note
    ? { title: note.title, library: note.library, ...(note.folderId ? { folderId: note.folderId } : {}), tags: note.tags ?? [], blocks: note.blocks } : {};
  if (entryTarget(edit)) return note ? Object.fromEntries(Object.entries(note).filter(([key]) => key !== 'id')) : {};
  if (!note || !Array.isArray(note.blocks)) return {};
  if (edit.action === 'note-update') {
    const values = metadata(note as ResearchNote);
    return Object.fromEntries(Object.keys(edit.fields).map(key => [key, values[key] ?? null]));
  }
  const location = findResearchBlock(note.blocks, reviewBlockId(edit));
  const block = location?.block;
  const value = subject(block, edit);
  if (!value) return {};
  if (edit.action === 'tab-update') return { title: asRecord(value).title };
  if (edit.action === 'tab-insert' || edit.action === 'tab-delete') return { tab: value };
  if (edit.action === 'block-insert' || edit.action === 'block-delete') return { block: value };
  if (edit.action === 'block-move' && location)
    return { container: location.container ?? null, beforeBlockId: location.siblings[location.index + 1]?.id ?? null };
  if (edit.action === 'tab-move' && block?.type === 'examples')
    return { beforeTabId: block.tabs[block.tabs.findIndex(tab => tab.id === edit.tabId) + 1]?.id ?? null };
  const keys = new Set(Object.keys(edit.fields));
  if (block?.type === 'diagram' && keys.delete('graphPatch')) keys.add('graph');
  if (block?.type === 'formula' && expression.some(key => keys.has(key))) expression.forEach(key => keys.add(key));
  if (block?.type === 'decoration' && (keys.has('kind') || keys.has('height'))) { keys.add('kind'); keys.add('height'); }
  return Object.fromEntries([...keys].map(key => [key, asRecord(value)[key] ?? null]));
}

export function versionPair(change: AiChange, edit: AiNativeEdit) {
  const kind = entryTarget(edit);
  const collection = kind ? entryCollections[kind] : change.target === 'folder' ? 'folders' : 'notes';
  const effect = change.effects?.find(item => 'id' in item && item.collection === collection && item.id === change.targetId);
  return { before: versionFields(change.before as ResearchNote, edit),
    after: versionFields((effect ? effect.after : JSON.parse(change.after)) as ResearchNote, edit) };
}

export function canMergeField(key: string, value: unknown) {
  return freeText.has(key) && typeof value === 'string';
}

// Changing a spacer into a break removes its height. Treat them as one value
// so a concurrent resize is never lost, and undo restores the original size.
function decorationFields(base: ReviewFields, patch: ReviewFields) {
  const kind = patch.kind ?? base.kind;
  return { kind, height: kind === 'spacer' ? normalizeSpacerHeight(patch.height ?? base.height) : undefined };
}

/** Preserve current fields absent from the patch, even if the writer sent a complete form. */
function reconcile(base: ReviewFields, current: ReviewFields, proposed: ReviewFields,
  allowOverlap: boolean, text?: Record<string, string>, formula = false) {
  const result: ReviewFields = {};
  if (base.type === 'decoration' && ('kind' in proposed || 'height' in proposed)) {
    const requested = decorationFields(base, proposed), original = decorationFields(base, {}), active = decorationFields(current, {});
    if (!same(requested, original) && !same(requested, active)) {
      if (!allowOverlap && !same(original, active)) throw new Error(overlap);
      if (requested.kind !== active.kind) result.kind = requested.kind;
      if (requested.height !== undefined) result.height = requested.height;
    }
    const { kind: _kind, height: _height, ...other } = proposed;
    proposed = other;
  }
  const hasExpression = formula && expression.some(key => key in proposed);
  if (hasExpression) {
    const supplied = proposed;
    proposed = { ...Object.fromEntries(expression.map(key => [key, base[key]])), ...supplied };
    const expr = (fields: ReviewFields) => expression.map(key => fields[key]);
    if (!same(expr(current), expr(base)) && !same(expr(current), expr(proposed)) && !same(expr(base), expr(proposed)) && !allowOverlap)
      throw new Error(overlap);
    if (!same(expr(base), expr(proposed)) && !same(expr(current), expr(proposed)))
      for (const key of expression) if (key in supplied) result[key] = proposed[key];
  }
  for (const [key, value] of Object.entries(proposed)) {
    if (hasExpression && expression.includes(key)) continue;
    if (text && Object.hasOwn(text, key)) {
      if (!allowOverlap || !canMergeField(key, value) || typeof text[key] !== 'string') throw new Error(overlap);
      if (text[key] !== current[key]) result[key] = text[key];
      continue;
    }
    if (same(value, current[key]) || same(value, base[key])) continue;
    if (key === 'appearance' && value && typeof value === 'object') {
      const nested = reconcile(asRecord(base[key]), asRecord(current[key]), asRecord(value), allowOverlap);
      if (Object.keys(nested).length) result[key] = nested;
      continue;
    }
    if (!same(base[key], current[key])) {
      const a = base[key], b = current[key];
      const merged = typeof a === 'string' && typeof b === 'string' && typeof value === 'string' && freeText.has(key)
        ? mergeIndependentAiText(a, b, value) : undefined;
      if (merged !== undefined) { if (merged !== b) result[key] = merged; continue; }
      if (!allowOverlap) throw new Error(overlap);
    }
    result[key] = value;
  }
  return result;
}

export function suggestedFields(proposal: AiNativeProposal): ReviewFields {
  const { edit } = proposal;
  if (edit.action === 'note-create') return versionFields(createdNote(edit), edit);
  if (edit.action.endsWith('-delete')) return {};
  if (edit.action === 'folder-create') return { library: 'research', parentId: '', ...edit.fields };
  if (edit.action === 'folder-move') {
    const { order: _order, ...base } = versionFields(asRecord(proposal.before), edit);
    return { ...base, beforeFolderId: null, ...edit.fields };
  }
  if (edit.action === 'block-move') return { container: edit.container ?? null, beforeBlockId: edit.beforeBlockId ?? null };
  if (edit.action === 'tab-move') return { beforeTabId: edit.beforeTabId ?? null };
  if (entryTarget(edit)) return { ...versionFields(asRecord(proposal.before), edit), ...edit.fields };
  if (edit.action === 'tab-update') return { title: edit.title };
  if (edit.action === 'tab-insert') return { tab: insertedTab(edit) };
  if (edit.action === 'block-insert') return { block: edit.block };
  const base = versionFields(proposal.before as ResearchNote, edit);
  if (edit.action === 'block-update' && edit.fields.graphPatch) {
    const { graphPatch, ...fields } = edit.fields;
    return { ...base, ...fields, graph: patchDiagramGraph(base.graph as Graph, graphPatch) };
  }
  return { ...base, ...edit.fields,
    ...((base.kind === 'spacer' || base.kind === 'pageBreak') && 'height' in base ? decorationFields(base, edit.fields) : {}),
    ...(edit.fields.appearance ? { appearance: { ...asRecord(base.appearance), ...asRecord(edit.fields.appearance) } } : {}) };
}

function tabGroups(before: ResearchNote, current: ResearchNote, edit: AiNativeEdit) {
  const original = findResearchBlock(before.blocks, edit.blockId!)?.block;
  const active = findResearchBlock(current.blocks, edit.blockId!)?.block;
  if (original?.type !== 'examples' || active?.type !== 'examples') throw new Error(missingTarget);
  // Compare the group's path/section here. The page title is the value being merged.
  if (!noteEditDependenciesUnchanged(before, current, { action: 'block-update', blockId: edit.blockId, fields: {} }))
    throw new Error(movedTarget);
  return { original, active };
}

function tabRename(before: ResearchNote, current: ResearchNote, edit: AiNativeEdit, requested: string | undefined,
  resolve: boolean, text?: Record<string, string>) {
  const { original, active } = tabGroups(before, current, edit);
  const left = original.tabs.find(item => item.id === edit.tabId), right = active.tabs.find(item => item.id === edit.tabId);
  if (!left || !right) throw new Error(missingTarget);
  const title = resolve && text && Object.hasOwn(text, 'title') ? text.title : requested;
  if (title === right.title) return;
  // A name is one decision. Combining individual characters from two choices can invent a third name.
  if (left.title !== right.title && !resolve) throw new Error(overlap);
  return { ...edit, title };
}

/** Extra siblings shift indices. Only crossing a surviving sibling means the insertion was moved. */
function checkPosition(previous: { id: string }[], from: number, current: { id: string }[], to: number) {
  if (!retainedPosition(previous, from, current, to)) throw new Error(movedTarget);
}

function checkedLocation(before: ResearchNote, current: ResearchNote, edit: AiNativeEdit) {
  const left = findResearchBlock(before.blocks, edit.blockId!)?.block;
  const right = findResearchBlock(current.blocks, edit.blockId!)?.block;
  if (!subject(left, edit) || !subject(right, edit)) throw new Error(missingTarget);
  if (!noteEditDependenciesUnchanged(before, current, { ...edit, fields: {} })) throw new Error(movedTarget);
  return { left: asRecord(subject(left, edit)), right: asRecord(subject(right, edit)), block: right! };
}

function reconcileMetadata(before: ResearchNote, current: ResearchNote, fields: ReviewFields, resolve: boolean, text?: Record<string, string>) {
  const base = metadata(before), now = metadata(current);
  if (!resolve && 'library' in fields && !('folderId' in fields) && before.folderId !== current.folderId) throw new Error(overlap);
  // Two competing names should not be spliced together by the paragraph merge.
  if (!resolve && 'title' in fields && now.title !== base.title && fields.title !== base.title && now.title !== fields.title)
    throw new Error(overlap);
  return reconcile(base, now, fields, resolve, text);
}

function structuralChangeRequired(before: ResearchNote, current: ResearchNote, edit: AiNativeEdit) {
  const left = findResearchBlock(before.blocks, edit.blockId!)?.block;
  const right = findResearchBlock(current.blocks, edit.blockId!)?.block;
  const original = subject(left, edit), active = subject(right, edit);
  if (!original) throw new Error(missingTarget);
  if (!active) {
    if (edit.action !== 'block-delete' && edit.action !== 'tab-delete') throw new Error(missingTarget);
    // A missing parent is not the same as deleting the requested tab. Descendants
    // moved outside a deleted subtree must not silently count as deleted either.
    if (edit.action === 'tab-delete') tabGroups(before, current, edit);
    const children = 'type' in original ? [original] : 'blocks' in original ? original.blocks : [];
    if (flattenResearchBlocks(children).some(child => findResearchBlock(current.blocks, child.id))) throw new Error(movedTarget);
    return false;
  }
  if (edit.action.endsWith('-move') && same(versionFields(current, edit),
      edit.action === 'tab-move' ? { beforeTabId: edit.beforeTabId ?? null }
        : { container: edit.container ?? null, beforeBlockId: edit.beforeBlockId ?? null })) return false;
  if (!noteEditDependenciesUnchanged(before, current, edit)) {
    if (edit.action.endsWith('-delete') && !same(original, active)) throw new Error(overlap);
    throw new Error(movedTarget);
  }
  return true;
}

export function applyExternalEdit(state: ResearchNotebookState, proposal: AiNativeProposal, libraryId: string,
  allowOverlap = false, text?: Record<string, string>): { state: ResearchNotebookState; change?: AiChange } {
  const { edit, targetId } = proposal;
  if (proposal.libraryId !== libraryId) throw new Error('AI 建议属于其他资料库。');
  // Folder actions cover siblings and, on deletion, direct members. Never rebase a stale tree.
  if (proposal.target === 'folder' || isFolderAction(edit.action)) return applyAiProposal(state, proposal, libraryId);
  const kind = entryTarget(edit);
  if (kind) {
    if (proposal.target !== kind || nativeEditTarget(edit).id !== targetId || !!edit.entryId !== !!proposal.before)
      throw new Error(missingTarget);
    const collection = entryCollections[kind];
    const currentEntity = nativeEntity(state, kind, targetId);
    const deleting = edit.action.endsWith('-delete');
    const label = { symbol: '符号', term: '术语', literature: '文献' }[kind];
    if (deleting && (!proposal.before || !currentEntity || !same(currentEntity, proposal.before)))
      throw new Error('目标' + label + '已变化，请重新读取后再删除。');
    if (proposal.before && !currentEntity) throw new Error('目标' + label + '已不存在。');
    if (!proposal.before && currentEntity) {
      const withoutTarget = { ...state, [collection]: (state[collection] ?? []).filter(entry => entry.id !== targetId) };
      const expected = nativeEntity(runNativeEdit(withoutTarget, edit), kind, targetId);
      if (same(currentEntity, expected)) return { state };
      throw new Error('相同编号的' + label + '已存在且内容不同。');
    }
    let fields = { ...edit.fields };
    if (!deleting && proposal.before) {
      fields = reconcile(asRecord(proposal.before), asRecord(currentEntity), fields, allowOverlap, text);
      if (!Object.keys(fields).length) return { state };
    }
    const actual = { ...proposal, before: currentEntity, edit: { ...edit, fields } };
    const result = applyAiProposal(state, actual, libraryId);
    return { state: result.state, change: { ...result.change, baseline: nativeFingerprint(proposal.before) } };
  }
  const before = proposal.before as ResearchNote | null;
  const current = state.notes.find(note => note.id === targetId);
  if (edit.action === 'note-create') {
    if (proposal.libraryId !== libraryId || before !== null || edit.generatedId !== targetId) throw new Error(missingTarget);
    if (current) {
      if (!same(current, createdNote(edit))) throw new Error('相同编号的笔记已存在，无法新建。');
      return { state };
    }
    return applyAiProposal(state, proposal, libraryId);
  }
  if (!before || before.id !== targetId || !('blocks' in before) || proposal.target !== 'note' || edit.noteId !== targetId)
    throw new Error(missingTarget);
  if (edit.action === 'note-delete') {
    if (!current) return { state };
    if (!same(before, current)) throw new Error(overlap);
    return applyAiProposal(state, proposal, libraryId);
  }
  if (!current) throw new Error(missingTarget);
  let actualEdit = edit;
  if (edit.action === 'note-update') {
    const fields = reconcileMetadata(before, current, edit.fields, allowOverlap, text);
    if (!Object.keys(fields).length) return { state };
    actualEdit = { ...edit, fields };
  } else if (['block-delete', 'block-move', 'tab-delete', 'tab-move'].includes(edit.action)) {
    if (!structuralChangeRequired(before, current, edit)) return { state };
  } else if (edit.action === 'tab-insert') {
    const { original, active } = tabGroups(before, current, edit);
    const previous = active.tabs.findIndex(item => item.id === edit.generatedId);
    const position = edit.beforeTabId ? original.tabs.findIndex(item => item.id === edit.beforeTabId) : original.tabs.length;
    if (position < 0 || (edit.beforeTabId && !active.tabs.some(item => item.id === edit.beforeTabId))) throw new Error(missingTarget);
    if (previous !== -1) {
      if (!same(active.tabs[previous], insertedTab(edit))) throw new Error('相同编号的标签页已存在且内容不同。');
      checkPosition(original.tabs, position, active.tabs, previous);
      return { state };
    }
    if (!noteEditDependenciesUnchanged(before, current, edit)) throw new Error(movedTarget);
  } else if (edit.action === 'tab-update') {
    const rename = tabRename(before, current, edit, edit.title, allowOverlap, text);
    if (!rename) return { state };
    actualEdit = rename;
  } else if (edit.action === 'block-insert') {
    const previous = findResearchBlock(current.blocks, edit.generatedId);
    if (previous) {
      if (same(previous.block, edit.block) && same(previous.container, edit.container)) return { state };
      throw new Error('相同编号的内容行已存在且内容或位置不同。');
    }
    const siblings = getResearchBlockContainer(current.blocks, edit.container);
    if (!siblings || (edit.beforeBlockId && !siblings.some(item => item.id === edit.beforeBlockId))) throw new Error(missingTarget);
    if (!noteEditDependenciesUnchanged(before, current, edit)) throw new Error(movedTarget);
  } else {
    const { left, right, block } = checkedLocation(before, current, edit);
    let requested = edit.fields;
    if (block.type === 'diagram' && requested.graphPatch && (right.mode !== left.mode || !same(left.graph, right.graph))) {
      if (right.mode !== 'megraph' || !same(right.graph, patchDiagramGraph(left.graph as Graph, requested.graphPatch)))
        throw new Error('白板已有后续修改，请重新读取后提交建议。');
      requested = { ...requested };
      delete requested.graphPatch;
    }
    const fields = reconcile(left, right, requested, allowOverlap, text, block.type === 'formula');
    if (!Object.keys(fields).length) return { state };
    if (fields.appearance && edit.action === 'flow-step-update')
      fields.appearance = { ...asRecord(right.appearance), ...asRecord(fields.appearance) };
    actualEdit = { ...edit, fields };
  }
  const actual = { ...proposal, before: current, edit: actualEdit };
  const result = applyAiProposal(state, actual, libraryId);
  // The undo payload refers to what was actually in the note; the original proposal stays immutable.
  return { state: result.state, change: { ...result.change, baseline: nativeFingerprint(before) } };
}

/** Invert only the accepted entry fields. Use the native restore path to recheck names,
 * linked symbols, citations and DOI uniqueness, including for deleted entries. */
function undoEntry(state: ResearchNotebookState, kind: EntryTarget, change: AiChange, libraryId: string,
  resolution?: { text?: Record<string, string> }) {
  const collection = entryCollections[kind];
  const effect = change.effects?.find(item => item.collection === collection && item.id === change.targetId);
  if (!effect || !('id' in effect) || !same(effect.before, change.before) || !same(effect.after, JSON.parse(change.after)))
    throw new Error(missingTarget);
  if (!effect.before || !effect.after) return undoAiChange(state, change, libraryId);
  const current = nativeEntity(state, kind, effect.id);
  if (!current) throw new Error(missingTarget);
  const prior = asRecord(effect.before), saved = asRecord(effect.after);
  const keys = [...new Set([...Object.keys(prior), ...Object.keys(saved)])].filter(key => !same(prior[key], saved[key]));
  const inverse = reconcile(saved, asRecord(current), Object.fromEntries(keys.map(key => [key, prior[key]])), !!resolution, resolution?.text);
  if (!Object.keys(inverse).length) return state;
  const restored = { ...current, ...inverse } as AiNativeEntity;
  for (const key of Object.keys(inverse)) if (inverse[key] === undefined) delete asRecord(restored)[key];
  // An edited note must keep its content and review state. Unchanged dependent notes can regain their prior status.
  const effects = change.effects!.flatMap(item => {
    if (item.collection !== 'notes' || !same(nativeEntity(state, 'note', item.id), item.after)) return [];
    return [{ ...item, index: state.notes.findIndex(note => note.id === item.id) }];
  });
  const primary = { collection, id: effect.id, before: restored, after: current, index: state[collection]!.findIndex(item => item.id === effect.id) };
  return undoAiChange(state, { ...change, effects: [...effects, primary] }, libraryId);
}

/** Recover an original slot by stable identity, even after another sibling was deleted. */
function restoreAnchor(original: { id: string }[], index: number, current: { id: string }[]) {
  const ids = new Set(current.map(item => item.id));
  const next = original.slice(index + 1).find(item => ids.has(item.id));
  const previous = original.slice(0, index).findLast(item => ids.has(item.id));
  const position = next ? current.findIndex(item => item.id === next.id)
    : previous ? current.findIndex(item => item.id === previous.id) + 1 : Math.min(index, current.length);
  checkPosition(original, index, [...current.slice(0, position), original[index], ...current.slice(position)], position);
  return { position, beforeId: current[position]?.id };
}

function undoBlockStructure(state: ResearchNotebookState, before: ResearchNote, saved: ResearchNote, current: ResearchNote, edit: AiNativeEdit) {
  const original = findResearchBlock(before.blocks, edit.blockId!);
  const active = findResearchBlock(current.blocks, edit.blockId!);
  if (!original) throw new Error(missingTarget);
  const { container, block, siblings, index } = original;
  if (container && !noteEditDependenciesUnchanged(before, current,
    { action: 'block-update', blockId: researchContainerId(container), fields: {} })) throw new Error(movedTarget);
  const destination = getResearchBlockContainer(current.blocks, container);
  if (!destination) throw new Error(missingTarget);
  if (active && same(active.path, original.path) && retainedPosition(siblings, index, active.siblings, active.index)) {
    if (edit.action === 'block-delete' && !same(block, active.block)) throw new Error(overlap);
    return state;
  }
  const { position, beforeId } = restoreAnchor(siblings, index, destination.filter(item => item.id !== block.id));
  if (edit.action === 'block-delete') {
    if (active || findResearchBlock(saved.blocks, block.id)) throw new Error(movedTarget);
    const next = restoreRemovedResearchBlock(state, current.id, { block, container, index: position, nextId: beforeId });
    if (next === state) throw new Error(movedTarget);
    return next;
  }
  if (!active || !noteEditDependenciesUnchanged(saved, current,
    { ...edit, container, beforeBlockId: undefined })) throw new Error(movedTarget);
  const moved = runNativeEdit(state, { ...edit, container, beforeBlockId: beforeId });
  // Moving a root block into a container clears its section.
  if (block.section === active.block.section) return moved;
  const note = moved.notes.find(item => item.id === current.id)!;
  return updateResearchNote(moved, current.id, {
    blocks: updateResearchBlockTree(note.blocks, block.id, item => ({ ...item, section: block.section })),
  });
}

function undoTabStructure(state: ResearchNotebookState, before: ResearchNote, saved: ResearchNote, current: ResearchNote, edit: AiNativeEdit) {
  const { original, active } = tabGroups(before, current, edit);
  const index = original.tabs.findIndex(item => item.id === edit.tabId);
  const position = active.tabs.findIndex(item => item.id === edit.tabId);
  if (index < 0) throw new Error(missingTarget);
  const tab = original.tabs[index];
  if (position >= 0 && retainedPosition(original.tabs, index, active.tabs, position)) {
    if (edit.action === 'tab-delete' && !same(active.tabs[position], tab)) throw new Error(overlap);
    return state;
  }
  const tabs = active.tabs.filter(item => item.id !== tab.id);
  const anchor = restoreAnchor(original.tabs, index, tabs);
  if (edit.action === 'tab-move') {
    if (!noteEditDependenciesUnchanged(saved, current, { ...edit, beforeTabId: undefined })) throw new Error(movedTarget);
    return runNativeEdit(state, { ...edit, beforeTabId: anchor.beforeId });
  }
  if (position >= 0 || subject(findResearchBlock(saved.blocks, active.id)?.block, edit)) throw new Error(movedTarget);
  const contents = flattenResearchBlocks(tab.blocks);
  const ids = new Set(flattenResearchBlocks(current.blocks).map(item => item.id));
  if (contents.some(item => ids.has(item.id))) throw new Error(overlap);
  tabs.splice(anchor.position, 0, tab);
  const next = updateResearchNote(state, current.id, { blocks: updateResearchBlockTree(current.blocks, active.id, () => ({ ...active, tabs })) });
  for (const item of contents) for (const reference of blockContentReferences(item)) {
    const problem = noteEmbedSelectionError(next.notes, { noteId: current.id, blockId: item.id }, reference, false);
    if (problem) throw new Error(problem);
  }
  return next;
}

/** Reverse only the accepted delta. Never replace an entire note containing later edits. */
export function undoExternalEdit(state: ResearchNotebookState, proposal: AiNativeProposal, change: AiChange, libraryId: string,
  resolution?: { text?: Record<string, string> }) {
  if (proposal.id !== change.proposalId || proposal.targetId !== change.targetId || change.libraryId !== libraryId ||
      proposal.libraryId !== libraryId || change.target !== proposal.target || nativeEditTarget(proposal.edit).id !== change.targetId)
    throw new Error(missingTarget);
  if (proposal.target === 'folder') {
    const effect = change.effects?.find(item => item.collection === 'folders' && item.id === proposal.targetId);
    if (!isFolderAction(proposal.edit.action) || !effect || !same(effect.before, proposal.before) ||
        !same(effect.before, change.before) || nativeFingerprint(effect.after) !== change.after) throw new Error(movedTarget);
    return undoAiChange(state, change, libraryId);
  }
  const kind = entryTarget(proposal.edit);
  if (kind) {
    if (proposal.target !== kind || proposal.libraryId !== libraryId || nativeEditTarget(proposal.edit).id !== change.targetId) throw new Error(missingTarget);
    return undoEntry(state, kind, change, libraryId, resolution);
  }
  if (proposal.edit.action === 'note-create') {
    const effect = change.effects?.[0];
    if (proposal.before !== null || change.before !== null || change.effects?.length !== 1 ||
        effect?.collection !== 'notes' || effect.id !== proposal.targetId || effect.before !== null ||
        !same(effect.after, createdNote(proposal.edit))) throw new Error(missingTarget);
    return undoAiChange(state, change, libraryId);
  }
  if (!change.before || !('blocks' in change.before)) throw new Error(missingTarget);
  const before = change.before;
  const current = state.notes.find(note => note.id === proposal.targetId);
  const saved = JSON.parse(change.after) as ResearchNote;
  if (proposal.edit.action === 'note-delete') {
    const effect = change.effects?.find(item => item.collection === 'notes' && item.id === proposal.targetId);
    if (saved !== null || !effect || effect.after !== null || !same(effect.before, before) || !same(before, proposal.before))
      throw new Error(missingTarget);
    if (current && same(current, before)) return state;
    return undoAiChange(state, change, libraryId);
  }
  if (!current || !saved || saved.id !== current.id) throw new Error(missingTarget);
  if (!resolution && same(current, saved) && change.effects?.length === 1 &&
      'index' in change.effects[0] && state.notes.indexOf(current) === change.effects[0].index) return undoAiChange(state, change, libraryId);
  const edit = proposal.edit;
  if (edit.action === 'note-update') {
    const previous = metadata(before);
    const patch = Object.fromEntries(Object.keys(edit.fields).map(key => [key, previous[key]]));
    const inverse = reconcileMetadata(saved, current, patch, !!resolution, resolution?.text);
    if (!Object.keys(inverse).length) return state;
    // Unset optional fields are absent from snapshots. The metadata editor accepts
    // an empty research type when clearing it; AI writes only accept named types.
    const clearType = 'researchType' in inverse && inverse.researchType === undefined;
    if (clearType) delete inverse.researchType;
    if ('reviewedAt' in inverse && inverse.reviewedAt === undefined) inverse.reviewedAt = '';
    let next = Object.keys(inverse).length ? runNativeEdit(state, { ...edit, fields: inverse }) : state;
    if (('folderId' in inverse || 'library' in inverse) && before.order !== undefined)
      next = { ...next, notes: next.notes.map(note => note.id === before.id ? { ...note, order: before.order } : note) };
    if (!clearType) return next;
    const note = next.notes.find(item => item.id === current.id)!;
    return applyResearchNoteMetadata(next, current.id, { ...getResearchNoteMetadata(note), researchType: '' });
  }
  if (edit.action === 'block-delete' || edit.action === 'block-move') return undoBlockStructure(state, before, saved, current, edit);
  if (edit.action === 'tab-delete' || edit.action === 'tab-move') return undoTabStructure(state, before, saved, current, edit);
  if (edit.action === 'tab-update') {
    const title = versionFields(before, edit).title;
    if (typeof title !== 'string') throw new Error(missingTarget);
    const rename = tabRename(saved, current, edit, title, !!resolution, resolution?.text);
    return rename ? runNativeEdit(state, rename) : state;
  }
  if (edit.action === 'tab-insert') {
    const { original, active } = tabGroups(saved, current, edit);
    const from = original.tabs.findIndex(tab => tab.id === edit.generatedId);
    const to = active.tabs.findIndex(tab => tab.id === edit.generatedId);
    if (from === -1) throw new Error(missingTarget);
    if (to === -1) return state;
    if (!same(original.tabs[from], active.tabs[to])) throw new Error('新增标签页已有后续修改，无法安全撤回。');
    checkPosition(original.tabs, from, active.tabs, to);
    return runNativeEdit(state, { action: 'tab-delete', noteId: current.id, blockId: active.id,
      tabId: edit.generatedId, fields: {}, generatedId: edit.generatedId });
  }
  if (edit.action === 'block-insert') {
    const existing = findResearchBlock(current.blocks, edit.generatedId);
    const inserted = findResearchBlock(saved.blocks, edit.generatedId);
    if (!existing && inserted) return state;
    if (!existing || !inserted || !same(existing.block, inserted.block)) throw new Error(overlap);
    if (!same(existing.path, inserted.path) || (current.library ?? 'research') !== (saved.library ?? 'research'))
      throw new Error(movedTarget);
    checkPosition(inserted.siblings, inserted.index, existing.siblings, existing.index);
    return runNativeEdit(state, { action: 'block-delete', noteId: current.id, blockId: edit.generatedId, fields: {}, generatedId: edit.generatedId });
  }
  const { left, right, block } = checkedLocation(saved, current, edit);
  const prior = asRecord(subject(findResearchBlock(before.blocks, edit.blockId!)?.block, edit));
  if (block.type === 'diagram' && edit.fields.graphPatch && (left.mode !== right.mode ||
    !same(left.graph, right.graph) && !same(prior.graph, right.graph)))
    throw new Error('白板已有后续修改，无法安全撤回。');
  const keys = Object.keys(versionFields(before, edit));
  const patch = Object.fromEntries(keys.map(key => [key, prior[key]]));
  if ('appearance' in patch) {
    const original = asRecord(prior.appearance);
    patch.appearance = { ...Object.fromEntries(Object.keys(asRecord(left.appearance)).map(key => [key, undefined])), ...original };
  }
  const inverse = reconcile(left, right, patch, !!resolution, resolution?.text, block.type === 'formula');
  if (!Object.keys(inverse).length) return state;
  if (inverse.appearance) {
    const entries = Object.entries({ ...asRecord(right.appearance), ...asRecord(inverse.appearance) }).filter(([, v]) => v !== undefined);
    inverse.appearance = entries.length ? Object.fromEntries(entries) : undefined;
  }
  const updated = edit.action === 'flow-step-update' && block.type === 'flow'
    ? { ...block, steps: block.steps.map(step => step.id === edit.stepId ? { ...step, ...inverse } : step) }
    : { ...block, ...inverse };
  const validated = checkedBlock(state, updated as ResearchNotebookBlock, current.id);
  if (block.type === 'callout' && validated.type === 'callout' && block.blocks) validated.blocks = block.blocks;
  const next = updateResearchNote(state, current.id, {
    blocks: updateResearchBlockTree(current.blocks, block.id, () => validated),
  });
  guardRemovedContent(state, next);
  return next;
}
