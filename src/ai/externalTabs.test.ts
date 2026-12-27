import { describe, expect, it } from 'vitest';
import { createNotebookFixture } from '../domain/testUtils/notebook.ts';
import { updateResearchNote, type ResearchNotebookState } from '../domain/researchNotebook.ts';
import type { ResearchExampleTab, ResearchExamplesBlock } from '../domain/researchExamples.ts';
import { createExternalAiReview, externalAiTools } from './externalReview.ts';
import { planExternalApprovals, ReviewConflict, summarizeExternalReview } from './externalReviewBatch.ts';
import { createNativeProposal } from './nativeProposals.ts';
import { runNativeEdit } from './nativeEdits.ts';
import { reviseAiProposal } from './reviewDecisions.ts';
import { AI_SESSION_PROPOSAL_LIMIT, AI_SNAPSHOT_DEPTH_LIMIT } from './limits.ts';
import { restoreAiSessionSnapshot, type AiSession } from './session.ts';
import { createAiToolContext, executeAiTool } from './tools.ts';

const library = 'fixture', noteId = 'fixture-definition', blockId = 'responses';
const sourceNoteId = 'fixture-conditions', sourceBlockId = sourceNoteId + ':text';
const reference = { sourceNoteId, sourceTitle: '适用条件', blockIds: [sourceBlockId] };
const group: ResearchExamplesBlock = { id: blockId, type: 'examples', title: '全响应解析解', tabs: [
  { id: 'one', title: 'Plant-01', blocks: [] },
  { id: 'two', title: '标签 2', blocks: [{ type: 'noteEmbed', id: 'ref2', ...reference }] },
] };
const base = updateResearchNote(createNotebookFixture(), noteId, { blocks: [group] });
const rename = { action: 'tab-update', noteId, blockId, tabId: 'two', title: 'Plant-02' };
const insert = { action: 'tab-insert', noteId, blockId, title: 'Plant-03' };
const embed = (container: unknown) => ({ action: 'block-insert', noteId, blockType: 'noteEmbed', container, fields: reference });
const groups = (state: ResearchNotebookState) => state.notes.find(note => note.id === noteId)!.blocks as ResearchExamplesBlock[];
const withTabs = (tabs: ResearchExampleTab[]) => updateResearchNote(base, noteId, { blocks: [{ ...group, tabs }] });
const reopen = (session: AiSession) => restoreAiSessionSnapshot(library, JSON.parse(JSON.stringify(session)))!;
function connect(notebook = base) {
  const archived: AiSession[] = [];
  let revision = 'base';
  const call = createExternalAiReview({ libraryId: library, read: async () => ({ revision, notebook }),
    archive: async (_, session) => { archived.push(session); } });
  const propose = (input: Record<string, unknown>) => call('propose_edit', input) as Promise<{
    proposalId: string; blockId: string; tabId: string; container: { exampleBlockId: string; tabId: string };
    tabs: { id: string; title: string; container: { exampleBlockId: string; tabId: string } }[];
  }>;
  const submit = async () => {
    const receipt = await call('submit_review');
    const session = reopen(archived.at(-1)!);
    expect(session).toBeTruthy();
    const ids = session.proposals.map(item => item.id);
    expect(summarizeExternalReview(session)?.targets).toMatchObject([{ noteId, ids }]);
    return { receipt, snapshots: [{ session, revision }], selection: [{ conversationId: session.conversationId!, ids }] };
  };
  return { call, propose, submit, change: () => { revision = 'changed'; } };
}

