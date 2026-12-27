import { describe, expect, it } from 'vitest';
import { createNotebookFixture } from '../domain/testUtils/notebook.ts';
import { researchNoteLinkMarkdown, researchTextNoteReferences } from '../domain/researchNoteLinks.ts';
import { noteEmbedSelectionError } from '../domain/researchNoteEmbed.ts';
import { updateResearchNote, type ResearchNotebookState } from '../domain/researchNotebook.ts';
import { createNativeProposal, type AiNativeProposal } from './nativeProposals.ts';
import { applyAiProposal, undoAiChange } from './proposals.ts';
import { planExternalApprovals, ReviewConflict } from './externalReviewBatch.ts';
import { applyAiProposalGroup } from './proposalGroup.ts';
import { checkDraftNoteReferences, proposalDependencies, withProposalDependencies } from './proposalDependencies.ts';
import { createAiSession, restoreAiSessionSnapshot } from './session.ts';

const library = 'draft-approval', first = 'fixture-definition', second = 'fixture-conditions';
const insert = (state: ResearchNotebookState, noteId: string, blockType: string, fields: Record<string, unknown>) =>
  createNativeProposal(state, library, { action: 'block-insert', noteId, blockType, fields });
const linkTo = (p: AiNativeProposal, kind: 'callout' | 'formula') =>
  researchNoteLinkMarkdown({ id: p.targetId, title: '来源' }, { kind, blockId: p.edit.generatedId, title: '定理' });

function staged() {
  const state = createNotebookFixture();
  const theorem = insert(state, first, 'callout', { title: '定理', text: '命题成立。' });
  const draft = applyAiProposal(state, theorem, library).state;
  const formula = insert(draft, second, 'formula', { tex: 'x=1', derivationReferences: [
    { title: '定理', sourceNoteId: first, blockIds: [theorem.edit.generatedId] },
  ] });
  // Native tool staging freezes the saved target baseline, never an unapproved overlay.
  const text = insert(state, second, 'paragraph', { text: '根据' + linkTo(formula, 'formula') });
  return { state, theorem, formula, text };
}

function submission(proposals: AiNativeProposal[]) {
  const conversationId = 'review';
  const session = restoreAiSessionSnapshot(library, JSON.parse(JSON.stringify({ ...createAiSession(library), conversationId, proposals,
    externalReview: { submittedAt: new Date().toISOString(), proposalIds: proposals.map(p => p.id) },
  })))!;
  expect(session).toBeTruthy();
  const select = (...items: AiNativeProposal[]) => [{ conversationId, ids: items.map(p => p.id) }];
  return { select, snapshots: [{ session, revision: 'r' }] };
}

