import { describe, expect, it } from 'vitest';
import { createNotebookFixture } from '../domain/testUtils/notebook.ts';
import { updateResearchNote } from '../domain/researchNotebook.ts';
import { createExternalAiReview } from './externalReview.ts';
import { planExternalApprovals, ReviewConflict } from './externalReviewBatch.ts';
import { restoreAiSessionSnapshot, type AiSession } from './session.ts';

const libraryId = 'isolated';
const noteId = 'fixture-definition', blockId = 'line';
const source = (text: string) => updateResearchNote(createNotebookFixture(), noteId, { blocks: [
  { id: blockId, type: 'paragraph', text }, { id: 'blank', type: 'paragraph', text: '' },
] });
const line = { noteId, blockId };
const edit = (text: string) => ({ action: 'block-update', ...line, fields: { text } });
const add = { action: 'block-insert', noteId, blockType: 'paragraph', fields: { text: '补充' } };
function fixture() {
  let revision = 1, notebook = source('旧文本');
  const archived: AiSession[] = [];
  const fail: Error[] = [];
  const call = createExternalAiReview({ libraryId, read: async () => ({ revision: String(revision), notebook }),
    archive: async (rev, session) => {
      if (fail.length) { revision++; throw fail.shift(); }
      expect(rev).toBe(String(revision));
      const restored = restoreAiSessionSnapshot(libraryId, JSON.parse(JSON.stringify(session)));
      if (!restored) throw new Error('会话校验失败');
      archived.push(restored);
    } });
  return { call, archived, fail, state: () => notebook,
    update(text?: string) {
      revision++;
      notebook = text ? source(text) : updateResearchNote(notebook, 'fixture-conditions', { title: '无关修改' });
    } };
}

describe('recoverable MCP drafts', () => {
  it('retains read scope on unrelated saves, revises a line in place and only submits the latest draft once', async () => {
    const { call, archived, update, state } = fixture();
    await call('read_block', line);
    const first = await call('propose_edit', edit('初稿')) as { draftId: string; proposalId: string };
    update();
    const last = await call('propose_edit', edit('终稿')) as typeof first;
    expect(last).toMatchObject({ staged: 1, replaced: true, proposalId: first.proposalId });
    expect(last.draftId).not.toBe(first.draftId);
    await expect(call('submit_review', { draftId: first.draftId })).rejects.toThrow(/get_review_draft/);
    const receipt = await call('submit_review', { draftId: last.draftId });
    expect(receipt).toMatchObject({ count: 1, baseRevision: '2' });
    expect(await call('submit_review', { draftId: last.draftId })).toEqual(receipt);
    expect(archived).toHaveLength(1);
    expect(await call('get_review_draft')).toMatchObject({ staged: 0, lastSubmission: receipt });
    const session = archived[0];
    const plan = planExternalApprovals(state(), libraryId, [{ conversationId: session.conversationId!, ids: [first.proposalId] }], [{ session, revision: 'r' }]);
    expect(plan.notebook.notes.find(n => n.id === noteId)?.blocks).toMatchObject([{ text: '终稿' }, { text: '' }]);
  });

  it('keeps the immutable original for a real conflict and requires a fresh read before writing that line again', async () => {
    const { call, update, archived, state } = fixture();
    await call('read_block', line);
    const { proposalId } = await call('propose_edit', edit('甲')) as { proposalId: string };
    update('乙');
    await expect(call('propose_edit', edit('丙'))).rejects.toThrow(/读取/);
    expect(await call('get_review_draft')).toMatchObject({ staged: 1, conflicts: [{ proposalId }], items: [{ proposalId, blockId }] });
    await call('submit_review');
    const session = archived[0];
    expect(session.proposals[0].before).toMatchObject({ blocks: [{ text: '旧文本' }, { text: '' }] });
    expect(() => planExternalApprovals(state(), libraryId, [{ conversationId: session.conversationId!, ids: [proposalId] }], [{ session, revision: 'r' }])).toThrow(ReviewConflict);
  });

  it('keeps the original multi-field edit intact on a partial overlap or stale discard', async () => {
    const notebook = source('初稿');
    notebook.literature = [{ id: 'article', title: '初稿', year: '2020' }];
    const call = createExternalAiReview({ libraryId, read: async () => ({ revision: 'r', notebook }), archive: async () => {} });
    await call('read_literature_entry', { entryId: 'article' });
    const request = { action: 'literature-save', entryId: 'article', fields: { title: '改题', year: '2021' } };
    const original = await call('propose_edit', request) as { draftId: string; proposalId: string };
    await expect(call('propose_edit', { ...request, fields: { year: '2022' } })).rejects.toThrow(/重叠/);
    expect(await call('get_review_draft')).toMatchObject({ staged: 1, draftId: original.draftId, conflicts: [] });
    const updated = await call('propose_edit', { ...request, fields: { year: '2022', title: '改题' } }) as { draftId: string };
    await expect(call('discard_review_items', { draftId: original.draftId, proposalIds: [original.proposalId] })).rejects.toThrow(/版本已变化/);
    expect(await call('get_review_draft')).toMatchObject({ staged: 1, draftId: updated.draftId, items: [{ proposalId: original.proposalId }] });
  });

  it('retains every item on a failed archive, rejects invalid or foreign removals atomically and retries only a known revision race', async () => {
    const { call, archived, fail } = fixture();
    await call('read_note', { noteId });
    const first = await call('propose_edit', add) as { proposalId: string };
    const second = await call('propose_edit', add) as { proposalId: string };
    expect(first.proposalId).not.toBe(second.proposalId);
    fail.push(new Error('写入失败'));
    await expect(call('submit_review')).rejects.toThrow(/写入失败.*get_review_draft/);
    for (const proposalIds of [[], [first.proposalId, 'bad'], [first.proposalId, first.proposalId]])
      await expect(call('discard_review_items', { proposalIds })).rejects.toThrow();
    await expect(fixture().call('discard_review_items', { proposalIds: [first.proposalId] })).rejects.toThrow();
    expect(await call('get_review_draft')).toMatchObject({ staged: 2, conflicts: [] });
    expect(await call('discard_review_items', { proposalIds: [first.proposalId] })).toMatchObject({ staged: 1 });
    fail.push(Object.assign(new Error('并发保存'), { code: 'REVIEW_REVISION_CHANGED' }));
    expect(await call('submit_review')).toMatchObject({ count: 1, baseRevision: '3' });
    expect(archived[0].externalReview?.proposalIds).toEqual([second.proposalId]);
  });
});
