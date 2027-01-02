import { flattenResearchBlocks } from '../domain/researchBlockTree.ts';
import type { ResearchNotebookState } from '../domain/researchNotebook.ts';
import { canManageFolders } from './noteFolders.ts';
import { citationContext } from './literatureReferences.ts';
import { runNativeEdit } from './nativeEdits.ts';
import type { AiNativeProposal } from './nativeProposals.ts';
import type { AiProposal } from './proposals.ts';
import type { AiToolContext } from './tools.ts';
import { applyAiProposalGroup } from './proposalGroup.ts';
import { checkDraftNoteReferences, withProposalDependencies, proposalDependencies } from './proposalDependencies.ts';

export const draftInstructions = '同批新写的定理可在 block-insert 时给每块顶层 alias（如 thm:A、proof:A），保留回执 noteId 和 blockId。读取草稿用 read_note、read_note_sections 或 read_block 加 draft:true，省略时只读正式版。已有来源须先读正式版笔记和每个目标块。行内 @ 用 make_note_reference，单块传 alias 或 noteId 和 blockId，多块合引传 {"refs":["thm:A","proof:A"],"title":"定理 A 及证明"} 或同一篇的 noteId、blockIds。title 指定显示文字。将返回的 referenceMarkdown 原样写入正文，单个别名也可用 @{thm:A}。公式依据用 derivationReferences:[{"title":"定理 A","refs":["thm:A"]}]，引用笔记内容用 noteEmbed 的 fields.refs。先定义再引用，跨笔记按来源分组，避免复制定理。用 block-update 修改新块，不要重复插入。完成前用 validate_review_draft 核对依赖。';

export function draftNotebook(state: ResearchNotebookState, proposals: readonly AiProposal[]): ResearchNotebookState {
  if (!proposals.length) return state;
  return applyAiProposalGroup(state, [...proposals], proposals[0].libraryId).state;
}

export function draftSummary(ctx: AiToolContext) {
  const graph = proposalDependencies(ctx.proposals);
  return {
    aliases: Array.from(ctx.draftAliases ?? [], ([alias, address]) => ({ alias, ...address })),
    dependencies: ctx.proposals.map(({ id }) => ({ proposalId: id, requires: graph.get(id) ?? [] })),
  };
}

export function validateDraft(ctx: AiToolContext) {
  try {
    const proposals = [...ctx.pendingEditProposals, ...ctx.proposals];
    draftNotebook(ctx.state, proposals);
    return { valid: true, staged: ctx.proposals.length, ...draftSummary(ctx) };
  } catch (error) {
    return { valid: false, staged: ctx.proposals.length, problem: error instanceof Error ? error.message : '请核对待审内容。' };
  }
}

export function insertedBlocks(p: AiNativeProposal) {
  const e = p.edit;
  return e.action === 'note-create' ? e.noteBlocks ?? [] : e.action === 'tab-insert' ? e.tabBlocks ?? []
    : e.action === 'block-insert' && e.block ? [e.block] : [];
}

function additions(ctx: AiToolContext, proposals: readonly AiProposal[]) {
  return proposals.filter((p): p is AiNativeProposal => p.kind === 'native' && p.libraryId === ctx.libraryId &&
    (p.edit.action === 'note-create' || ctx.noteIds.has(p.targetId) &&
      (p.edit.action === 'block-insert' || p.edit.action === 'tab-insert')));
}

/** Read and access evidence for generated IDs is scoped to this view. Do not promote a
 * partial read of a draft into permission to replace the corresponding saved block. */
function scoped(ctx: AiToolContext, state: ResearchNotebookState, providers: AiNativeProposal[]) {
  const noteIds = new Set(ctx.noteIds), readFullNoteIds = new Set(ctx.readFullNoteIds), readBlockIds = new Set(ctx.readBlockIds);
  for (const proposal of providers) {
    if (proposal.edit.action === 'note-create') {
      noteIds.add(proposal.targetId);
      readFullNoteIds.add(proposal.targetId);
    }
    for (const block of flattenResearchBlocks(insertedBlocks(proposal)))
      readBlockIds.add(JSON.stringify([proposal.targetId, block.id]));
  }
  return { ...ctx, state, noteIds, readFullNoteIds, readBlockIds };
}

export function draftReadContext(ctx: AiToolContext): AiToolContext {
  const allowFolders = canManageFolders(ctx);
  const proposals = [...ctx.pendingEditProposals, ...ctx.proposals].filter(p => p.libraryId === ctx.libraryId &&
    (p.kind !== 'native' || p.target !== 'folder' || allowFolders) &&
    (p.kind !== 'native' || p.target !== 'note' || ctx.noteIds.has(p.targetId) || p.edit.action === 'note-create'));
  const state = draftNotebook(ctx.state, proposals);
  return { ...scoped(ctx, state, additions(ctx, proposals)), readNoteIds: new Set(), blockReadRanges: new Map(),
    noteReadRanges: new Map(), sectionAnchors: new Map(), sectionReads: new Set() };
}

/** Replay only the structure needed for the next edit. A folder deletion
 * promotes its direct members, so replay their pending assignments first. */
function structureContext(ctx: AiToolContext, insertions: boolean, deleting = false): AiToolContext {
  const all = [...ctx.pendingEditProposals, ...ctx.proposals].filter(p => p.libraryId === ctx.libraryId);
  const includeFolders = canManageFolders(ctx);
  const folders = includeFolders && all.some(p => p.kind === 'native' && p.target === 'folder');
  if (!insertions && !folders && !(deleting && includeFolders)) return ctx;
  const members = includeFolders && (deleting || all.some(p => p.kind === 'native' && p.edit.action === 'folder-delete'));
  const providers = new Set(additions(ctx, all));
  const operations = all.filter((p): p is AiNativeProposal => p.kind === 'native' &&
    (includeFolders && p.target === 'folder' || providers.has(p) && (insertions || p.edit.action === 'note-create') ||
      members && ctx.noteIds.has(p.targetId) && (p.edit.action === 'note-delete' || p.edit.action === 'note-update' &&
        ('folderId' in p.edit.fields || 'library' in p.edit.fields))));
  if (!operations.length) return ctx;
  let state = ctx.state;
  for (const p of withProposalDependencies(operations, operations)) state = runNativeEdit(state, p.edit);
  return scoped(ctx, state, operations.filter(p => providers.has(p)));
}

export function folderContext(ctx: AiToolContext, deleting = false) {
  return structureContext(ctx, false, deleting);
}

export function insertionContext(ctx: AiToolContext) {
  return structureContext(ctx, true);
}

/** Check links against the proposed tree. Unrelated text conflicts remain reviewable. */
export function validateSubmissionReferences(ctx: AiToolContext) {
  const base = citationContext(ctx).state;
  const changes = ctx.proposals.filter((p): p is AiNativeProposal => p.kind === 'native' && p.target === 'note');
  let state = base;
  for (const p of withProposalDependencies(changes, changes)) {
    if (!['note-create', 'block-insert', 'block-update', 'tab-insert', 'flow-step-update'].includes(p.edit.action)) continue;
    if (p.before && 'blocks' in p.before) {
      const note = state.notes.find(n => n.id === p.targetId);
      if (!note || p.edit.blockId && !flattenResearchBlocks(note.blocks).some(b => b.id === p.edit.blockId)) continue;
    }
    const next = runNativeEdit(state, p.edit);
    checkDraftNoteReferences(state, next);
    state = next;
  }
}
