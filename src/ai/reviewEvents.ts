import { AI_SESSION_PROPOSAL_LIMIT } from './limits.ts';
import type { AiNativeAction } from './nativeSchema.ts';

/** The MCP tool list, read projections, staging and history must agree. */
export const externalEditActions: ReadonlySet<string> = new Set([
  'note-create', 'note-update', 'note-delete',
  'folder-create', 'folder-rename', 'folder-move', 'folder-delete',
  'block-insert', 'block-update', 'block-delete', 'block-move', 'flow-step-update',
  'tab-insert', 'tab-update', 'tab-delete', 'tab-move', 'literature-save', 'literature-delete',
  'symbol-save', 'symbol-delete', 'term-save', 'term-delete',
] satisfies AiNativeAction[]);

export type ReviewFields = Record<string, unknown>;
export type ReviewAction = 'apply' | 'archive' | 'restore' | 'resolve' | 'undo' | 'same' | 'adjust';
export interface ReviewEvent {
  action: ReviewAction;
  proposalId: string;
  at: string;
  group: string;
  baseRevision?: string;
  before?: ReviewFields;
  after?: ReviewFields;
}
export interface ExternalReview {
  submittedAt: string;
  proposalIds: string[];
  baseRevision?: string;
  events?: ReviewEvent[];
  aliases?: { alias: string; noteId: string; blockId?: string }[];
  replaces?: string;
}
const stamp = (value: unknown): value is string => typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value));
const id = (value: unknown): value is string => typeof value === 'string' && !!value && value.length <= 1000;
const fields = (value: unknown): value is ReviewFields => !!value && typeof value === 'object' && !Array.isArray(value);

/** Events are display-only. Replaying an edit always uses a validated native proposal or change. */
export function restoreExternalReview(value: unknown, available: Set<string>): ExternalReview | undefined {
  if (!fields(value) || !stamp(value.submittedAt) || !Array.isArray(value.proposalIds) ||
      value.proposalIds.length > AI_SESSION_PROPOSAL_LIMIT || !value.proposalIds.every(id)) return;
  const ids = new Set(value.proposalIds.filter(item => available.has(item)));
  const events: ReviewEvent[] = [];
  if (Array.isArray(value.events)) for (const event of value.events) {
    if (!fields(event) || !id(event.proposalId) || !ids.has(event.proposalId) || !id(event.group) || !stamp(event.at) ||
        typeof event.action !== 'string' || !['apply','archive','restore','resolve','undo','same','adjust'].includes(event.action)) continue;
    events.push({ action: event.action as ReviewAction, group: event.group, at: event.at, proposalId: event.proposalId,
      ...(id(event.baseRevision) ? { baseRevision: event.baseRevision } : {}),
      ...(fields(event.before) ? { before: event.before } : {}),
      ...(fields(event.after) ? { after: event.after } : {}) });
  }
  const aliases = Array.isArray(value.aliases) ? value.aliases.slice(0, 10000).flatMap(item =>
    fields(item) && id(item.alias) && item.alias.length <= 80 && id(item.noteId) && (item.blockId === undefined || id(item.blockId))
      ? [{ alias: item.alias, noteId: item.noteId, ...(item.blockId ? { blockId: item.blockId } : {}) }] : []) : [];
  return { submittedAt: value.submittedAt, proposalIds: [...ids],
    ...(aliases.length ? { aliases } : {}), ...(id(value.replaces) ? { replaces: value.replaces } : {}),
    ...(id(value.baseRevision) ? { baseRevision: value.baseRevision } : {}), ...(events.length ? { events } : {}) };
}
