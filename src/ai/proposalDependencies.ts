import { findResearchBlock, flattenResearchBlocks, researchContainerId } from '../domain/researchBlockTree.ts';
import { resolveResearchNoteAtom } from '../domain/researchNoteAtoms.ts';
import { blockContentReferences, noteEmbedSelectionError } from '../domain/researchNoteEmbed.ts';
import { researchTextNoteReferences } from '../domain/researchNoteLinks.ts';
import type { ResearchNote, ResearchNotebookBlock, ResearchNotebookState } from '../domain/researchNotebook.ts';
import type { AiProposal } from './proposals.ts';

const key = (noteId: string, blockId?: string, tabId?: string) => JSON.stringify([noteId, blockId, tabId]);

/** Parse only fields rendered as Markdown. Include collapsed explanations but never code samples. */
function inlineLinks(block: ResearchNotebookBlock) {
  switch (block.type) {
    case 'paragraph': case 'heading': return researchTextNoteReferences(block.text);
    case 'markdown': return block.kind === 'code' ? [] : researchTextNoteReferences(block.text);
    case 'list': return block.items.flatMap(researchTextNoteReferences);
    case 'flow': return block.steps.flatMap(step => researchTextNoteReferences(step.text));
    case 'callout': return [block.title, block.subtitle?.text ?? '', block.text].flatMap(researchTextNoteReferences);
    case 'formula': return [block.conditions ?? '', block.caption ?? ''].flatMap(researchTextNoteReferences);
    case 'evidence': return researchTextNoteReferences(block.note ?? '');
    default: return [];
  }
}

/** Enforce only newly introduced references. One old broken link cannot mask a second occurrence. */
export function checkDraftNoteReferences(before: ResearchNotebookState, after: ResearchNotebookState) {
  if (before.notes === after.notes) return;
  const original = new Map(before.notes.map(note => [note.id, note]));
  const notes = new Map(after.notes.map(note => [note.id, note]));
  for (const note of after.notes) {
    const previous = original.get(note.id);
    if (previous?.blocks === note.blocks) continue;
    if (previous) guardRemovedNoteLinks(previous, note, after.notes);
    const old = new Map(flattenResearchBlocks(previous?.blocks ?? []).map(block => [block.id, block]));
    for (const block of flattenResearchBlocks(note.blocks)) {
      const prior = old.get(block.id);
      if (prior === block) continue;
      const links = inlineLinks(block);
      if (links.length) {
        const originals = prior ? inlineLinks(prior).map(link => JSON.stringify(link)) : [];
        for (const link of links) {
          const source = notes.get(link.noteId);
          if (source && (!link.atom || resolveResearchNoteAtom(source.blocks, link.atom)) &&
            (!link.blockIds || link.blockIds.every(id => findResearchBlock(source.blocks, id)))) continue;
          const index = originals.indexOf(JSON.stringify(link));
          if (index < 0) throw new Error('引用的笔记或内容块尚未批准或已删除，请先批准来源或一并批准。');
          originals.splice(index, 1);
        }
      }
      const selections = blockContentReferences(block);
      if (!selections.length) continue;
      const selectedKey = ({ sourceNoteId, blockIds }: typeof selections[number]) => JSON.stringify([sourceNoteId, blockIds]);
      const originals = prior ? blockContentReferences(prior).map(selectedKey) : [];
      for (const reference of selections) {
        const index = originals.indexOf(selectedKey(reference));
        if (index >= 0) { originals.splice(index, 1); continue; }
        const error = noteEmbedSelectionError(after.notes, { noteId: note.id, blockId: block.id }, reference);
        if (error) throw new Error(error);
      }
    }
  }
}