describe('native tab suggestions through MCP', () => {
  it('publishes the four tab actions and exact, executable title parameters', async () => {
    const { call, propose } = connect();
    for (const name of ['get_edit_schema', 'propose_edit']) {
      const tool = externalAiTools.find(item => item.name === name)!;
      expect(tool.inputSchema.properties).toMatchObject({ action: { enum: expect.arrayContaining(['tab-insert', 'tab-update']) } });
    }
    expect(await call('get_capabilities')).toMatchObject({ contentTypes: expect.arrayContaining([
      expect.objectContaining({ type: 'examples', actions: expect.arrayContaining(['tab-insert', 'tab-update']) }),
    ]) });
    expect(await call('get_edit_schema', { action: 'tab-update' })).toMatchObject({
      parameters: { required: expect.arrayContaining(['noteId', 'blockId', 'tabId', 'title']) },
    });
    await expect(propose(rename)).rejects.toThrow(/读取/);
    expect(await call('read_block', { noteId, blockId })).toMatchObject({
      operations: ['block-update', 'block-delete', 'block-move', 'tab-insert', 'tab-update', 'tab-delete', 'tab-move'], tabs: [{ id: 'one' }, { id: 'two', blockIds: ['ref2'] }],
    });
    for (const input of [{ ...rename, title: ' ' }, { ...rename, tabId: 'missing' }, { ...insert, beforeTabId: 'missing' },
      { ...insert, title: 'data:forbidden' }, { ...rename, title: 'webbench-asset:' + 'a'.repeat(64) },
      { ...insert, tabBlocks: [group] }, { ...insert, fields: { tabs: [] } }, { ...insert, action: 'tab-delete' },
      { ...rename, action: 'tab-move' }, { action: 'block-update', noteId, blockId, fields: { tabs: [] } }])
      await expect(propose(input)).rejects.toThrow();
  });

  it('renames a live tab without touching its reference and adds a populated tab in one approval', async () => {
    const { call, propose, submit } = connect();
    await call('read_note_sections', { noteId, sectionId: null });
    const first = await propose(rename);
    expect(await propose(rename)).toMatchObject({ duplicate: true, staged: 1, proposalId: first.proposalId });
    const added = await propose({ ...insert, beforeTabId: 'two' });
    expect(added.container).toEqual({ exampleBlockId: blockId, tabId: added.tabId });
    await expect(propose(embed(added.container))).rejects.toThrow(/读取/);
    await call('read_note', { noteId: sourceNoteId });
    await expect(propose(embed(added.container))).rejects.toThrow(/读取/);
    await call('read_block', { noteId: sourceNoteId, blockId: sourceBlockId });
    const child = await propose(embed(added.container));
    expect(child).toMatchObject({ proposalId: added.proposalId, combined: true, staged: 2, blockId: expect.any(String) });
    expect(groups(base)[0]).toEqual(group);
    const { receipt, selection, snapshots } = await submit();
    expect(receipt).toMatchObject({ count: 2 });
    await expect(propose(embed(added.container))).rejects.toThrow();
    const result = planExternalApprovals(base, library, selection, snapshots);
    const tabs = groups(result.notebook)[0].tabs;
    expect(tabs).toEqual([group.tabs[0], { id: added.tabId, title: insert.title,
      blocks: [{ type: 'noteEmbed', id: child.blockId, ...reference }] }, { ...group.tabs[1], title: rename.title }]);
    const session = reopen(result.updates[0].session);
    expect(session.externalReview?.events).toMatchObject([
      { before: { title: '标签 2' }, after: { title: 'Plant-02' } },
      { before: {}, after: { tab: tabs[1] } },
    ]);
    expect(planExternalApprovals(result.notebook, library, selection, snapshots).sameCount).toBe(2);
    const later = { ...tabs[2], blocks: [...tabs[2].blocks, { type: 'paragraph' as const, id: 'after', text: '后来的编辑' }] };
    const undone = planExternalApprovals(withTabs([tabs[0], tabs[1], later]), library, selection, [{ session, revision: 'r' }], { action: 'undo' });
    expect(groups(undone.notebook)[0].tabs).toEqual([tabs[0], { ...later, title: '标签 2' }]);
    const replay = planExternalApprovals(undone.notebook, library, selection, undone.updates);
    expect(groups(replay.notebook)[0].tabs).toEqual([tabs[0], tabs[1], later]);
    const missing = updateResearchNote(base, sourceNoteId, { blocks: [] });
    expect(() => planExternalApprovals(missing, library, selection, snapshots)).toThrow(ReviewConflict);
  });

  it('creates and fills a whole group including default pages without expanding the read scope', async () => {
    const { call, propose, submit, change } = connect();
    await call('read_note', { noteId });
    const created = await propose({ action: 'block-insert', noteId, blockType: 'examples', fields: { title: '新分组' } });
    expect(created.tabs).toMatchObject([{ title: '标签 1' }, { title: '标签 2' }]);
    for (const [index, tab] of created.tabs.entries()) {
      expect(await propose({ ...rename, blockId: created.blockId, tabId: tab.id, title: '方案 ' + (index + 1) }))
        .toMatchObject({ combined: true, proposalId: created.proposalId });
    }
    const third = await propose({ ...insert, blockId: created.blockId });
    const inside = { action: 'block-insert', noteId, blockType: 'paragraph', fields: { text: '演示' } };
    await propose({ ...inside, container: created.tabs[0].container });
    await propose({ ...inside, container: third.container });
    await expect(propose({ ...inside, container: { ...third.container, tabId: 'two' } })).rejects.toThrow();
    await expect(propose({ ...inside, noteId: sourceNoteId, container: third.container })).rejects.toThrow();
    await expect(propose({ ...inside, container: third.container, blockType: 'external' })).rejects.toThrow();
    await expect(propose({ ...inside, container: third.container, fields: { text: 'data:forbidden' } })).rejects.toThrow();
    const { selection, snapshots } = await submit();
    expect(selection[0].ids).toEqual([created.proposalId]);
    const result = planExternalApprovals(base, library, selection, snapshots);
    expect(groups(result.notebook)[1]).toMatchObject({ title: '新分组', id: created.blockId, tabs: [
      { id: created.tabs[0].id, title: '方案 1', blocks: [{ text: '演示' }] },
      { id: created.tabs[1].id, title: '方案 2', blocks: [] },
      { id: third.tabId, title: 'Plant-03', blocks: [{ text: '演示' }] },
    ] });
    expect(reopen(result.updates[0].session).changes).toHaveLength(1);
    await call('read_block', { noteId, blockId });
    const pending = await propose(insert);
    change();
    expect(await propose({ ...inside, container: pending.container })).toMatchObject({ combined: true, staged: 1 });
    await submit();
    await expect(propose({ ...inside, container: pending.container })).rejects.toThrow();
  });

  it('distinguishes sibling identities, alternative titles and user edits made since submission', async () => {
    const { call, propose, submit } = connect();
    await call('read_block', { noteId, blockId });
    const first = await propose(rename);
    const sibling = await propose({ ...rename, tabId: 'one' });
    expect(sibling).toMatchObject({ staged: 2 });
    expect(await propose({ ...rename, title: 'Plant-04' })).toMatchObject({ staged: 2, replaced: true, proposalId: first.proposalId });
    const { selection, snapshots } = await submit();
    try {
      const changed = withTabs([group.tabs[0], { ...group.tabs[1], title: '用户更新' }]);
      planExternalApprovals(changed, library, selection, snapshots);
      throw new Error('Expected a conflict');
    } catch (reason) {
      expect(reason).toBeInstanceOf(ReviewConflict);
      expect((reason as ReviewConflict).safe[0].ids).toEqual([sibling.proposalId]);
    }
    const chosen = [{ ...selection[0], ids: [first.proposalId] }];
    const current = withTabs([group.tabs[0], { ...group.tabs[1], title: '手写的标题' }]);
    expect(() => planExternalApprovals(current, library, chosen, snapshots)).toThrow(ReviewConflict);
    const merged = planExternalApprovals(current, library, chosen, snapshots, { action: 'resolve', text: { title: '合并标题' } });
    expect(groups(merged.notebook)[0].tabs[1]).toEqual({ ...group.tabs[1], title: '合并标题' });
    const later = withTabs([group.tabs[0], { ...group.tabs[1], title: '再次改名' }]);
    expect(() => planExternalApprovals(later, library, chosen, merged.updates, { action: 'undo' })).toThrow(ReviewConflict);
    const undo = planExternalApprovals(later, library, chosen, merged.updates, { action: 'undo', resolveUndo: true });
    expect(groups(undo.notebook)[0].tabs[1].title).toBe('手写的标题');
    const deleted = withTabs([{ ...group.tabs[1], id: 'replacement' }]);
    expect(() => planExternalApprovals(deleted, library, chosen, snapshots, { action: 'resolve' })).toThrow(ReviewConflict);
    expect(() => planExternalApprovals(current, library, chosen, snapshots, { action: 'resolve', text: { title: '  ' } })).toThrow(ReviewConflict);
  });

  it('never overwrites a reused ID or removes a populated or moved tab on undo', async () => {
    const { call, propose, submit } = connect();
    await call('read_block', { noteId, blockId });
    const created = await propose(insert);
    const { selection, snapshots } = await submit();
    const result = planExternalApprovals(base, library, selection, snapshots);
    const tab = groups(result.notebook)[0].tabs[2];
    const edited = withTabs([...group.tabs, { ...tab, blocks: [{ type: 'paragraph', text: '保留', id: 'new' }] }]);
    const moved = withTabs([tab, ...group.tabs]);
    expect(() => planExternalApprovals(edited, library, selection, snapshots)).toThrow(ReviewConflict);
    for (const later of [moved, edited])
      expect(() => planExternalApprovals(later, library, selection, result.updates, { action: 'undo', resolveUndo: true })).toThrow(ReviewConflict);
    const sibling = { ...tab, id: 'sibling' };
    const shifted = withTabs([sibling, ...group.tabs, tab]);
    const undone = planExternalApprovals(shifted, library, selection, result.updates, { action: 'undo' });
    expect(groups(undone.notebook)[0].tabs).toEqual([sibling, ...group.tabs]);
    const proposal = createNativeProposal(base, library, insert);
    expect(() => runNativeEdit(edited, { ...proposal.edit, generatedId: created.tabId })).toThrow();
  });

  it('isolates pending pages and keeps approved children safe when the title is revised or a child is referenced', async () => {
    const { call, propose, submit } = connect();
    await call('read_block', { noteId, blockId });
    const added = await propose(insert);
    const inside = { action: 'block-insert', noteId, blockType: 'paragraph', container: added.container, fields: { text: '响应' } };
    const separate = connect();
    await separate.call('read_block', { noteId, blockId });
    await expect(separate.propose(inside)).rejects.toThrow();
    const child = await propose(inside);
    const { snapshots, selection } = await submit();
    const session = snapshots[0].session;
    const revised = reviseAiProposal(base, session.proposals[0], { title: '手动改名' }, library);
    expect(revised).toMatchObject({ id: added.proposalId, edit: { generatedId: added.tabId, tabBlocks: [{ id: child.blockId, text: '响应' }] } });
    snapshots[0].session = reopen({ ...session, proposals: [revised] });
    const accepted = planExternalApprovals(base, library, selection, snapshots);
    expect(groups(accepted.notebook)[0].tabs[2]).toMatchObject({ id: added.tabId, title: '手动改名', blocks: [{ id: child.blockId }] });
    const linked = updateResearchNote(accepted.notebook, sourceNoteId, { blocks: [
      ...base.notes.find(note => note.id === sourceNoteId)!.blocks,
      { type: 'noteEmbed', id: 'later', sourceNoteId: noteId, sourceTitle: '新内容', blockIds: [child.blockId] },
    ] });
    expect(() => planExternalApprovals(linked, library, selection, accepted.updates, { action: 'undo', resolveUndo: true })).toThrow(ReviewConflict);
    if (revised.kind !== 'native') throw new Error('Expected a native proposal');
    for (const invalid of [{ type: 'external', id: 'ext' }, { type: 'paragraph', id: 'ref2', text: '重复 ID' }]) {
      const corrupted = { ...revised, edit: { ...revised.edit, tabBlocks: [invalid] } };
      expect(restoreAiSessionSnapshot(library, { ...session, proposals: [corrupted] })).toBeNull();
    }
  });

  it('keeps deliberately identical pages separate and rejects a reference loop in a pending page', async () => {
    const { call, propose, submit } = connect();
    await call('read_note', { noteId });
    await call('read_block', { noteId, blockId });
    const first = await propose(insert), second = await propose(insert);
    expect(first.tabId).not.toBe(second.tabId);
    await expect(propose({ ...embed(first.container), fields: { sourceNoteId: noteId, sourceTitle: '自身', blockIds: [blockId] } })).rejects.toThrow();
    const { snapshots, selection } = await submit();
    const accepted = planExternalApprovals(base, library, selection, snapshots);
    expect(groups(accepted.notebook)[0].tabs.slice(2)).toEqual([first, second].map(({ tabId }) => ({ id: tabId, title: insert.title, blocks: [] })));
  });

  it('can fill the last available suggestion without opening a new one', async () => {
    const { call, propose, submit } = connect();
    await call('read_block', { noteId, blockId });
    await call('read_note', { noteId: sourceNoteId });
    await call('read_block', { noteId: sourceNoteId, blockId: sourceBlockId });
    for (let i = 1; i < AI_SESSION_PROPOSAL_LIMIT; ++i) await propose({ ...insert, title: '方案 ' + i });
    const last = await propose(insert);
    await expect(propose(insert)).rejects.toThrow(/submit_review/);
    expect(await propose(embed(last.container))).toMatchObject({
      combined: true, proposalId: last.proposalId, staged: AI_SESSION_PROPOSAL_LIMIT, remaining: 0,
    });
    const { snapshots } = await submit();
    expect(snapshots[0].session.proposals.at(-1)).toMatchObject({ edit: { tabBlocks: [{ type: 'noteEmbed', ...reference }] } });
  });

  it('keeps nested drafts restorable when an insertion would exceed the saved note depth', async () => {
    const { call, propose, submit } = connect();
    await call('read_block', { noteId, blockId });
    let { container } = await propose(insert);
    const nested = { action: 'block-insert', noteId, blockType: 'examples', fields: { title: '嵌套分组' } };
    for (let level = 1; level <= AI_SNAPSHOT_DEPTH_LIMIT; ++level) {
      const added = await propose({ ...nested, container });
      container = added.tabs[0].container;
    }
    await expect(propose({ ...nested, container })).rejects.toThrow(/嵌套/);
    const { snapshots } = await submit();
    expect(snapshots[0].session.proposals).toHaveLength(1);
  });

  it('supports the same staged tab composition in the built-in tools without granting access to source notes', () => {
    const ctx = createAiToolContext(base, library, [noteId]);
    executeAiTool(ctx, 'read_block', { noteId, blockId });
    const added = executeAiTool(ctx, 'propose_edit', insert) as { container: unknown; tabId: string };
    expect(added.container).toEqual({ exampleBlockId: blockId, tabId: added.tabId });
    expect(() => executeAiTool(ctx, 'propose_edit', embed(added.container))).toThrow(/授权/);
    executeAiTool(ctx, 'propose_edit', { action: 'block-insert', noteId, blockType: 'paragraph', container: added.container, fields: { text: '页内文字' } });
    expect(ctx.proposals).toHaveLength(1);
    expect(ctx.state).toEqual(base);
    const proposal = ctx.proposals[0];
    if (proposal.kind !== 'native') throw new Error('Expected a native proposal');
    expect(groups(runNativeEdit(base, proposal.edit))[0].tabs.at(-1)).toMatchObject({
      title: insert.title, id: added.tabId, blocks: [{ text: '页内文字' }],
    });
  });
});
