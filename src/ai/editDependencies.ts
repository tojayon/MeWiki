import { findResearchBlock, getResearchBlockContainer, researchContainerId } from '../domain/researchBlockTree.ts';
import { getResearchNoteMetadata } from '../domain/researchFrontmatter.ts';
import type { ResearchNote } from '../domain/researchNotebook.ts';
import { nativeFingerprint, type AiNativeEdit } from './nativeEdits.ts';

const equal = (a: unknown, b: unknown) => nativeFingerprint(a) === nativeFingerprint(b);
const record = (value: unknown) => value && typeof value === 'object' ? value as Record<string, unknown> : {};
function fieldsUnchanged(before: unknown, current: unknown, fields: Record<string, unknown>): boolean {
  const a = record(before), b = record(current);
  return Object.keys(fields).every(key => key === 'appearance'
    ? Object.keys(record(fields[key])).every(nested => equal(record(a[key])[nested], record(b[key])[nested]))
    : equal(a[key], b[key]));
}

/** Check what this operation actually depends on, without replacing the current entity. */
export function noteEditDependenciesUnchanged(before: ResearchNote, current: ResearchNote, edit: Pick<AiNativeEdit, 'action' | 'blockId' | 'fields' | 'tabId' | 'stepId' | 'container' | 'beforeBlockId' | 'beforeTabId'>): boolean {
  if (before.id !== current.id || (before.library ?? 'research') !== (current.library ?? 'research')) return false;
  if (edit.action === 'note-update') return fieldsUnchanged({ ...getResearchNoteMetadata(before), frontmatter: before.frontmatter }, { ...getResearchNoteMetadata(current), frontmatter: current.frontmatter }, edit.fields);
  const location = (note: ResearchNote, id: string) => {
    const found = findResearchBlock(note.blocks, id);
    return found && { path: found.path, type: found.block.type, section: found.block.section,
      parents: found.path.map(parent => {
        const id = researchContainerId(parent), block = findResearchBlock(note.blocks, id)?.block;
        return { id, type: block?.type, section: block?.section };
      }) };
  };
  if (edit.action === 'block-insert') {
    const original = getResearchBlockContainer(before.blocks, edit.container);
    const siblings = getResearchBlockContainer(current.blocks, edit.container);
    if (!original || !siblings) return false;
    if (edit.container) {
      const parentId = researchContainerId(edit.container);
      if (!equal(location(before, parentId), location(current, parentId))) return false;
    }
    if (edit.beforeBlockId &&
      (!original.some(block => block.id === edit.beforeBlockId) || !equal(location(before, edit.beforeBlockId), location(current, edit.beforeBlockId)))) return false;
    // Extra siblings do not invalidate an insertion. Existing siblings must keep their order.
    const ids = new Set(original.map(block => block.id));
    return equal(original.map(block => block.id), siblings.filter(block => ids.has(block.id)).map(block => block.id));
  }
  const a = findResearchBlock(before.blocks, edit.blockId ?? ''), b = findResearchBlock(current.blocks, edit.blockId ?? '');
  if (!a || !b || !equal(location(before, a.block.id), location(current, b.block.id))) return false;
  if (edit.action === 'flow-step-update' && a.block.type === 'flow' && b.block.type === 'flow') {
    const first = a.block.steps.find(step => step.id === edit.stepId), second = b.block.steps.find(step => step.id === edit.stepId);
    return !!first && !!second && Object.keys(edit.fields).every(key => equal(record(first)[key], record(second)[key]));
  }
  if (edit.action === 'block-update') {
    const dependencies = { ...edit.fields };
    // TeX, visual items and layout describe one expression.
    if (a.block.type === 'formula' && ('tex' in dependencies || 'parts' in dependencies || 'layout' in dependencies)) Object.assign(dependencies, { tex: true, parts: true, layout: true });
    return fieldsUnchanged(a.block, b.block, dependencies);
  }
  if (edit.action === 'tab-insert' && a.block.type === 'examples' && b.block.type === 'examples') {
    const original = a.block.tabs.map(tab => tab.id);
    const ids = new Set(original);
    if (edit.beforeTabId && !ids.has(edit.beforeTabId)) return false;
    return equal(original, b.block.tabs.filter(tab => ids.has(tab.id)).map(tab => tab.id));
  }
  if (edit.action === 'tab-update' && a.block.type === 'examples' && b.block.type === 'examples') {
    const x = a.block.tabs.find(tab => tab.id === edit.tabId), y = b.block.tabs.find(tab => tab.id === edit.tabId);
    return !!x && !!y && x.title === y.title;
  }
  // Destructive and structural operations retain the full local container order.
  return equal(a.block, b.block) && equal(a.siblings.map(block => block.id), b.siblings.map(block => block.id));
}
