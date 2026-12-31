import { findResearchBlock } from '../domain/researchBlockTree.ts';
import { researchContainerId, type ResearchBlockContainer } from '../domain/researchBlockTree.ts';
import { insertedBlocks } from './draftWorkspace.ts';
import type { ResearchNotebookState } from '../domain/researchNotebook.ts';
import { insertedTab, runNativeEdit, type AiNativeEdit } from './nativeEdits.ts';
import type { AiNativeProposal } from './nativeProposals.ts';
import type { AiToolContext } from './tools.ts';
import type { AiProposal } from './proposals.ts';

/** Return generated IDs so a later tool call can address an unapproved note or tab. */
export function insertionReceipt(edit: AiNativeEdit) {
  if (/^(literature|symbol|term)-(save|delete)$/.test(edit.action)) return { entryId: edit.entryId ?? edit.generatedId };
  if (edit.action === 'note-create') return { noteId: edit.generatedId, library: edit.fields.library };
  if (edit.action === 'tab-insert') {
    const tab = insertedTab(edit);
    return { blockId: edit.blockId, tabId: tab.id, container: { exampleBlockId: edit.blockId, tabId: tab.id } };
  }
  if (edit.action !== 'block-insert') return {};
  const blockId = edit.generatedId;
  return { blockId, ...(edit.block?.type === 'examples' ? {
    tabs: edit.block.tabs.map(({ id, title }) => ({ id, title, container: { exampleBlockId: blockId, tabId: id } })),
  } : {}) };
}

export function isInsertionDraft(proposal: AiProposal): proposal is AiNativeProposal {
  return proposal.kind === 'native' && ['note-create', 'tab-insert', 'block-insert'].includes(proposal.edit.action);
}

/** Fold edits to generated content into its owning suggestion, never into a saved block. */
export function pendingInsertionOwner(ctx: AiToolContext, args: Record<string, unknown>) {
  if (!['block-insert', 'block-update', 'flow-step-update', 'tab-insert', 'tab-update', 'note-update'].includes(String(args.action))) return;
  const container = args.container as ResearchBlockContainer | undefined;
  const blockId = container && typeof container === 'object' ? researchContainerId(container) : args.blockId;
  for (const [index, proposal] of ctx.proposals.entries()) {
    if (!isInsertionDraft(proposal) || proposal.targetId !== args.noteId || proposal.libraryId !== ctx.libraryId) continue;
    const { edit } = proposal;
    if (edit.action === 'note-create') return { index, proposal };
    if (typeof blockId !== 'string') continue;
    if (edit.action === 'tab-insert' && edit.blockId === blockId &&
      (container && 'tabId' in container ? container.tabId : args.tabId) === edit.generatedId) return { index, proposal };
    if (findResearchBlock(insertedBlocks(proposal), blockId)) return { index, proposal };
  }
}

export function combineInsertionDraft(state: ResearchNotebookState, proposal: AiNativeProposal, child: AiNativeEdit): AiNativeProposal {
  const { edit, targetId } = proposal;
  const after = runNativeEdit(state, child).notes.find(note => note.id === targetId)!;
  if (edit.action === 'note-create') {
    if (child.action === 'note-update' && Object.keys(child.fields).some(key => !['title', 'tags', 'library', 'folderId'].includes(key)))
      throw new Error('新笔记送审前只能修改标题、标签、所属分区和目录。');
    const { folderId: _folderId, ...fields } = edit.fields;
    return { ...proposal, title: after.title, edit: { ...edit, fields: { ...fields, title: after.title, tags: after.tags,
      library: after.library ?? edit.fields.library, ...(after.folderId ? { folderId: after.folderId } : {}) }, noteBlocks: after.blocks } };
  }
  const root = findResearchBlock(after.blocks, edit.action === 'block-insert' ? edit.generatedId : edit.blockId!)?.block;
  if (!root) throw new Error('草稿的目标内容已不存在。');
  if (edit.action === 'block-insert') {
    const fields = { ...edit.fields };
    if (child.action === 'block-update' && child.blockId === root.id) {
      for (const key of new Set([...Object.keys(fields), ...Object.keys(child.fields)])) {
        if (Object.hasOwn(root, key)) fields[key] = (root as unknown as Record<string, unknown>)[key];
        else delete fields[key];
      }
    }
    return { ...proposal, edit: { ...edit, block: root, fields } };
  }
  if (root.type !== 'examples') throw new Error('目标标签页已不存在。');
  const tab = root.tabs.find(item => item.id === edit.generatedId);
  if (!tab) throw new Error('目标标签页已不存在。');
  return { ...proposal, edit: { ...edit, title: tab.title, tabBlocks: tab.blocks } };
}
