import type { ResearchNote, ResearchNotebookState } from '../domain/researchNotebook.ts';
import { ensureTheoryMaps } from '../domain/researchTheoryMap.ts';
import { applyAiProposal, createNoteProposal, createTermProposal, type AiChange, type AiProposal } from './proposals.ts';
import { nativeEntity, nativeFingerprint, prepareNativeEdit, runNativeEdit } from './nativeEdits.ts';
import { aiProposalTarget } from './proposalGroup.ts';
import { noteEditDependenciesUnchanged } from './editDependencies.ts';
import { findResearchBlock, getResearchBlockContainer } from '../domain/researchBlockTree.ts';
import { mergeIndependentAiText } from './diff.ts';

export interface AiReviewLocation { kind: 'page' | 'block' | 'tab' | 'field' | 'flow-step'; blockId?: string; tabId?: string; stepId?: string; field?: string }
export interface AiProposalAdjustment { content?: string; title?: string; fields?: Record<string, unknown> }
export const aiReviewLocationKey = (location: AiReviewLocation) => JSON.stringify([location.kind, location.blockId, location.tabId, location.field, location.stepId]);

export function aiReviewLocation(proposal: AiProposal, change?: AiChange): AiReviewLocation {
  if (proposal.kind !== 'native') {
    if (proposal.kind === 'term') return { kind: 'page' };
    if (proposal.blockId) return { kind: 'block', blockId: proposal.blockId };
    if (proposal.kind === 'append' && change) {
      const before = change.before as ResearchNote | null, after = JSON.parse(change.after) as ResearchNote;
      const added = after.blocks.find(block => !before?.blocks.some(previous => previous.id === block.id));
      if (added) return { kind: 'block', blockId: added.id };
    }
    return { kind: 'page' };
  }
  const edit = proposal.edit;
  if (edit.action === 'flow-step-update') return { kind: 'flow-step', blockId: edit.blockId, stepId: edit.stepId };
  if (edit.action.startsWith('tab-')) return { kind: 'tab', blockId: edit.blockId, tabId: edit.action === 'tab-insert' ? edit.generatedId : edit.tabId };
  if (edit.action.startsWith('block-')) return { kind: 'block', blockId: edit.action === 'block-insert' ? edit.generatedId : edit.blockId };
  if (edit.action.endsWith('-delete')) return { kind: 'page' };
  const field = edit.action.startsWith('relation-') ? 'relations' : Object.keys(edit.fields)[0];
  return field ? { kind: 'field', field } : { kind: 'page' };
}

export function canAdjustAiProposal(proposal: AiProposal): boolean {
  return proposal.kind !== 'delete-text' && (proposal.kind !== 'native' ||
    !proposal.edit.action.endsWith('-delete') && !proposal.edit.action.endsWith('-move'));
}

function capturedState(state: ResearchNotebookState, proposal: AiProposal): ResearchNotebookState {
  const target = aiProposalTarget(proposal), before = proposal.before;
  const replace = <T extends { id: string }>(items: T[]) => [...items.filter(item => item.id !== proposal.targetId), ...(before ? [before as unknown as T] : [])];
  if (target === 'note') return { ...state, notes: replace(state.notes) };
  if (target === 'term') return { ...state, terms: replace(state.terms ?? []) };
  if (target === 'symbol') return { ...state, symbols: replace(state.symbols) };
  const maps = ensureTheoryMaps(state).theoryMaps!;
  return { ...state, theoryMaps: { ...maps, documents: replace(maps.documents) } };
}

/** Adjust content only: the approved scope, original baseline and stable identities cannot change. */
export function reviseAiProposal(state: ResearchNotebookState, proposal: AiProposal, adjustment: AiProposalAdjustment, libraryId: string, changes: AiChange[] = []): AiProposal {
  applyAiProposal(state, proposal, libraryId, changes);
  if (!canAdjustAiProposal(proposal)) throw new Error('此项修改不包含可调整的内容。');
  const base = capturedState(state, proposal);
  let adjusted: AiProposal;
  if (proposal.kind === 'native') {
    const { generatedId, generatedAt, block, ...input } = proposal.edit;
    const edit = prepareNativeEdit(base, { ...input, ...(adjustment.title !== undefined ? { title: adjustment.title } : {}), fields: { ...input.fields, ...adjustment.fields } });
    edit.generatedId = generatedId; edit.generatedAt = generatedAt;
    if (block) edit.block = { ...block, ...edit.fields, id: generatedId } as typeof block;
    runNativeEdit(base, edit);
    adjusted = { ...proposal, edit };
  } else if (proposal.kind === 'term') {
    const next = createTermProposal(base, libraryId, { termId: proposal.before ? proposal.targetId : undefined,
      name: typeof adjustment.fields?.name === 'string' ? adjustment.fields.name : proposal.term.name,
      meaning: typeof adjustment.fields?.meaning === 'string' ? adjustment.fields.meaning : proposal.term.meaning,
      englishName: typeof adjustment.fields?.englishName === 'string' ? adjustment.fields.englishName : proposal.term.englishName });
    if (next.kind !== 'term') throw new Error('AI 建议目标无效。');
    adjusted = { ...proposal, term: { ...next.term, id: proposal.targetId }, title: next.title, content: next.content };
  } else {
    const next = createNoteProposal(base, libraryId, { operation: proposal.kind, noteId: proposal.targetId, blockId: proposal.blockId,
      title: adjustment.title ?? proposal.title, content: adjustment.content ?? proposal.content });
    adjusted = { ...proposal, content: next.content, title: next.title };
  }
  applyAiProposal(state, adjusted, libraryId, changes);
  return adjusted;
}

