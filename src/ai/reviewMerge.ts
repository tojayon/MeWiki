import { findResearchBlock, getResearchBlockContainer, updateResearchBlockTree } from '../domain/researchBlockTree.ts';
import { updateResearchNote, type ResearchNote, type ResearchNotebookBlock, type ResearchNotebookState } from '../domain/researchNotebook.ts';
import { mergeIndependentAiText } from './diff.ts';
import { noteEditDependenciesUnchanged } from './editDependencies.ts';
import { checkedBlock, guardRemovedContent, insertedTab, nativeFingerprint, runNativeEdit, type AiNativeEdit } from './nativeEdits.ts';
import type { AiNativeProposal } from './nativeProposals.ts';
import { applyAiProposal, undoAiChange, type AiChange } from './proposals.ts';
import type { ReviewFields } from './reviewEvents.ts';

const same = (a: unknown, b: unknown) => nativeFingerprint(a) === nativeFingerprint(b);
const asRecord = (value: unknown): ReviewFields => value && typeof value === 'object' ? value as ReviewFields : {};
const expression = ['tex', 'parts', 'layout'];
const freeText = new Set(['text','title','caption','conditions','description','notes']);
export const missingTarget = '原笔记、内容行、标签页或步骤已移除，不能直接应用。';
export const movedTarget = '内容类型、所属分区或位置已变化，请核对原位置。';
export const overlap = '同一处内容有不同改动，请选择保留的版本。';

export function reviewBlockId(edit: AiNativeEdit) {
  return edit.action === 'block-insert' ? edit.generatedId : edit.blockId!;
}

/** Fields with coupled semantics must be reviewed together. Separate step and style fields remain independent. */
export function reviewAddresses(edit: AiNativeEdit) {
  if (edit.action === 'tab-insert' || edit.action === 'tab-update') {
    const tabId = edit.action === 'tab-insert' ? edit.generatedId : edit.tabId;
    return [JSON.stringify([edit.noteId, edit.blockId, 'tab', tabId])];
  }
  const root = [edit.noteId, reviewBlockId(edit), edit.stepId];
  const keys = edit.action === 'block-insert' ? ['insert'] : Object.keys(edit.fields).flatMap(key => {
    if (expression.includes(key)) return ['expression'];
    if (key === 'appearance') return Object.keys(asRecord(edit.fields.appearance)).map(field => 'appearance.' + field);
    return [key];
  });
  return [...new Set(keys.length ? keys : ['block'])].map(key => JSON.stringify([...root, key]));
}

function subject(block: ResearchNotebookBlock | undefined, edit: AiNativeEdit) {
  if (edit.action === 'tab-update' || edit.action === 'tab-insert') {
    const id = edit.action === 'tab-insert' ? edit.generatedId : edit.tabId;
    return block?.type === 'examples' ? block.tabs.find(tab => tab.id === id) : undefined;
  }
  if (edit.action === 'flow-step-update')
    return block?.type === 'flow' ? block.steps.find(step => step.id === edit.stepId) : undefined;
  return block;
}

export function versionFields(note: ResearchNote | undefined, edit: AiNativeEdit): ReviewFields {
  const block = note && findResearchBlock(note.blocks, reviewBlockId(edit))?.block;
  const value = subject(block, edit);
  if (!value) return {};
  if (edit.action === 'tab-update') return { title: asRecord(value).title };
  if (edit.action === 'tab-insert') return { tab: value };
  if (edit.action === 'block-insert') return { block: value };
  const keys = new Set(Object.keys(edit.fields));
  if (block?.type === 'formula' && expression.some(key => keys.has(key))) expression.forEach(key => keys.add(key));
  return Object.fromEntries([...keys].map(key => [key, asRecord(value)[key] ?? null]));
}

export function versionPair(change: AiChange, edit: AiNativeEdit) {
  const effect = change.effects?.find(item => 'id' in item && item.collection === 'notes' && item.id === change.targetId);
  return { before: versionFields(change.before as ResearchNote, edit),
    after: versionFields((effect?.after ?? JSON.parse(change.after)) as ResearchNote, edit) };
}

export function canMergeField(key: string, value: unknown) {
  return freeText.has(key) && typeof value === 'string';
}

/** Preserve current fields absent from the patch, even if the writer sent a complete form. */
function reconcile(base: ReviewFields, current: ReviewFields, proposed: ReviewFields,
  allowOverlap: boolean, text?: Record<string, string>, formula = false) {
  const result: ReviewFields = {};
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
  if (edit.action === 'tab-update') return { title: edit.title };
  if (edit.action === 'tab-insert') return { tab: insertedTab(edit) };
  if (edit.action === 'block-insert') return { block: edit.block };
  const base = versionFields(proposal.before as ResearchNote, edit);
  return { ...base, ...edit.fields,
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
  const positions = new Map(previous.map((item, index) => [item.id, index]));
  if (current.some((item, index) => {
    const at = positions.get(item.id);
    return index !== to && at !== undefined && (at < from) !== (index < to);
  })) throw new Error(movedTarget);
}

function checkedLocation(before: ResearchNote, current: ResearchNote, edit: AiNativeEdit) {
  const left = findResearchBlock(before.blocks, edit.blockId!)?.block;
  const right = findResearchBlock(current.blocks, edit.blockId!)?.block;
  if (!subject(left, edit) || !subject(right, edit)) throw new Error(missingTarget);
  if (!noteEditDependenciesUnchanged(before, current, { ...edit, fields: {} })) throw new Error(movedTarget);
  return { left: asRecord(subject(left, edit)), right: asRecord(subject(right, edit)), block: right! };
}

export function applyExternalEdit(state: ResearchNotebookState, proposal: AiNativeProposal, libraryId: string,
  allowOverlap = false, text?: Record<string, string>) {
  const { edit, targetId } = proposal;
  const before = proposal.before as ResearchNote;
  const current = state.notes.find(note => note.id === targetId);
  if (!current || !before || before.id !== targetId || !('blocks' in before)) throw new Error(missingTarget);
  let actualEdit = edit;
  if (edit.action === 'tab-insert') {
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
    const fields = reconcile(left, right, edit.fields, allowOverlap, text, block.type === 'formula');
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

/** Reverse only the accepted delta. Never replace an entire note containing later edits. */
export function undoExternalEdit(state: ResearchNotebookState, proposal: AiNativeProposal, change: AiChange, libraryId: string,
  resolution?: { text?: Record<string, string> }) {
  if (proposal.id !== change.proposalId || proposal.targetId !== change.targetId || change.libraryId !== libraryId ||
      change.target !== 'note' || !change.before || !('blocks' in change.before)) throw new Error(missingTarget);
  const before = change.before;
  const current = state.notes.find(note => note.id === proposal.targetId);
  const saved = JSON.parse(change.after) as ResearchNote;
  if (!current || !saved || saved.id !== current.id) throw new Error(missingTarget);
  if (!resolution && same(current, saved) && change.effects?.length === 1 &&
      'index' in change.effects[0] && state.notes.indexOf(current) === change.effects[0].index) return undoAiChange(state, change, libraryId);
  const edit = proposal.edit;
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