describe('draft note reference dependencies', () => {
  it('resolves formulas and inline links transitively and protects later citations on isolated undo', () => {
    const { state, theorem, formula, text } = staged();
    const proposals = [text, formula, theorem];
    expect(proposalDependencies(proposals).get(text.id)).toEqual([formula.id]);
    expect(withProposalDependencies(proposals, [text])).toEqual([theorem, formula, text]);
    expect(withProposalDependencies(proposals, [theorem], true)).toEqual([text, formula, theorem]);
    const { select, snapshots } = submission(proposals);
    expect(() => planExternalApprovals(state, library, select(text), snapshots)).toThrow(ReviewConflict);
    expect(() => planExternalApprovals(state, library, select(formula), snapshots)).toThrow(ReviewConflict);
    const full = select(...proposals);
    const applied = planExternalApprovals(state, library, full, snapshots);
    expect(applied.updates[0].session.changes.map(change => change.proposalId)).toEqual([theorem.id, formula.id, text.id]);
    expect(() => planExternalApprovals(applied.notebook, library, select(formula), applied.updates, { action: 'undo' })).toThrow(/引用/);
    expect(() => planExternalApprovals(applied.notebook, library, select(theorem), applied.updates, { action: 'undo' })).toThrow(/引用/);
    const undone = planExternalApprovals(applied.notebook, library, full, applied.updates, { action: 'undo' });
    expect(undone.notebook.notes).toEqual(state.notes);
    const internal = applyAiProposalGroup(state, proposals, library);
    expect(internal.changes.map(change => change.proposalId)).toEqual([theorem.id, formula.id, text.id]);
    expect(() => applyAiProposalGroup(state, [text], library)).toThrow(/引用/);
    expect(() => undoAiChange(internal.state, internal.changes[0], library)).toThrow(/引用/);
  });

  it('requires every selected block of a custom @ link including the second source and guards individual undo', () => {
    const state = createNotebookFixture();
    const source = state.notes.find(note => note.id === first)!;
    const premise = insert(state, first, 'paragraph', { text: '条件' });
    const claim = insert(state, first, 'formula', { tex: 'x=1' });
    const blockIds = [premise.edit.generatedId, claim.edit.generatedId];
    const text = researchNoteLinkMarkdown(source, undefined, { blockIds, label: '定理 A' });
    const ref = insert(state, second, 'paragraph', { text });
    const all = [ref, claim, premise];
    expect(withProposalDependencies(all, [ref])).toEqual([premise, claim, ref]);
    expect(withProposalDependencies(all, [claim], true)).toEqual([ref, claim]);
    const { snapshots, select } = submission(all);
    expect(() => planExternalApprovals(state, library, select(premise, ref), snapshots)).toThrow(ReviewConflict);
    expect(() => applyAiProposalGroup(state, [premise, ref], library)).toThrow(/引用/);
    const result = planExternalApprovals(state, library, select(...all), snapshots);
    for (const item of [premise, claim]) {
      expect(() => planExternalApprovals(result.notebook, library, select(item), result.updates, { action: 'undo' })).toThrow(/引用/);
    }
    const restored = planExternalApprovals(result.notebook, library, select(...all), result.updates, { action: 'undo' });
    expect(restored.notebook.notes).toEqual(state.notes);
  });

  it('orders new notes before same-batch selections, but never approves an unselected source', () => {
    const state = createNotebookFixture();
    const source = createNativeProposal(state, library, { action: 'note-create', fields: { title: '来源', content: '## 定义\n\n原文' } });
    const draft = applyAiProposal(state, source, library).state;
    const embed = insert(draft, first, 'noteEmbed', { sourceNoteId: source.targetId, blockIds: source.edit.noteBlocks!.map(block => block.id) });
    const cite = insert(draft, second, 'paragraph', { text: researchNoteLinkMarkdown({ id: source.targetId, title: '来源' }) });
    const all = [embed, cite, source];
    const { snapshots, select } = submission(all);
    expect(withProposalDependencies(all, [embed])).toEqual([source, embed]);
    expect(withProposalDependencies(all, [cite])).toEqual([source, cite]);
    expect(() => planExternalApprovals(state, library, select(cite), snapshots)).toThrow(ReviewConflict);
    const applied = planExternalApprovals(state, library, select(...all), snapshots);
    expect(applied.notebook.notes.at(-1)?.id).toBe(source.targetId);
    const undone = planExternalApprovals(applied.notebook, library, select(...all), applied.updates, { action: 'undo' });
    expect(undone.notebook.notes).toEqual(state.notes);
  });

  it('protects new @ references while allowing untouched stale links and ignoring code examples', () => {
    const { state, theorem } = staged();
    const url = linkTo(theorem, 'callout');
    const note = state.notes.find(note => note.id === second)!;
    note.blocks = [{ type: 'paragraph', id: 'stale', text: url }];
    const replace = (text: string) => createNativeProposal(state, library, { action: 'block-update', noteId: second, blockId: 'stale', fields: { text } });
    expect(() => applyAiProposal(state, replace('更新前缀' + url), library)).not.toThrow();
    expect(() => applyAiProposal(state, replace(url + ' ' + url), library)).toThrow(/引用/);
    const code = insert(state, first, 'paragraph', { text: '`' + url + '`' });
    expect(proposalDependencies([code, theorem]).get(code.id)).toEqual([]);
    expect(() => applyAiProposal(state, code, library)).not.toThrow();
    expect(researchTextNoteReferences('[定理][x]\n\n[x]: ' + url.slice(url.indexOf('](') + 2, -1))[0]?.atom?.blockId).toBe(theorem.edit.generatedId);
  });

  it('rejects a failed source and all downstream changes from the safe subset, retaining unrelated edits', () => {
    const { state, theorem, formula, text } = staged();
    const note = state.notes.find(note => note.id === first)!;
    const other = insert(state, second, 'paragraph', { text: '独立段落' });
    const conflicted = updateResearchNote(state, first, { blocks: [
      ...note.blocks, { type: 'paragraph', id: theorem.edit.generatedId, text: '同编号的其他内容' },
    ] });
    const all = [theorem, formula, text, other];
    const { snapshots, select } = submission(all);
    try {
      planExternalApprovals(conflicted, library, select(...all), snapshots);
      expect.fail('Expected an identity collision');
    } catch (cause) {
      expect(cause).toBeInstanceOf(ReviewConflict);
      expect((cause as ReviewConflict).safe).toEqual(select(other));
    }
  });

  it('supports an existing-note reference and an insertion anchored to this batch’s new theorem', () => {
    const { state, theorem } = staged();
    const draft = applyAiProposal(state, theorem, library).state;
    const before = createNativeProposal(draft, library, {
      action: 'block-insert', noteId: first, beforeBlockId: theorem.edit.generatedId, blockType: 'paragraph', fields: { text: '新增前提' },
    });
    before.before = theorem.before;
    const reference = createNativeProposal(state, library, { action: 'block-update', noteId: first,
      blockId: first + ':text', fields: { text: '由' + linkTo(theorem, 'callout') + '得证。' } });
    const all = [reference, before, theorem];
    expect(withProposalDependencies(all, [before])).toEqual([theorem, before]);
    expect(withProposalDependencies(all, [reference])).toEqual([theorem, reference]);
    const { snapshots, select } = submission(all);
    const external = planExternalApprovals(state, library, select(...all), snapshots);
    const internal = applyAiProposalGroup(state, all, library);
    for (const notebook of [external.notebook, internal.state]) {
      const blocks = notebook.notes.find(note => note.id === first)!.blocks;
      expect(blocks.slice(-2).map(block => block.id)).toEqual([before.edit.generatedId, theorem.edit.generatedId]);
    }
    expect(() => planExternalApprovals(external.notebook, library, select(theorem), external.updates, { action: 'undo' })).toThrow(/引用/);
  });

  it('treats a pending tab as a link target and guards removal even if its parent remains', () => {
    const state = createNotebookFixture();
    const note = state.notes.find(note => note.id === first)!;
    note.blocks = [{ id: 'group', type: 'examples', tabs: [{ id: 'old', title: '旧页', blocks: [] }] }];
    const tab = createNativeProposal(state, library, { action: 'tab-insert', noteId: first, blockId: 'group', title: '新页' });
    const link = researchNoteLinkMarkdown(note, { blockId: 'group', kind: 'tab', childId: tab.edit.generatedId, title: '新页' });
    const cite = insert(state, second, 'paragraph', { text: link });
    expect(withProposalDependencies([cite, tab], [cite])).toEqual([tab, cite]);
    const applied = applyAiProposalGroup(state, [cite, tab], library);
    expect(() => undoAiChange(applied.state, applied.changes[0], library)).toThrow(/引用/);
  });

  it('allows discarding a cyclic draft while preventing accidental approval', () => {
    const { state, theorem } = staged();
    const reverse = insert(state, second, 'callout', { title: '引用', text: linkTo(theorem, 'callout') });
    if (theorem.edit.block?.type !== 'callout') throw new Error('missing theorem');
    theorem.edit.block.text = linkTo(reverse, 'callout');
    expect(() => withProposalDependencies([theorem, reverse], [theorem])).toThrow(/循环/);
    expect(withProposalDependencies([theorem, reverse], [theorem], true)).toEqual([reverse, theorem]);
  });

  it('detects cycles between formula derivations and nested selections', () => {
    const state = createNotebookFixture(), owner = state.notes.find(note => note.id === first)!;
    const ref = (blockId: string) => ({ title: '依据', sourceNoteId: first, blockIds: [blockId] });
    owner.blocks = [
      { type: 'formula', id: 'one', tex: 'x', derivationReferences: [ref('two')] },
      { type: 'formula', id: 'two', tex: 'y', derivationReferences: [ref('three')] },
      { type: 'noteEmbed', id: 'three', ...ref('one') },
    ];
    expect(noteEmbedSelectionError(state.notes, { noteId: first, blockId: 'one' }, ref('two'))).toContain('循环');
    expect(() => checkDraftNoteReferences(createNotebookFixture(), state)).toThrow(/循环/);
  });
});
