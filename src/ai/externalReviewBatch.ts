import type { LibraryDeltaWrite, LibraryWriteReceipt } from '../state/researchLibraryDelta.ts';
import { findResearchBlock, researchContainerId } from '../domain/researchBlockTree.ts';
import type { ResearchNotebookState } from '../domain/researchNotebook.ts';
import type { AiConversationSummary } from './conversations.ts';
import { AI_SESSION_PROPOSAL_LIMIT } from './limits.ts';
import type { AiNativeProposal } from './nativeProposals.ts';
import { proposalDependencies, proposalFolderReferences, withProposalDependencies } from './proposalDependencies.ts';
import { applyExternalEdit, reviewAddresses, suggestedFields, undoExternalEdit, versionFields, versionPair } from './reviewMerge.ts';
import { nativeEditTarget, nativeEntity, type AiNativeTarget } from './nativeEdits.ts';
import { externalEditActions, type ExternalReview, type ReviewEvent } from './reviewEvents.ts';
import type { AiSession } from './session.ts';

export type ReviewTargetType = 'note' | 'literature' | 'symbol' | 'term' | 'folder';
export interface ReviewTarget { noteId: string; targetType?: ReviewTargetType; title: string; ids: string[]; createIn?: 'foundation' | 'research' }
function reviewTargetType({ target }: AiNativeProposal): ReviewTargetType {
  if (target === 'map') throw new Error(reviewChanged);
  return target;
}
export interface ExternalReviewSummary { submittedAt: string; targets: ReviewTarget[] }
export interface ReviewBatch extends ReviewTarget {
  conversationId: string; submittedAt: string; revision?: string;
}
export interface ReviewSnapshot { revision: string; session: AiSession }
export interface ReviewSelection { conversationId: string; revision?: string; ids: string[] }
export interface ReviewReceipt {
  revisions: string[];
  saved?: LibraryWriteReceipt & { exportGrant?: string };
}
export interface ReviewStorage {
  read(selection: ReviewSelection[]): Promise<ReviewSnapshot[]>;
  save(values: ReviewSnapshot[], write?: LibraryDeltaWrite): Promise<ReviewReceipt>;
}
export const reviewChanged = '待审建议已变化，请重新打开对话历史后再试。';
const legacyTitle = /^外部智能体修改建议 · (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)$/;
export function legacyReviewDate(title?: string) {
  const date = legacyTitle.exec(title ?? '')?.[1];
  return date && Number.isFinite(Date.parse(date)) ? date : undefined;
}
/** A damaged optional index must not prevent the rest of conversation history from opening. */
export function isReviewSummary(value: ExternalReviewSummary | undefined): value is ExternalReviewSummary {
  if (!value || typeof value.submittedAt !== 'string' || !Number.isFinite(Date.parse(value.submittedAt)) ||
      !Array.isArray(value.targets) || value.targets.length > AI_SESSION_PROPOSAL_LIMIT) return false;
  const ids = new Set<string>(), notes = new Set<string>();
  for (const target of value.targets) {
    const groupKey = JSON.stringify([target?.targetType ?? 'note', target?.noteId]);
    if (!target || typeof target.noteId !== 'string' || !target.noteId || notes.has(groupKey) ||
        (target.targetType !== undefined && !['note', 'literature', 'symbol', 'term', 'folder'].includes(target.targetType)) ||
        (target.createIn !== undefined && target.createIn !== 'foundation' && target.createIn !== 'research') ||
        typeof target.title !== 'string' || !Array.isArray(target.ids) || !target.ids.length ||
        ids.size + target.ids.length > AI_SESSION_PROPOSAL_LIMIT) return false;
    notes.add(groupKey);
    for (const id of target.ids) {
      if (typeof id !== 'string' || !id || ids.has(id)) return false;
      ids.add(id);
    }
  }
  return true;
}

