import type { ResearchNote, ResearchNotebookBlock } from '../domain/researchNotebook.ts';
import { findResearchBlock, researchContainerId } from '../domain/researchBlockTree.ts';
import { aiScopeDigest } from './textSelection.ts';
import type { AiProposal } from './proposals.ts';

type NoteSection = { id: string | null; title: string; level: number; parentId: string | null; blocks: ResearchNotebookBlock[] };

export function noteSections(note: ResearchNote): NoteSection[] {
  const sections: NoteSection[] = [], parents: NoteSection[] = [];
  let current: NoteSection = { id: null, title: '', level: 0, parentId: null, blocks: [] };
  for (const block of note.blocks) {
    if (block.type === 'heading') {
      if (current.blocks.length) sections.push(current);
      while (parents.length && parents.at(-1)!.level >= block.level) parents.pop();
      current = { id: block.id, title: block.text.slice(0, 240), level: block.level, parentId: parents.at(-1)?.id ?? null, blocks: [] };
      parents.push(current);
    }
    current.blocks.push(block);
  }
  if (current.blocks.length || !sections.length) sections.push(current);
  return sections;
}

export function aiSectionBaseline(section: NoteSection): string {
  return aiScopeDigest([section.parentId, section.blocks]);
}

export function aiSectionReview(proposal: AiProposal): { id: string | null; title: string } | undefined {
  if (!proposal.before || !('blocks' in proposal.before)) return;
  const note = proposal.before;
  let blockId: string | undefined;
  if (proposal.kind === 'native') {
    const { action, blockId: target, beforeBlockId, container } = proposal.edit;
    if (action === 'block-insert') {
      blockId = container ? researchContainerId(container) : beforeBlockId ?? note.blocks.at(-1)?.id;
      const anchor = !container && beforeBlockId ? note.blocks.findIndex(block => block.id === beforeBlockId) : -1;
      if (anchor >= 0 && note.blocks[anchor].type === 'heading') {
        if (anchor === 0) return { id: null, title: '' };
        blockId = note.blocks[anchor - 1].id;
      }
      if (!blockId && !note.blocks.length) return { id: null, title: '' };
    }
    else if (action !== 'block-move') blockId = target;
  } else if (proposal.kind === 'append') blockId = note.blocks.at(-1)?.id;
  else if ('blockId' in proposal) blockId = proposal.blockId;
  if (!blockId) return;
  const location = findResearchBlock(note.blocks, blockId);
  const parent = location?.path[0];
  const rootId = parent ? researchContainerId(parent) : location?.block.id;
  const section = noteSections(note).find(item => item.blocks.some(block => block.id === rootId));
  if (section) return { id: section.id, title: section.title };
}
