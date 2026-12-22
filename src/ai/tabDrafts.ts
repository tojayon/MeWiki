import { findResearchBlock } from '../domain/researchBlockTree.ts';
import type { ResearchBlockContainer } from '../domain/researchBlockTree.ts';
import type { ResearchNotebookState } from '../domain/researchNotebook.ts';
import { insertedTab, runNativeEdit, type AiNativeEdit } from './nativeEdits.ts';
import type { AiNativeProposal } from './nativeProposals.ts';
import type { AiToolContext } from './tools.ts';
import type { AiProposal } from './proposals.ts';

/** Return real generated IDs so a later tool call can address an unapproved page. */
export function insertionReceipt(edit: AiNativeEdit) {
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

export function isTabDraft(proposal: AiProposal): proposal is AiNativeProposal {
  return proposal.kind === 'native' && (proposal.edit.action === 'tab-insert' ||
    proposal.edit.action === 'block-insert' && proposal.edit.block?.type === 'examples');
}

/** Only pages created in this batch can absorb edits. Existing pages keep separate approvals. */
export function pendingTabOwner(ctx: AiToolContext, args: Record<string, unknown>) {
  const container = args.container as ResearchBlockContainer | undefined;
  const target = args.action === 'block-insert' && container && typeof container === 'object' && 'exampleBlockId' in container
    ? { blockId: container.exampleBlockId, tabId: container.tabId }
    : args.action === 'tab-insert' || args.action === 'tab-update' ? args : undefined;
  if (!target || typeof target.blockId !== 'string') return;
  const blockId = target.blockId;
  for (const [index, proposal] of ctx.proposals.entries()) {
    if (!isTabDraft(proposal) || proposal.targetId !== args.noteId || proposal.libraryId !== ctx.libraryId) continue;
    const { edit } = proposal;
    const children = edit.action === 'block-insert' && edit.block?.type === 'examples' ? [edit.block]
      : edit.action === 'tab-insert' ? edit.tabBlocks ?? [] : [];
    const newPage = edit.action === 'tab-insert' && edit.blockId === blockId && edit.generatedId === target.tabId;
    if (!newPage && findResearchBlock(children, blockId)?.block.type !== 'examples') continue;

    return { index, proposal, newPage, children, blockId };
  }
}

export function pendingTabDraft(ctx: AiToolContext, args: Record<string, unknown>) {
  const owner = pendingTabOwner(ctx, args);
  if (!owner) return;
  const { index, proposal, newPage, children, blockId } = owner;
  // Materialize this insertion alone, never another suggestion or a previous connection.
  const state = runNativeEdit(ctx.state, proposal.edit);
  const readBlockIds = new Set(ctx.readBlockIds);
  if (!newPage) readBlockIds.add(JSON.stringify([proposal.targetId, blockId]));
  if (typeof args.beforeBlockId === 'string' && findResearchBlock(children, args.beforeBlockId))
    readBlockIds.add(JSON.stringify([proposal.targetId, args.beforeBlockId]));
  return { context: { ...ctx, state, readBlockIds }, index, proposal };
}

export function combineTabDraft(state: ResearchNotebookState, proposal: AiNativeProposal, child: AiNativeEdit): AiNativeProposal {
  const { edit, targetId } = proposal;
  const after = runNativeEdit(state, child).notes.find(note => note.id === targetId)!;
  const root = findResearchBlock(after.blocks, edit.action === 'block-insert' ? edit.generatedId : edit.blockId!)?.block;
  if (root?.type !== 'examples') throw new Error('目标标签页已不存在。');
  if (edit.action === 'block-insert') return { ...proposal, edit: { ...edit, block: root } };
  const tab = root.tabs.find(item => item.id === edit.generatedId);
  if (!tab) throw new Error('目标标签页已不存在。');
  return { ...proposal, edit: { ...edit, title: tab.title, tabBlocks: tab.blocks } };
}