export function externalSubmission(session: AiSession) {
  const external = session.externalReview;
  const submittedAt = external?.submittedAt ?? legacyReviewDate(session.conversationTitle);
  if (typeof submittedAt !== 'string' || !Number.isFinite(Date.parse(submittedAt)) || !session.conversationId ||
      (external && !Array.isArray(external.proposalIds))) return;
  const submitted = external && new Set(external.proposalIds);
  const ignored = new Set(session.history.flatMap(item => item.activity?.proposalIds ?? []));
  const proposals = session.proposals.filter((item): item is AiNativeProposal =>
    item.kind === 'native' && item.libraryId === session.libraryId && !!item.targetId &&
    nativeEditTarget(item.edit).target === item.target && nativeEditTarget(item.edit).id === item.targetId && externalEditActions.has(item.edit.action) &&
    (!submitted || submitted.has(item.id)) && !ignored.has(item.id));
  return { submittedAt, proposals };
}
export function submissionBatches(session: AiSession, ids: string[]): ReviewBatch[] {
  const submission = externalSubmission(session);
  if (!submission || !session.conversationId) throw new Error(reviewChanged);
  const selected = new Set(ids);
  const batches = submission.proposals.filter(item => selected.has(item.id)).map(item => ({
    ids: [item.id], noteId: item.targetId, targetType: reviewTargetType(item), title: item.title,
    conversationId: session.conversationId!, submittedAt: submission.submittedAt,
  }));
  if (!ids.length || batches.length !== ids.length) throw new Error(reviewChanged);
  return batches;
}

export function recordExternalAdjustment(session: AiSession, original: AiNativeProposal, adjusted: AiNativeProposal, baseRevision?: string): ExternalReview {
  const metadata = reviewMetadata(session);
  return { ...metadata, events: [...metadata.events ?? [], {
    action: 'adjust', at: new Date().toISOString(), group: crypto.randomUUID(), proposalId: original.id,
    baseRevision, before: adjustmentFields(original), after: adjustmentFields(adjusted),
  }] };
}

function adjustmentFields(proposal: AiNativeProposal) {
  const { edit } = proposal;
  if (edit.action === 'note-create') return suggestedFields(proposal);
  return edit.action === 'tab-update' || edit.action === 'tab-insert' ? { title: edit.title } : edit.fields;
}

export function summarizeExternalReview(session: AiSession): ExternalReviewSummary | undefined {
  const review = externalSubmission(session);
  if (!review) return;
  const targets = new Map<string, ReviewTarget>();
  for (const proposal of review.proposals) {
    if (reviewStatus(session, proposal.id) !== 'pending') continue;
    const noteId = proposal.targetId;
    const targetType = reviewTargetType(proposal);
    const groupKey = JSON.stringify([targetType, noteId]);
    const title = (proposal.before && 'title' in proposal.before ? proposal.before.title : proposal.title) || proposal.title;
    const target: ReviewTarget = targets.get(groupKey) ?? { noteId, targetType, title, ids: [] };
    if (proposal.edit.action === 'note-create' || proposal.edit.action === 'folder-create')
      target.createIn = proposal.edit.fields.library === 'foundation' ? 'foundation' : 'research';
    target.ids.push(proposal.id);
    targets.set(groupKey, target);
  }
  return { submittedAt: review.submittedAt, targets: [...targets.values()] };
}

export function groupReviewBatches(sessions: AiConversationSummary[]) {
  const notes = new Map<string, ReviewBatch[]>();
  for (const { conversationId, review, reviewRevision } of sessions) {
    if (!conversationId || !isReviewSummary(review)) continue;
    for (const target of review.targets) {
      const targetKey = JSON.stringify([target.targetType ?? 'note', target.noteId]);
      const batches = notes.get(targetKey) ?? [];
      batches.push({ ...target, conversationId, submittedAt: review.submittedAt, revision: reviewRevision });
      notes.set(targetKey, batches);
    }
  }
  return [...notes.values()].map(batches => batches.sort((a, b) => b.submittedAt.localeCompare(a.submittedAt)))
    .sort((a, b) => b[0].submittedAt.localeCompare(a[0].submittedAt));
}

export function reviewSelection(batches: ReviewBatch[]): ReviewSelection[] {
  const requests = new Map<string, ReviewSelection>();
  for (const { conversationId, revision, ids } of batches) {
    const request = requests.get(conversationId) ?? { conversationId, revision, ids: [] };
    if (revision !== request.revision) throw new Error(reviewChanged);
    request.ids.push(...ids);
    requests.set(conversationId, request);
  }
  return [...requests.values()];
}

