import { draftSummary } from './draftWorkspace.ts';
import { findResearchBlock } from '../domain/researchBlockTree.ts';
import { isMeWikiManualNote } from '../domain/meWikiManual.ts';
import type { ResearchNotebookState } from '../domain/researchNotebook.ts';
import { identifyAiConversation } from './conversations.ts';
import { planExternalApprovals, ReviewConflict } from './externalReviewBatch.ts';
import { AI_SESSION_PROPOSAL_LIMIT } from './limits.ts';
import { nativeFingerprint } from './nativeEdits.ts';
import type { AiNativeProposal } from './nativeProposals.ts';
import { reviewAddresses } from './reviewMerge.ts';
import { createAiSession, externalReviewProblem, type AiSession } from './session.ts';
import { createAiToolContext, executeAiTool, type AiToolContext } from './tools.ts';

const same = (a: unknown, b: unknown) => nativeFingerprint(a) === nativeFingerprint(b);

/** Keep original proposals immutable. Only carry read grants across revisions for unchanged sources. */
export function reviewContext(notebook: ResearchNotebookState, libraryId: string, previous?: AiToolContext) {
  const ctx = createAiToolContext(notebook, libraryId, notebook.notes.filter(note => !isMeWikiManualNote(note)).map(note => note.id));
  ctx.allNoteFolders = true;
  if (!previous || previous.libraryId !== libraryId) return ctx;
  ctx.proposals = previous.proposals;
  ctx.draftAliases = previous.draftAliases;
  const oldNotes = new Map(previous.state.notes.map(note => [note.id, note]));
  const notes = new Map(ctx.state.notes.filter(note => ctx.noteIds.has(note.id)).map(note => [note.id, note]));
  const unchanged = new Set<string>();
  for (const id of previous.sourceIds) {
    const note = notes.get(id);
    if (!note) continue;
    ctx.sourceIds.add(id);
    if (!same(oldNotes.get(id), note)) continue;
    unchanged.add(id);
    if (previous.readNoteIds.has(id)) ctx.readNoteIds.add(id);
    if (previous.readFullNoteIds.has(id)) ctx.readFullNoteIds.add(id);
    const ranges = previous.noteReadRanges.get(id), anchors = previous.sectionAnchors.get(id);
    if (ranges) ctx.noteReadRanges.set(id, ranges);
    if (anchors) ctx.sectionAnchors.set(id, anchors);
  }
  for (const key of previous.readBlockIds) {
    const [id, blockId] = JSON.parse(key) as [string, string];
    if (unchanged.has(id)) { ctx.readBlockIds.add(key); continue; }
    const before = oldNotes.get(id), current = notes.get(id);
    if (!before || !current || before.library !== current.library) continue;
    const left = findResearchBlock(before.blocks, blockId), right = findResearchBlock(current.blocks, blockId);
    if (left && right && same(left.path, right.path) && same(left.block, right.block)) ctx.readBlockIds.add(key);
  }
  for (const key of previous.readDictionaryIds) {
    const symbol = key.startsWith('symbol:'), id = key.slice(key.indexOf(':') + 1);
    const entry = (state: ResearchNotebookState) => (symbol ? state.symbols : state.terms)?.find(item => item.id === id);
    if (entry(ctx.state) && same(entry(previous.state), entry(ctx.state))) ctx.readDictionaryIds.add(key);
  }
  for (const id of new Set([...previous.readLiteratureIds, ...previous.literatureReadRanges.keys()])) {
    const entry = (state: ResearchNotebookState) => state.literature?.find(item => item.id === id);
    if (!entry(ctx.state) || !same(entry(previous.state), entry(ctx.state))) continue;
    if (previous.readLiteratureIds.has(id)) ctx.readLiteratureIds.add(id);
    const ranges = previous.literatureReadRanges.get(id);
    if (ranges) ctx.literatureReadRanges.set(id, ranges);
  }
  return ctx;
}

function stageOne(proposals: AiSession['proposals'], item: AiNativeProposal) {
  const { edit } = item;
  // Folder baselines and sibling positions are relative to the preceding operation.
  if (item.target === 'folder') {
    proposals.push(item);
    return { id: item.id };
  }
  const addresses = new Set(reviewAddresses(edit));
  const existing = proposals.filter((other): other is AiNativeProposal =>
    other.kind === 'native' && other.target === item.target && other.targetId === item.targetId &&
    (other.edit.action === edit.action && reviewAddresses(other.edit).some(key => addresses.has(key)) ||
      item.target !== 'note' && other.edit.action !== edit.action));
  if (!existing.length) {
    proposals.push(item);
    return { id: item.id };
  }
  const original = existing[0];
  // Never silently discard another field, or treat an incomplete formula as a full replacement.
  if (existing.length !== 1 || original.edit.action !== edit.action ||
      !same(Object.keys(original.edit.fields).sort(), Object.keys(edit.fields).sort()) ||
      !same(reviewAddresses(original.edit).sort(), [...addresses].sort()))
    throw new Error('部分字段与暂存建议 ' + existing.map(p => p.id).join('、') +
      ' 重叠。请用 get_review_draft 核对，保留其他字段后合并改写，或用 discard_review_items 移除旧稿。');
  if (original.edit.title === edit.title && same(original.edit.fields, edit.fields) && same(original.before, item.before) &&
      original.edit.beforeBlockId === edit.beforeBlockId && original.edit.beforeTabId === edit.beforeTabId &&
      same(original.edit.container, edit.container))
    return { id: original.id, duplicate: true };
  proposals[proposals.indexOf(original)] = { ...item, id: original.id };
  return { id: original.id, replaced: true };
}

