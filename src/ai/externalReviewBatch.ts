import type { LibraryDeltaWrite, LibraryWriteReceipt } from '../state/researchLibraryDelta.ts';
import type { ResearchNotebookState } from '../domain/researchNotebook.ts';
import type { AiConversationSummary } from './conversations.ts';
import { AI_SESSION_PROPOSAL_LIMIT } from './limits.ts';
import type { AiNativeProposal } from './nativeProposals.ts';
import { applyExternalEdit, reviewAddresses, undoExternalEdit, versionFields, versionPair } from './reviewMerge.ts';
import { externalEditActions, type ExternalReview, type ReviewEvent } from './reviewEvents.ts';
import type { AiSession } from './session.ts';

export interface ReviewTarget { noteId: string; title: string; ids: string[] }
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
    if (!target || typeof target.noteId !== 'string' || !target.noteId || notes.has(target.noteId) ||
        typeof target.title !== 'string' || !Array.isArray(target.ids) || !target.ids.length ||
        ids.size + target.ids.length > AI_SESSION_PROPOSAL_LIMIT) return false;
    notes.add(target.noteId);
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
    item.kind === 'native' && item.libraryId === session.libraryId && item.target === 'note' && !!item.targetId &&
    item.edit.noteId === item.targetId && externalEditActions.has(item.edit.action) &&
    (!submitted || submitted.has(item.id)) && !ignored.has(item.id));
  return { submittedAt, proposals };
}
export function submissionBatches(session: AiSession, ids: string[]): ReviewBatch[] {
  const submission = externalSubmission(session);
  if (!submission || !session.conversationId) throw new Error(reviewChanged);
  const selected = new Set(ids);
  const batches = submission.proposals.filter(item => selected.has(item.id)).map(item => ({
    ids: [item.id], noteId: item.targetId, title: item.title,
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

function adjustmentFields({ edit }: AiNativeProposal) {
  return edit.action === 'tab-update' || edit.action === 'tab-insert' ? { title: edit.title } : edit.fields;
}

export function summarizeExternalReview(session: AiSession): ExternalReviewSummary | undefined {
  const review = externalSubmission(session);
  if (!review) return;
  const targets = new Map<string, ReviewTarget>();
  for (const proposal of review.proposals) {
    if (reviewStatus(session, proposal.id) !== 'pending') continue;
    const noteId = proposal.targetId;
    const title = proposal.before && 'title' in proposal.before ? proposal.before.title : proposal.title;
    const target = targets.get(noteId) ?? { noteId, title, ids: [] };
    target.ids.push(proposal.id);
    targets.set(noteId, target);
  }
  return { submittedAt: review.submittedAt, targets: [...targets.values()] };
}

export function groupReviewBatches(sessions: AiConversationSummary[]) {
  const notes = new Map<string, ReviewBatch[]>();
  for (const { conversationId, review, reviewRevision } of sessions) {
    if (!conversationId || !isReviewSummary(review)) continue;
    for (const target of review.targets) {
      const batches = notes.get(target.noteId) ?? [];
      batches.push({ ...target, conversationId, submittedAt: review.submittedAt, revision: reviewRevision });
      notes.set(target.noteId, batches);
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
  conversationId: string; noteId: string; proposalId: string; message: string;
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
    return { session, revision, proposals, submittedAt: review.submittedAt };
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
  const steps = tasks.flatMap(task => task.proposals.map(proposal => ({ proposal, row: byId.get(task.session.conversationId!)! })));
  if (action === 'undo') {
    const order = ({ proposal, row }: typeof steps[number]) => row.session.externalReview?.events?.findLast(e =>
      e.proposalId === proposal.id && (e.action === 'apply' || e.action === 'resolve'))?.at ?? row.session.updatedAt ?? '';
    steps.reverse().sort((a, b) => order(b).localeCompare(order(a)) ||
      (a.row === b.row ? b.row.session.changes.findIndex(c => c.proposalId === b.proposal.id) -
        a.row.session.changes.findIndex(c => c.proposalId === a.proposal.id) : 0));
  }
  for (const { proposal, row } of steps) {
    const { session } = row;
    const { id, targetId, edit } = proposal;
    const addresses = reviewAddresses(edit);
    const problem: ReviewProblem = { conversationId: session.conversationId!, proposalId: id, noteId: targetId, message: '' };
    const event: ReviewEvent = { action, at, proposalId: id, group, baseRevision: decision.baseRevision };
    const current = () => versionFields(notebook.notes.find(note => note.id === targetId), edit);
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
    } while (issues.size !== previousSize);
    const safe = selection.map(request => ({ ...request,
      ids: request.ids.filter(id => !issues.has(JSON.stringify([request.conversationId, id]))) })).filter(item => item.ids.length);
    throw new ReviewConflict([...issues.values()], safe);
  }
  return { notebook, updates: [...byId.values()], sameCount };
}