export function reviewStatus(session: AiSession, id: string) {
  if (session.changes.some(item => item.proposalId === id)) return 'applied';
  if (session.mergedIds?.includes(id)) return 'same';
  if (session.rejectedIds?.includes(id)) return 'archived';
  return session.appliedIds.includes(id) ? 'undone' : 'pending';
}

export function reviewMetadata(session: AiSession): ExternalReview {
  if (session.externalReview) return session.externalReview;
  const original = externalSubmission(session);
  if (!original) throw new Error(reviewChanged);
  return { submittedAt: original.submittedAt, proposalIds: original.proposals.map(item => item.id) };
}

export interface ReviewProblem {
  conversationId: string; noteId: string; targetType?: ReviewTargetType; proposalId: string; message: string;
}
export interface ReviewDecision {
  action: 'apply' | 'archive' | 'restore' | 'resolve' | 'undo';
  text?: Record<string, string>;
  baseRevision?: string;
  resolveUndo?: boolean;
}
export class ReviewConflict extends Error {
  problems: ReviewProblem[];
  batch: ReviewProblem;
  safe: ReviewSelection[];
  constructor(problems: ReviewProblem[], safe: ReviewSelection[]) {
    super(problems[0].message);
    this.batch = problems[0];
    this.problems = problems;
    this.safe = safe;
  }
}

function validateSelection(libraryId: string, selection: ReviewSelection[], snapshots: ReviewSnapshot[], { action }: ReviewDecision) {
  const byId = new Map(selection.map(item => [item.conversationId, item]));
  if (!selection.length || byId.size !== selection.length || snapshots.length !== selection.length ||
      (action === 'resolve' && (selection.length !== 1 || selection[0].ids.length !== 1))) throw new Error(reviewChanged);
  return snapshots.map(({ session, revision }) => {
    const review = externalSubmission(session), id = session.conversationId;
    const request = id && byId.get(id);
    if (!id || !request || !review || session.libraryId !== libraryId || session.status === 'running' ||
        (request.revision !== undefined && request.revision !== revision) || !request.ids.length) throw new Error(reviewChanged);
    byId.delete(id);
    const ids = new Set(request.ids);
    const proposals = review.proposals.filter(item => ids.has(item.id));
    if (proposals.length !== request.ids.length || ids.size !== request.ids.length ||
        new Set(session.proposals.map(item => item.id)).size !== session.proposals.length) throw new Error(reviewChanged);
    for (const item of proposals) {
      const status = reviewStatus(session, item.id);
      const allowed = action === 'undo' ? status === 'applied'
        : action === 'restore' ? ['archived','undone','same'].includes(status)
        : status === 'pending' || status === 'undone';
      if (!allowed) throw new Error(reviewChanged);
    }
    // An unrelated folder with the same ID cannot stand in for a skipped creation.
    const skippedFolders = new Set(review.proposals.filter(item => item.edit.action === 'folder-create' &&
      !ids.has(item.id) && !['applied', 'same'].includes(reviewStatus(session, item.id))).map(item => item.targetId));
    return { session, revision, proposals, submittedAt: review.submittedAt, skippedFolders };
  }).sort((a, b) => a.submittedAt.localeCompare(b.submittedAt));
}

function recordDecision(session: AiSession, proposal: AiNativeProposal, event: ReviewEvent, change?: AiSession['changes'][number]): AiSession {
  const id = proposal.id, external = reviewMetadata(session);
  const without = (items: string[] = []) => items.filter(value => value !== id);
  const changes = session.changes.filter(item => item.proposalId !== id);
  if (change) changes.push(change);
  const appliedIds = without(session.appliedIds);
  if (event.action !== 'restore' && event.action !== 'archive') appliedIds.push(id);
  if (event.action === 'archive' && session.appliedIds.includes(id)) appliedIds.push(id);
  const rejectedIds = without(session.rejectedIds), mergedIds = without(session.mergedIds);
  if (event.action === 'archive') rejectedIds.push(id);
  if (event.action === 'same') mergedIds.push(id);
  return { ...session, appliedIds, rejectedIds, mergedIds, changes,
    externalReview: { ...external, events: [...external.events ?? [], event] } };
}