const equal = (a: unknown, b: unknown) => nativeFingerprint(a) === nativeFingerprint(b);
const record = (value: unknown) => value && typeof value === 'object' ? value as Record<string, unknown> : {};

function rebaseReviewText(proposal: AiProposal, before: ResearchNote, after: ResearchNote): AiProposal | undefined {
  const edit = proposal.kind === 'native' ? proposal.edit : proposal.kind === 'replace-text'
    ? { action: 'block-update' as const, blockId: proposal.blockId, fields: { text: proposal.content }, stepId: undefined }
    : undefined;
  if (!edit?.blockId || !['block-update', 'flow-step-update'].includes(edit.action) || typeof edit.fields.text !== 'string') return;
  const { text, ...fields } = edit.fields;
  if (!noteEditDependenciesUnchanged(before, after, { ...edit, fields })) return;
  const read = (note: ResearchNote) => {
    const block = findResearchBlock(note.blocks, edit.blockId!)?.block;
    if (edit.action === 'flow-step-update') return block?.type === 'flow' ? block.steps.find(step => step.id === edit.stepId)?.text : undefined;
    return block && 'text' in block ? block.text : undefined;
  };
  const original = read(before), approved = read(after);
  if (typeof original !== 'string' || typeof approved !== 'string' || original === approved) return;
  const merged = mergeIndependentAiText(original, approved, text);
  if (merged === undefined) return;
  return proposal.kind === 'native'
    ? { ...proposal, edit: { ...proposal.edit, fields: { ...fields, text: merged } } }
    : { ...proposal, content: merged };
}

function insertionSurvives(before: ResearchNote, after: ResearchNote, edit: Extract<AiProposal, { kind: 'native' }>['edit']) {
  const left = getResearchBlockContainer(before.blocks, edit.container), right = getResearchBlockContainer(after.blocks, edit.container);
  if (!left || !right || right.length <= left.length) return false;
  const ids = new Set(left.map(block => block.id));
  if (!equal(left.map(block => block.id), right.filter(block => ids.has(block.id)).map(block => block.id))) return false;
  // Check the same container and original order after removing only newly approved siblings.
  const projected = { ...after, blocks: structuredClone(after.blocks) };
  const blocks = getResearchBlockContainer(projected.blocks, edit.container);
  if (!blocks) return false;
  blocks.splice(0, blocks.length, ...blocks.filter(block => ids.has(block.id)));
  return noteEditDependenciesUnchanged(before, projected, edit);
}

/** Called only around a controller-approved transition; unrelated manual changes are never rebased. */
export function rebaseAiReviewProposals(before: ResearchNotebookState, after: ResearchNotebookState, proposals: AiProposal[], libraryId: string, changes: AiChange[] = []): AiProposal[] {
  return proposals.map(proposal => {
    try {
      applyAiProposal(before, proposal, libraryId, changes);
      const target = aiProposalTarget(proposal), left = nativeEntity(before, target, proposal.targetId), right = nativeEntity(after, target, proposal.targetId);
      if (equal(left, right)) return proposal;
      if (!left || !right) return proposal;
      let independent = false;
      if (proposal.kind === 'native') {
        const edit = proposal.edit;
        const fieldsEqual = (a: unknown, b: unknown) => Object.keys(edit.fields).every(key => equal(record(a)[key], record(b)[key]));
        if (edit.action === 'note-update' || edit.action === 'flow-step-update' || edit.action.startsWith('block-') || edit.action.startsWith('tab-')) {
          independent = noteEditDependenciesUnchanged(left as ResearchNote, right as ResearchNote, edit);
        }
        else if (edit.action.endsWith('-save') || edit.action === 'map-update') independent = edit.action === 'relation-save'
          ? equal(record(left).relations, record(right).relations) && equal(record(left).theory, record(right).theory) : fieldsEqual(left, right);
      } else if (proposal.kind === 'append') independent = true;
      else if (proposal.kind === 'replace-text' || proposal.kind === 'delete-text') {
        independent = noteEditDependenciesUnchanged(left as ResearchNote, right as ResearchNote, {
          action: proposal.kind === 'delete-text' ? 'block-delete' : 'block-update', blockId: proposal.blockId, fields: proposal.kind === 'delete-text' ? {} : { text: proposal.content },
        });
      }
      if (!independent && proposal.kind === 'native' && proposal.edit.action === 'block-insert')
        independent = insertionSurvives(left as ResearchNote, right as ResearchNote, proposal.edit);
      const updated = independent ? proposal : target === 'note' ? rebaseReviewText(proposal, left as ResearchNote, right as ResearchNote) : undefined;
      if (!updated) return proposal;
      const rebased = { ...updated, before: structuredClone(right) } as AiProposal;
      applyAiProposal(after, rebased, libraryId);
      return rebased;
    } catch { return proposal; }
  });
}
