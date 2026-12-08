import type { ResearchNote } from '../domain/researchNotebook.ts';
import type { AiProposal } from './proposals.ts';
import { aiSectionBaseline, aiSectionReview, noteSections } from './noteSections.ts';
import { AI_SESSION_PROPOSAL_LIMIT } from './limits.ts';

export interface AiEditTask {
  id: string;
  noteId: string;
  contextKey: string;
  goal: string;
  decisions: string;
  next: string;
  reviewed: { id: string | null; baseline: string }[];
  coverage?: AiSectionCoverage[];
  proposalIds: string[];
  completed?: true;
}
export interface AiSectionCoverage { id: string | null; baseline: string; ranges: [number, number][] }
export const AI_SECTION_COVERAGE_LIMIT = 48;
export const AI_SECTION_RANGE_LIMIT = 64;

const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max;
const identifier = (value: unknown): value is string => text(value, 1000) && !!value;
const digest = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const boundedToolText = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max * 2 && [...value].length <= max;
export const isAiEditTaskAction = (action: string) => /^(block-|tab-|flow-step-update$|note-update$)/.test(action);

function validCoverage(value: unknown): value is AiSectionCoverage {
  if (!value || typeof value !== 'object') return false;
  const cover = value as AiSectionCoverage;
  return (cover.id === null || identifier(cover.id)) && digest(cover.baseline) && Array.isArray(cover.ranges) && cover.ranges.length <= AI_SECTION_RANGE_LIMIT &&
    cover.ranges.every((range, index) => Array.isArray(range) && range.length === 2 && range.every(Number.isSafeInteger) && range[0] >= 0 && range[0] < range[1] && range[1] <= 100000 && (!index || cover.ranges[index - 1][1] < range[0]));
}

export function restoreAiEditTask(value: unknown, proposals: AiProposal[]): AiEditTask | undefined {
  if (!value || typeof value !== 'object') return;
  const task = value as AiEditTask;
  if (!identifier(task.id) || !identifier(task.noteId) || !digest(task.contextKey) || !text(task.goal, 12000) || !task.goal.trim() ||
    !boundedToolText(task.decisions, 4000) || !boundedToolText(task.next, 3000) || !Array.isArray(task.reviewed) || task.reviewed.length > 250 ||
    task.reviewed.some(section => !section || (section.id !== null && !identifier(section.id)) || !digest(section.baseline)) ||
    new Set(task.reviewed.map(section => section.id)).size !== task.reviewed.length || !Array.isArray(task.proposalIds) || task.proposalIds.length > AI_SESSION_PROPOSAL_LIMIT ||
    task.proposalIds.some(id => !identifier(id))) return;
  const matching = new Set(proposals.filter(proposal => proposal.targetId === task.noteId).map(proposal => proposal.id));
  const coverage = Array.isArray(task.coverage) ? [...new Map(task.coverage.slice(-AI_SECTION_COVERAGE_LIMIT).filter(validCoverage).map(item => [item.id, item])).values()] : [];
  return { id: task.id, noteId: task.noteId, contextKey: task.contextKey, goal: task.goal, decisions: task.decisions, next: task.next,
    reviewed: task.reviewed.map(({ id, baseline }) => ({ id, baseline })), proposalIds: [...new Set(task.proposalIds)].filter(id => matching.has(id)),
    ...(coverage.length ? { coverage } : {}),
    ...(task.completed === true ? { completed: true } : {}) };
}

export function aiEditReadPositions(task: AiEditTask, note: ResearchNote) {
  if (!task.coverage?.length) return [];
  const sections = new Map(noteSections(note).map(section => [section.id, section]));
  return task.coverage.flatMap(({ id, baseline, ranges }) => {
    const section = sections.get(id);
    if (!section || aiSectionBaseline(section) !== baseline) return [];
    const coveredPrefix = ranges[0]?.[0] === 0 ? ranges[0][1] : 0;
    return [{ id, nextOffset: coveredPrefix < section.blocks.length ? coveredPrefix : null }];
  });
}

export function changedAiEditSections(task: AiEditTask, note: ResearchNote): (string | null)[] {
  if (!task.reviewed.length) return [];
  const sections = new Map(noteSections(note).map(section => [section.id, section]));
  return task.reviewed.flatMap(({ id, baseline }) => {
    const current = sections.get(id);
    return !current || aiSectionBaseline(current) !== baseline ? [id] : [];
  });
}

export function aiEditReviewKey(groups: Readonly<Record<string, string>> | undefined, proposal: AiProposal): string | undefined {
  const taskId = groups?.[proposal.id];
  if (!taskId) return;
  const section = aiSectionReview(proposal);
  return JSON.stringify([taskId, proposal.targetId, section ? [section.id] : []]);
}