/** Removing a tab can invalidate @ links without removing the containing group. */
function guardRemovedNoteLinks(before: ResearchNote, after: ResearchNote, notes: ResearchNote[]) {
  if (before.blocks === after.blocks) return;
  const remaining = new Map(flattenResearchBlocks(after.blocks).map(block => [block.id, block]));
  const possibleLoss = flattenResearchBlocks(before.blocks).some(block => {
    const current = remaining.get(block.id);
    if (!current || current.type !== block.type) return true;
    if (block.type === 'examples' && current.type === 'examples')
      return block.tabs.some(tab => !current.tabs.some(item => item.id === tab.id));
    if (block.type === 'flow' && current.type === 'flow')
      return block.steps.some(step => !current.steps.some(item => item.id === step.id));
    if (block.type === 'media' && current.type === 'media') return block.kind !== current.kind;
    return (block.type === 'paragraph' || block.type === 'markdown') && block.text.includes('|') &&
      'text' in current && current.text !== block.text;
  });
  if (!possibleLoss) return;
  for (const owner of notes) for (const block of flattenResearchBlocks(owner.blocks)) {
    for (const { noteId, atom, blockIds } of inlineLinks(block)) {
      if (noteId !== before.id) continue;
      if ((atom && resolveResearchNoteAtom(before.blocks, atom) && !resolveResearchNoteAtom(after.blocks, atom)) ||
          blockIds?.some(id => !remaining.has(id) && findResearchBlock(before.blocks, id)))
        throw new Error('内容仍有行内引用，请先移除引用或撤回依赖它的修改。');
    }
  }
}

function insertedBlocks(item: AiProposal) {
  if (item.kind !== 'native' || item.target !== 'note') return [];
  const { edit } = item;
  return flattenResearchBlocks(edit.action === 'note-create' ? edit.noteBlocks ?? []
    : edit.action === 'block-insert' && edit.block ? [edit.block] : edit.action === 'tab-insert' ? edit.tabBlocks ?? [] : []);
}

export function proposalFolderReferences(item: AiProposal): string[] {
  if (item.kind !== 'native') return [];
  const { action, fields } = item.edit;
  const ids = item.target === 'folder'
    ? [action === 'folder-create' ? undefined : item.targetId, fields.parentId, fields.beforeFolderId]
    : action === 'note-create' || action === 'note-update' ? [fields.folderId] : [];
  return ids.filter((id): id is string => typeof id === 'string' && !!id);
}

