import { createsLiterature } from './literatureReferences.ts';
import { checkDraftNoteReferences, proposalDependencies, withProposalDependencies } from './proposalDependencies.ts';
import type { ResearchNotebookState } from '../domain/researchNotebook.ts';
import { applyAiProposal, type AiChange, type AiProposal } from './proposals.ts';
import { nativeEditEffects, nativeEntity, nativeFingerprint, runNativeEdit, type AiNativeTarget } from './nativeEdits.ts';

export const aiProposalTarget = (proposal: AiProposal): AiNativeTarget => proposal.kind === 'native' ? proposal.target : proposal.kind === 'term' ? 'term' : 'note';
export const aiProposalTargetKey = (proposal: AiProposal) => JSON.stringify([aiProposalTarget(proposal), proposal.targetId]);

/** Preflight every original baseline before composing; rebasing is local to this reviewed group. */
export function applyAiProposalGroup(state: ResearchNotebookState, proposals: AiProposal[], libraryId: string, approvedChanges: AiChange[] = []) {
  // Validate note baselines against the original notes plus only the selected new sources.
  const isSource = (proposal: AiProposal) => createsLiterature(proposal) ||
    proposal.kind === 'native' && proposal.edit.action === 'symbol-save' && !proposal.before;
  const sources = proposals.filter(isSource);
  const rest = proposals.filter(proposal => !isSource(proposal));
  const dependencies = proposalDependencies(rest);
  const ordered = withProposalDependencies(rest, rest, false, dependencies);
  let withSources = state;
  for (const source of sources) withSources = applyAiProposal(withSources, source, libraryId, approvedChanges).state;
  for (const proposal of ordered) {
    if (dependencies.get(proposal.id)?.length) continue;
    applyAiProposal(['note', 'term'].includes(aiProposalTarget(proposal)) ? withSources : state, proposal, libraryId, approvedChanges);
  }
  let current = state;
  const changes: AiChange[] = [];
  const mergedIds: string[] = [];
  for (const proposal of [...sources, ...ordered]) {
    const target = aiProposalTarget(proposal);
    const before = nativeEntity(current, target, proposal.targetId);
    // Dependent edits must validate against the actual selected providers, not the original notebook.
    const next = dependencies.get(proposal.id)?.length ? applyAiProposal(current, proposal, libraryId, approvedChanges).state
      : proposal.kind === 'native' ? runNativeEdit(current, proposal.edit)
      : applyAiProposal(current, { ...proposal, before: before as typeof proposal.before } as AiProposal, libraryId).state;
    const effects = nativeEditEffects(current, next);
    if (effects.length) changes.push({ proposalId: proposal.id, libraryId, target, targetId: proposal.targetId, before: structuredClone(before),
      after: nativeFingerprint(nativeEntity(next, target, proposal.targetId)), baseline: nativeFingerprint(proposal.before), effects });
    else mergedIds.push(proposal.id);
    current = next;
  }
  checkDraftNoteReferences(state, current);
  return { state: current, changes, mergedIds };
}
