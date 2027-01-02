import { findResearchBlock, getResearchBlockContainer, researchContainerId } from '../domain/researchBlockTree.ts';
import { getResearchNoteMetadata } from '../domain/researchFrontmatter.ts';
import type { ResearchNote } from '../domain/researchNotebook.ts';
import { nativeFingerprint, type AiNativeEdit } from './nativeEdits.ts';

const equal = (a: unknown, b: unknown) => nativeFingerprint(a) === nativeFingerprint(b);
/** Adding or removing unrelated siblings doesn't displace a stable target. */
export function retainedPosition(previous: { id: string }[], from: number, current: { id: string }[], to: number) {
  const positions = new Map(previous.map((item, index) => [item.id, index]));
  return !current.some((item, index) => {
    const at = positions.get(item.id);
    return index !== to && at !== undefined && (at < from) !== (index < to);
  });
}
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
  if (edit.action === 'note-update') {
    if (('folderId' in edit.fields || 'library' in edit.fields) && before.folderId !== current.folderId) return false;
    return fieldsUnchanged({ ...getResearchNoteMetadata(before), frontmatter: before.frontmatter }, { ...getResearchNoteMetadata(current), frontmatter: current.frontmatter }, edit.fields);
  }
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
    if (edit.beforeBlockId) {
      // A selected draft insertion can be the anchor. It must exist now in this
      // exact container. An anchor that already existed must also retain its path.
      if (!siblings.some(block => block.id === edit.beforeBlockId)) return false;
      const previous = location(before, edit.beforeBlockId);
      if (previous && !equal(previous, location(current, edit.beforeBlockId))) return false;
    }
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
    if (a.block.type === 'diagram' && 'graphPatch' in dependencies) Object.assign(dependencies, { mode: true, graph: true });
    // TeX, visual items and layout describe one expression.
    if (a.block.type === 'formula' && ('tex' in dependencies || 'parts' in dependencies || 'layout' in dependencies)) Object.assign(dependencies, { tex: true, parts: true, layout: true });
    if (a.block.type === 'decoration' && ('kind' in dependencies || 'height' in dependencies)) Object.assign(dependencies, { kind: true, height: true });
    return fieldsUnchanged(a.block, b.block, dependencies);
  }
  if (edit.action === 'block-delete' || edit.action === 'block-move') {
    if (!retainedPosition(a.siblings, a.index, b.siblings, b.index)) return false;
    if (edit.action === 'block-delete') return equal(a.block, b.block);
    const parent = edit.container && researchContainerId(edit.container);
    if (parent && !equal(location(before, parent), location(current, parent))) return false;
    const from = getResearchBlockContainer(before.blocks, edit.container);
    const to = getResearchBlockContainer(current.blocks, edit.container);
    if (!from || !to) return false;
    if (!edit.beforeBlockId) return true;
    return from.some(item => item.id === edit.beforeBlockId) && to.some(item => item.id === edit.beforeBlockId) &&
      equal(location(before, edit.beforeBlockId), location(current, edit.beforeBlockId));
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
  if ((edit.action === 'tab-delete' || edit.action === 'tab-move') && a.block.type === 'examples' && b.block.type === 'examples') {
    const from = a.block.tabs.findIndex(tab => tab.id === edit.tabId), to = b.block.tabs.findIndex(tab => tab.id === edit.tabId);
    if (from < 0 || to < 0 || !retainedPosition(a.block.tabs, from, b.block.tabs, to)) return false;
    if (edit.action === 'tab-delete') return equal(a.block.tabs[from], b.block.tabs[to]);
    return !edit.beforeTabId || a.block.tabs.some(tab => tab.id === edit.beforeTabId) && b.block.tabs.some(tab => tab.id === edit.beforeTabId);
  }
  return false;
}