/** Derive the graph from frozen IDs, even when a proposal can no longer be applied. */
export function proposalDependencies(proposals: readonly AiProposal[]): Map<string, string[]> {
  const providers = new Map<string, string>();
  const folderProviders = new Map<string, string>();
  const lastFolderEdit = new Map<string, string>();
  const memberEdits = new Map<string, Set<string>>();
  const lastPromotion = new Map<string, string>();
  const address = (item: AiProposal, id: string) => JSON.stringify([item.libraryId, id]);
  const membersKey = (item: AiProposal, library: unknown, folderId: unknown) =>
    JSON.stringify([item.libraryId, library === 'foundation' ? 'foundation' : 'research', folderId || null]);
  const inserted = new Map(proposals.map(item => [item, insertedBlocks(item)]));
  for (const item of proposals) {
    const provide = (id: string) => providers.set(address(item, id), item.id);
    if (item.kind === 'native' && item.edit.action === 'folder-create') folderProviders.set(address(item, item.targetId), item.id);
    if (item.kind === 'create' || (item.kind === 'native' && item.edit.action === 'note-create')) provide(key(item.targetId));
    if (item.kind === 'native' && item.edit.action === 'tab-insert') provide(key(item.targetId, item.edit.blockId, item.edit.generatedId));
    for (const block of inserted.get(item)!) provide(key(item.targetId, block.id));
  }
  const graph = new Map<string, string[]>();
  for (const item of proposals) {
    const dependencies = new Set<string>();
    for (const folderId of proposalFolderReferences(item)) {
      const id = folderProviders.get(address(item, folderId));
      if (id && id !== item.id) dependencies.add(id);
    }
    const need = (noteId: string, blockId?: string, tabId?: string) => {
      const id = providers.get(address(item, key(noteId, blockId, tabId)));
      if (id && id !== item.id) dependencies.add(id);
    };
    const links = (references: ReturnType<typeof inlineLinks>) => {
      for (const { noteId, atom, blockIds } of references) {
        need(noteId);
        for (const id of blockIds ?? []) need(noteId, id);
        if (atom) need(noteId, atom.blockId);
        if (atom?.kind === 'tab') need(noteId, atom.blockId, atom.childId);
      }
    };
    const scanBlock = (block: ResearchNotebookBlock) => {
      links(inlineLinks(block));
      for (const { sourceNoteId, blockIds } of blockContentReferences(block)) {
        need(sourceNoteId);
        for (const id of blockIds) need(sourceNoteId, id);
      }
      if (block.type === 'formula') for (const part of block.parts ?? []) if (part.type === 'symbol' && part.source) {
        need(part.source.noteId);
        need(part.source.noteId, part.source.formulaId);
      }
    };
    if (item.kind === 'native' && item.target === 'folder') {
      const { edit, before, targetId } = item;
      // Reordering a single folder may also renumber its siblings. Keep each
      // partition's folder actions in draft order, independent of UI grouping.
      const library = before && 'library' in before ? before.library : edit.fields.library;
      const partition = address(item, library === 'foundation' ? 'foundation' : 'research');
      const previous = lastFolderEdit.get(partition);
      if (previous) dependencies.add(previous);
      lastFolderEdit.set(partition, item.id);
      // Deletion snapshots both the source and the destination of promoted notes.
      if (edit.action === 'folder-delete' && before && 'parentId' in before) {
        for (const folderId of [targetId, before.parentId]) {
          const group = membersKey(item, library, folderId);
          for (const id of memberEdits.get(group) ?? []) dependencies.add(id);
          lastPromotion.set(group, item.id);
          memberEdits.delete(group);
        }
      }
    } else if (item.kind === 'native' && item.target === 'note') {
      const { edit, targetId } = item;
      if (edit.action === 'note-create' || edit.action === 'note-delete' ||
          edit.action === 'note-update' && ('library' in edit.fields || 'folderId' in edit.fields)) {
        const original = item.before && 'blocks' in item.before ? item.before : undefined;
        const groups = new Set<string>();
        if (original) groups.add(membersKey(item, original.library, original.folderId));
        if (edit.action !== 'note-delete')
          groups.add(membersKey(item, edit.fields.library ?? original?.library, edit.fields.folderId ?? original?.folderId));
        for (const group of groups) {
          const promotion = lastPromotion.get(group);
          if (promotion) dependencies.add(promotion);
          const members = memberEdits.get(group) ?? new Set<string>();
          members.add(item.id);
          memberEdits.set(group, members);
        }
      }
      need(targetId);
      if (edit.blockId) need(targetId, edit.blockId);
      if (edit.beforeBlockId) need(targetId, edit.beforeBlockId);
      if (edit.container) {
        need(targetId, researchContainerId(edit.container));
        if ('tabId' in edit.container) need(targetId, edit.container.exampleBlockId, edit.container.tabId);
      }
      if (edit.beforeTabId) need(targetId, edit.blockId, edit.beforeTabId);
      if (edit.tabId) need(targetId, edit.blockId, edit.tabId);
      for (const block of inserted.get(item)!) scanBlock(block);
      if (edit.action === 'block-update' && item.before && 'blocks' in item.before) {
        const prior = findResearchBlock(item.before.blocks, edit.blockId!)?.block;
        if (prior) scanBlock({ ...prior, ...edit.fields } as ResearchNotebookBlock);
      }
      if (edit.action === 'flow-step-update' && typeof edit.fields.text === 'string')
        links(researchTextNoteReferences(edit.fields.text));
      if (Array.isArray(edit.fields.basisNoteIds)) for (const id of edit.fields.basisNoteIds) if (typeof id === 'string') need(id);
    } else if (item.kind !== 'native' && item.kind !== 'term') {
      need(item.targetId);
      links(researchTextNoteReferences(item.content));
    }
    graph.set(item.id, [...dependencies]);
  }
  return graph;
}

/** Return only the requested items and their transitive prerequisites (dependents in reverse mode). */
export function withProposalDependencies<T extends AiProposal>(proposals: readonly T[], selected: readonly T[], reverse = false,
  dependencies = proposalDependencies(proposals)): T[] {
  const byId = new Map(proposals.map(item => [item.id, item]));
  const edges = reverse ? new Map<string, string[]>(proposals.map(item => [item.id, []])) : dependencies;
  if (reverse) for (const [id, related] of dependencies) for (const parent of related) edges.get(parent)?.push(id);
  const result: T[] = [], active = new Set<string>(), complete = new Set<string>();
  function visit(item: T) {
    if (complete.has(item.id)) return;
    if (active.has(item.id)) {
      if (reverse) return; // A damaged cycle must still be removable as a unit.
      throw new Error('建议之间存在循环引用，请调整引用范围后再批准。');
    }
    active.add(item.id);
    for (const id of edges.get(item.id) ?? []) visit(byId.get(id)!);
    active.delete(item.id);
    complete.add(item.id);
    result.push(item);
  }
  for (const item of selected) visit(item);
  return result;
}
