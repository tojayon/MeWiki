import { describe, expect, it } from 'vitest';
import { createNotebookFixture } from '../domain/testUtils/notebook.ts';
import { literatureReferenceMarkdown, literatureReferencesInMarkdown } from '../domain/researchCitation.ts';
import { researchNoteCitationNumbers } from '../domain/researchNotebook.ts';
import { createExternalAiReview } from './externalReview.ts';
import { planExternalApprovals } from './externalReviewBatch.ts';
import { applyAiProposalGroup } from './proposalGroup.ts';
import { applyAiProposal } from './proposals.ts';
import { restoreAiSessionSnapshot, type AiSession } from './session.ts';
import { buildAiSystemPrompt, createAiToolContext, executeAiTool } from './tools.ts';

const libraryId = 'test', noteId = 'fixture-definition', blockId = noteId + ':text';
const tool = 'make_literature_reference';
const fixture = () => ({
  ...createNotebookFixture(),
  literature: [{ id: 'work & 第1篇', title: '既有论文' }, { id: 'new', title: '另一本书' }],
});

describe('inline library references', () => {
  it('round trips original links, page locators and stable IDs while preserving existing source', () => {
    const state = fixture();
    const original = literatureReferenceMarkdown([{ id: state.literature[0].id }]);
    const source = '**已有结论**' + original + '。补充观点。';
    const note = state.notes.find(note => note.id === noteId)!;
    note.blocks = [{ type: 'paragraph', id: blockId, text: source }];
    const ctx = createAiToolContext(state, libraryId, [noteId]);
    expect(buildAiSystemPrompt(ctx)).toContain(tool);
    const block = executeAiTool(ctx, 'read_block', { noteId, blockId }) as {
      fields: { text: string }; readable: string; literatureReferences: ReturnType<typeof literatureReferencesInMarkdown>;
    };
    expect(block.readable).toContain('[1]');
    expect(block.fields.text).toBe(source);
    const [ref] = block.literatureReferences;
    expect(block.fields.text.slice(ref.start, ref.end)).toBe(original);
    const items = [...ref.items, { id: 'new', page: 16 }];
    const link = executeAiTool(ctx, tool, { items }) as { referenceMarkdown: string };
    expect(literatureReferencesInMarkdown(link.referenceMarkdown)[0].items).toEqual(items);
    expect(ctx.readLiteratureIds.size).toBe(0);
    expect(ctx.proposals).toHaveLength(0);
    const text = source.slice(0, -1) + link.referenceMarkdown + '。';
    executeAiTool(ctx, 'propose_edit', { action: 'block-update', noteId, blockId, fields: { text } });
    const applied = applyAiProposal(state, ctx.proposals[0], libraryId).state;
    const edited = applied.notes.find(note => note.id === noteId)!;
    expect(edited.blocks[0]).toMatchObject({ text });
    expect([...researchNoteCitationNumbers(edited)]).toEqual([['work & 第1篇', 1], ['new', 2]]);
    expect(() => applyAiProposal({ ...state, literature: state.literature.slice(0, 1) }, ctx.proposals[0], libraryId)).toThrow(/文献/);
  });

  it('rejects bad groups and unknown IDs without blocking edits to unrelated text or code', () => {
    const state = fixture(), ctx = createAiToolContext(state, libraryId, [noteId]);
    for (const items of [[], [{ id: 'other' }], [{ id: 'new' }, { id: 'new', page: 2 }],
      ...[0, -1, 1.5, '12', Number.MAX_SAFE_INTEGER + 1].map(page => [{ id: 'new', page }]),
      Array.from({ length: 101 }, () => ({ id: 'new' }))]) {
      expect(() => executeAiTool(ctx, tool, { items })).toThrow();
    }
    const broken = literatureReferenceMarkdown([{ id: 'missing' }]);
    ctx.state.notes.find(note => note.id === noteId)!.blocks = [{ type: 'paragraph', id: blockId, text: '原文' + broken }];
    executeAiTool(ctx, 'read_block', { noteId, blockId });
    const propose = (text: string) => executeAiTool(ctx, 'propose_edit', { action: 'block-update', noteId, blockId, fields: { text } });
    expect(() => propose(broken + '重复' + broken)).toThrow(/文献/);
    expect(() => propose('修订' + broken + '，代码 `' + broken + '`')).not.toThrow();
    expect(ctx.proposals).toHaveLength(1);
  });

  it('approves a staged source before an earlier note draft, including after reload, then undoes both', async () => {
    const state = fixture();
    const archived: AiSession[] = [];
    const connect = () => createExternalAiReview({ libraryId, read: async () => ({ revision: 'r1', notebook: state }),
      archive: async (_, session) => { archived.push(session); } });
    const call = connect();
    const draft = await call('propose_edit', { action: 'note-create', fields: { title: '含引文的笔记' } }) as { noteId: string };
    const added = await call('propose_edit', { action: 'literature-save', fields: { title: '同批新增论文' } }) as { entryId: string };
    const args = { items: [{ id: added.entryId }, { id: 'new' }] };
    await expect(connect()(tool, args)).rejects.toThrow(/文献/);
    const link = await call(tool, args) as { referenceMarkdown: string };
    const text = '示例' + link.referenceMarkdown + '。';
    await call('propose_edit', { action: 'block-insert', noteId: draft.noteId, blockType: 'paragraph', fields: { text } });
    expect(await call('submit_review')).toMatchObject({ count: 2 });
    await expect(call(tool, args)).rejects.toThrow(/文献/);
    const session = restoreAiSessionSnapshot(libraryId, archived[0])!;
    const conversationId = session.conversationId!, ids = session.proposals.map(item => item.id);
    const snapshots = [{ session, revision: 'r1' }];
    const selection = [{ conversationId, ids }];
    expect(() => planExternalApprovals(state, libraryId, [{ conversationId, ids: [ids[0]] }], snapshots)).toThrow(/文献/);
    const approved = planExternalApprovals(state, libraryId, selection, snapshots);
    expect(approved.notebook.notes.at(-1)?.blocks).toMatchObject([{ text }]);
    expect(approved.notebook.literature?.at(-1)?.id).toBe(added.entryId);
    expect(applyAiProposalGroup(state, session.proposals, libraryId).state.notes.at(-1)?.blocks).toMatchObject([{ text }]);
    const saved = restoreAiSessionSnapshot(libraryId, approved.updates[0].session)!;
    const restored = planExternalApprovals(approved.notebook, libraryId, selection, [{ session: saved, revision: 'r2' }], { action: 'undo' });
    expect(restored.notebook.literature).toEqual(state.literature);
    expect(restored.notebook.notes).toEqual(state.notes);
  });
});