/** Apply one tool call atomically, including automatic splitting of flow steps and nested inserts. */
export function stageReview(ctx: AiToolContext, args: Record<string, unknown>) {
  const proposals = ctx.proposals.slice();
  const start = proposals.length;
  const next = { ...ctx, proposals, nativeProposalLimit: start + AI_SESSION_PROPOSAL_LIMIT };
  const result = executeAiTool(next, 'propose_edit', args) as
    { proposalId: string; proposalIds?: string[]; combined?: boolean };
  const staged = proposals.splice(start).map(item => {
    if (item.kind !== 'native') throw new Error('外部修改仅支持原生建议。');
    return stageOne(proposals, item);
  });
  if (proposals.length > AI_SESSION_PROPOSAL_LIMIT)
    throw new Error(`本批最多暂存 ${AI_SESSION_PROPOSAL_LIMIT} 项建议，请先调用 submit_review，再继续下一批。`);
  ctx.proposals = proposals;
  ctx.draftAliases = next.draftAliases;
  const ids = staged.map(item => item.id);
  return { ...result, ...(ids.length ? { proposalId: ids[0] } : {}), ...(ids.length > 1 ? { proposalIds: ids } : {}),
    ...(staged.length && staged.every(item => item.duplicate) ? { duplicate: true } : {}),
    ...(staged.some(item => item.replaced) ? { replaced: true } : {}) };
}

export function reviewSession(ctx: AiToolContext, revision: string, draftId: string) {
  const submittedAt = new Date().toISOString();
  const titles = new Map(ctx.proposals.map(item => [JSON.stringify([item.kind === 'native' ? item.target : item.kind, item.targetId]),
    item.before && 'title' in item.before ? item.before.title : item.title]));
  const label = String(titles.values().next().value || '未命名笔记').slice(0, 180);
  return identifyAiConversation({ ...createAiSession(ctx.libraryId),
    conversationTitle: `外部智能体修改建议 · ${label}${titles.size > 1 ? ' 等 ' + titles.size + ' 项' : ''} · ${submittedAt}`,
    externalReview: { submittedAt, baseRevision: revision, proposalIds: ctx.proposals.map(item => item.id),
      ...(ctx.draftAliases?.size ? { aliases: Array.from(ctx.draftAliases, ([alias, target]) => ({ alias, ...target })) } : {}) },
    proposals: ctx.proposals.slice(), sourceIds: [...ctx.sourceIds].slice(-1000),
  }, draftId);
}

export function inspectReview(ctx: AiToolContext, revision: string, draftId: string) {
  const items = ctx.proposals.flatMap(item => {
    if (item.kind !== 'native') return [];
    const { edit } = item;
    return [{ proposalId: item.id, action: edit.action, targetId: item.targetId, title: item.title,
      ...(item.target === 'folder' ? { folderId: item.targetId, folderFields: edit.fields } : {}),
      blockId: edit.action === 'block-insert' ? edit.generatedId : edit.blockId, beforeBlockId: edit.beforeBlockId,
      container: edit.container, beforeTabId: edit.beforeTabId,
      tabId: edit.action === 'tab-insert' ? edit.generatedId : edit.tabId, stepId: edit.stepId,
      fields: edit.title !== undefined ? ['title'] : Object.keys(edit.fields) }];
  });
  const summary = draftSummary(ctx);
  if (!items.length) return { ...summary, items, conflicts: [] };
  const session = reviewSession(ctx, revision, draftId);
  const problem = externalReviewProblem(ctx.libraryId, session);
  if (problem) return { ...summary, items, problem, conflicts: [] };
  try {
    const selection = [{ conversationId: draftId, ids: items.map(item => item.proposalId) }];
    planExternalApprovals(ctx.state, ctx.libraryId, selection, [{ session, revision }]);
    return { ...summary, items, conflicts: [] };
  } catch (error) {
    if (!(error instanceof ReviewConflict)) return { ...summary, items, problem: error instanceof Error ? error.message : '草稿校验失败。', conflicts: [] };
    return { ...summary, items, conflicts: error.problems.map(({ proposalId, message }) => ({ proposalId, message })) };
  }
}