/** A deletion and a conflicting edit inside it must both stay out of the safe subset.
 * Only link ancestor scopes that are actually being deleted in this selection. */
function deletionScopes({ target, targetId, before, edit }: AiNativeProposal) {
  if (target !== 'note' || !before || !('blocks' in before)) return [];
  const key = (block?: string, tab?: string) => JSON.stringify(['deletion', targetId, block, tab]);
  const scopes = [key()];
  const id = edit.blockId ?? (edit.container && researchContainerId(edit.container));
  if (!id) return scopes;
  for (const parent of findResearchBlock(before.blocks, id)?.path ?? []) {
    scopes.push(key(researchContainerId(parent)));
    if ('tabId' in parent) scopes.push(key(parent.exampleBlockId, parent.tabId));
  }
  scopes.push(key(id));
  const tab = edit.tabId ?? (edit.container && 'tabId' in edit.container ? edit.container.tabId : undefined);
  if (tab) scopes.push(key(id, tab));
  return scopes;
}

/** Preflight the full selection. A conflicting pair is excluded together from the optional safe subset. */
export function planExternalApprovals(state: ResearchNotebookState, libraryId: string, selection: ReviewSelection[],
  snapshots: ReviewSnapshot[], decision: ReviewDecision = { action: 'apply' }) {
  const tasks = validateSelection(libraryId, selection, snapshots, decision);
  if ((decision.resolveUndo || decision.text) &&
      (selection.length !== 1 || selection[0].ids.length !== 1 ||
        !(decision.action === 'resolve' || decision.action === 'undo' && decision.resolveUndo))) throw new Error(reviewChanged);
  const { action } = decision;
  const group = crypto.randomUUID(), at = new Date().toISOString();
  const issues = new Map<string, ReviewProblem>();
  const writes = new Map<string, ReviewProblem[]>();
  const key = (item: ReviewProblem) => JSON.stringify([item.conversationId, item.proposalId]);
  const byId = new Map(tasks.map(item => [item.session.conversationId!, { revision: item.revision, session: item.session }]));
  let notebook = state, sameCount = 0;
  // Staged symbols can be linked from terms, and earlier note drafts can reference both.
  const order = (proposal: AiNativeProposal) => {
    // Apply inserts against the original order, then remove the requested
    // siblings. A library change must not invalidate other edits to this note.
    if (proposal.edit.action === 'block-delete' || proposal.edit.action === 'tab-delete') return 3;
    if (proposal.edit.action === 'block-move' || proposal.edit.action === 'tab-move') return 4;
    if (proposal.edit.action === 'note-update' && 'library' in proposal.edit.fields) return 5;
    if (proposal.edit.action === 'note-delete') return 6;
    if (proposal.before !== null) return 2;
    if (proposal.target === 'symbol' || proposal.target === 'literature') return 0;
    return proposal.target === 'term' ? 1 : 2;
  };
  const steps = tasks.flatMap(task => {
    const conversationId = task.session.conversationId!;
    let proposals = task.proposals;
    const graph = proposalDependencies(proposals);
    if (action === 'apply') {
      proposals.sort((a, b) => order(a) - order(b));
      try { proposals = withProposalDependencies(proposals, proposals, false, graph); }
      catch (error) {
        for (const proposal of proposals) {
          const issue = { conversationId, proposalId: proposal.id, noteId: proposal.targetId, targetType: reviewTargetType(proposal),
            message: error instanceof Error ? error.message : reviewChanged };
          issues.set(key(issue), issue);
        }
      }
    }
    return proposals.map(proposal => ({ proposal, row: byId.get(conversationId)!, prerequisites: graph.get(proposal.id) ?? [],
      missingFolder: proposalFolderReferences(proposal).some(id => task.skippedFolders.has(id)) }));
  });
  if (action === 'undo') {
    const order = ({ proposal, row }: typeof steps[number]) => row.session.externalReview?.events?.findLast(e =>
      e.proposalId === proposal.id && (e.action === 'apply' || e.action === 'resolve'))?.at ?? row.session.updatedAt ?? '';
    steps.reverse().sort((a, b) => order(b).localeCompare(order(a)) ||
      (a.row === b.row ? b.row.session.changes.findIndex(c => c.proposalId === b.proposal.id) -
        a.row.session.changes.findIndex(c => c.proposalId === a.proposal.id) : 0));
  }
  const deleting = new Set(steps.flatMap(({ proposal }) =>
    proposal.target === 'note' && proposal.edit.action.endsWith('-delete') ? deletionScopes(proposal).slice(-1) : []));
  for (const { proposal, row, missingFolder } of steps) {
    const { session } = row;
    const { id, targetId, edit } = proposal;
    const addresses = reviewAddresses(edit);
    if (deleting.size) addresses.push(...deletionScopes(proposal).filter(scope => deleting.has(scope)));
    const problem: ReviewProblem = { conversationId: session.conversationId!, proposalId: id, noteId: targetId, targetType: reviewTargetType(proposal), message: '' };
    const event: ReviewEvent = { action, at, proposalId: id, group, baseRevision: decision.baseRevision };
    const current = () => versionFields(nativeEntity(notebook, proposal.target as AiNativeTarget, targetId) as Record<string, unknown> | null, edit);
    try {
      if (action === 'archive' || action === 'restore') {
        row.session = recordDecision(session, proposal, event);
      } else if (action === 'undo') {
        event.before = current();
        notebook = undoExternalEdit(notebook, proposal, session.changes.find(item => item.proposalId === id)!, libraryId,
          decision.resolveUndo ? { text: decision.text } : undefined);
        event.after = current();
        row.session = recordDecision(session, proposal, event);
      } else {
        if (missingFolder) throw new Error('目标目录尚未批准，请先批准新建目录或一并批准。');
        const result = applyExternalEdit(notebook, proposal, libraryId, action === 'resolve', decision.text);
        if (result.change) Object.assign(event, versionPair(result.change, edit));
        else { event.action = 'same'; event.after = current(); sameCount++; }
        row.session = recordDecision(session, proposal, event, result.change);
        notebook = result.state;
      }
    } catch (cause) {
      problem.message = cause instanceof Error ? cause.message : reviewChanged;
      issues.set(key(problem), problem);
    }
    for (const address of addresses) {
      const peers = writes.get(address) ?? [];
      peers.push(problem);
      writes.set(address, peers);
    }
  }
  if (issues.size) {
    // A multi-field edit can connect several writes. Never silently favor one of the alternatives.
    let previousSize;
    do {
      previousSize = issues.size;
      for (const peers of writes.values()) {
        if (!peers.some(item => issues.has(key(item)))) continue;
        for (const item of peers) if (!issues.has(key(item)))
          issues.set(key(item), { ...item, message: '所选建议修改了同一处内容，请逐项核对。' });
      }
      // A failed source must not leave a link in the safe subset, even when its ID collided
      // with unrelated existing content. Undo has the reverse dependency direction.
      for (const { proposal, row, prerequisites } of steps) {
        const conversationId = row.session.conversationId!;
        for (const parent of prerequisites) {
          const [first, next] = action === 'undo' ? [proposal.id, parent] : [parent, proposal.id];
          if (!issues.has(JSON.stringify([conversationId, first])) || issues.has(JSON.stringify([conversationId, next]))) continue;
          const affected = row.session.proposals.find(item => item.id === next)!;
          const issue = { conversationId, proposalId: next, noteId: affected.targetId,
            ...(affected.kind === 'native' ? { targetType: reviewTargetType(affected) } : {}), message: '关联建议存在冲突，请先核对引用来源。' };
          issues.set(key(issue), issue);
        }
      }
    } while (issues.size !== previousSize);
    const safe = selection.map(request => ({ ...request,
      ids: request.ids.filter(id => !issues.has(JSON.stringify([request.conversationId, id]))) })).filter(item => item.ids.length);
    throw new ReviewConflict([...issues.values()], safe);
  }
  return { notebook, updates: [...byId.values()], sameCount };
}
