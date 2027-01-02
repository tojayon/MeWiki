import { describe, expect, it } from 'vitest';
import { createNotebookFixture } from '../domain/testUtils/notebook.ts';
import type { ResearchNotebookState } from '../domain/researchNotebook.ts';
import { createAiToolContext, executeAiTool } from './tools.ts';
import { applyNativeProposal, createNativeProposal } from './nativeProposals.ts';
import { undoAiChange } from './proposals.ts';
import { applyExternalEdit, undoExternalEdit, versionFields } from './reviewMerge.ts';
import { createExternalAiReview } from './externalReview.ts';
import { restoreAiSessionSnapshot, type AiSession } from './session.ts';

const noteId = 'fixture-definition', libraryId = 'example';
const note = (state: ResearchNotebookState) => state.notes.find(item => item.id === noteId)!;
const update = (folderId: string) => ({ action: 'note-update', noteId, fields: { folderId } });
function fixture() {
  const state = createNotebookFixture();
  state.folders = [
    { id: 'root', parentId: null, library: 'research', name: '试验', order: 0 },
    { id: 'source', parentId: 'root', library: 'research', name: '已整理', order: 0 },
    { id: 'other', parentId: 'root', library: 'research', name: '其它工作', order: 1 },
    { id: 'empty', parentId: null, library: 'research', name: '空目录', order: 1 },
    { id: 'foundation', parentId: null, library: 'foundation', name: '理论', order: 0 },
  ];
  Object.assign(note(state), { folderId: 'source', order: 4, tags: ['验证'] });
  state.notes.find(item => item.id === 'fixture-summary')!.folderId = 'other';
  return state;
}

describe('笔记目录与 Agent 审阅', () => {
  it('只有整库授权可编辑目录，既有目录、父级和排序锚点必须在本次查询页中', async () => {
    const state = fixture(), ctx = createAiToolContext(state, libraryId, [noteId]);
    const rename = { action: 'folder-rename', folderId: 'root', fields: { name: '合并试验' } };
    const limited = executeAiTool(ctx, 'list_notes', { foldersOnly: true }) as { items: object[] };
    expect(limited.items[0]).not.toHaveProperty('childFolderCount');
    expect(limited.items[0]).not.toHaveProperty('order');
    expect(() => executeAiTool(ctx, 'propose_edit', rename)).toThrow(/整库/);
    expect(() => executeAiTool(ctx, 'propose_edit', { action: 'folder-create', fields: { name: '新增' } })).toThrow(/整库/);
    const call = createExternalAiReview({ libraryId, read: async () => ({ revision: '1', notebook: state }), archive: async () => {} });
    expect(await call('list_notes', { foldersOnly: true, library: 'research', folderId: '', limit: 1 }))
      .toMatchObject({ total: 2, nextOffset: 1, items: [{ id: 'root', childFolderCount: 2, noteCount: 0 }] });
    await expect(call('propose_edit', { ...rename, folderId: 'empty' })).rejects.toThrow(/foldersOnly/);
    await expect(call('propose_edit', { action: 'folder-move', folderId: 'root', fields: { parentId: 'empty' } })).rejects.toThrow(/foldersOnly/);
    await expect(call('propose_edit', { action: 'folder-create', fields: { name: '插队', beforeFolderId: 'empty' } })).rejects.toThrow(/foldersOnly/);
    await call('list_notes', { foldersOnly: true });
    for (const parentId of ['source', 'foundation', 'root'])
      await expect(call('propose_edit', { action: 'folder-move', folderId: 'root', fields: { parentId } })).rejects.toThrow();
    await expect(call('propose_edit', { action: 'folder-move', folderId: 'root', fields: {} })).rejects.toThrow();
    await expect(call('propose_edit', { action: 'folder-delete', folderId: 'root', fields: { recursive: true } })).rejects.toThrow();
    await expect(call('propose_edit', { action: 'folder-create', fields: { name: '试验' } })).rejects.toThrow();
    expect(await call('get_review_draft')).toMatchObject({ staged: 0 });
    expect(await call('propose_edit', rename)).toMatchObject({ path: '合并试验' });
  });

  it('同批建立两层目录，重排、移动、归档并预览，未批准时原目录不变', async () => {
    const state = fixture(), archived: AiSession[] = [];
    const call = createExternalAiReview({ libraryId, read: async () => ({ revision: '1', notebook: state }),
      archive: async (_, session) => { archived.push(session); } });
    await call('list_notes', { foldersOnly: true });
    await call('read_note', { noteId });
    const add = (fields: object) => call('propose_edit', { action: 'folder-create', fields }) as Promise<{ folderId: string; proposalId: string }>;
    const parent = await add({ name: '项目', beforeFolderId: 'root' });
    const child = await add({ name: '计划', parentId: parent.folderId });
    expect(child).toMatchObject({ path: '项目 / 计划' });
    await call('propose_edit', { action: 'folder-move', folderId: 'empty', fields: { parentId: parent.folderId, beforeFolderId: child.folderId } });
    await call('propose_edit', update(child.folderId));
    expect(await call('list_notes', { draft: true, foldersOnly: true, library: 'research', folderId: '' }))
      .toMatchObject({ items: [{ id: parent.folderId }, { id: 'root' }] });
    expect(await call('list_notes', { draft: true, foldersOnly: true, folderId: parent.folderId }))
      .toMatchObject({ items: [{ id: 'empty', order: 0 }, { id: child.folderId, noteCount: 1 }] });
    expect(await call('list_notes', { draft: true, folderId: child.folderId }))
      .toMatchObject({ items: [{ id: noteId, folderPath: '项目 / 计划' }] });
    expect(await call('list_notes', { folderId: child.folderId })).toMatchObject({ total: 0 });
    await expect(call('discard_review_items', { proposalIds: [parent.proposalId] })).rejects.toThrow(/引用/);
    expect(await call('validate_review_draft')).toMatchObject({ valid: true, staged: 4 });
    expect(await call('submit_review')).toMatchObject({ count: 4 });
    expect(restoreAiSessionSnapshot(libraryId, archived[0])?.proposals).toHaveLength(4);
    expect(note(state).folderId).toBe('source');
    expect(state.folders).toHaveLength(5);
  });

  it('先删目录再移动上提的笔记，按上提后的目录审阅', async () => {
    const state = fixture();
    const call = createExternalAiReview({ libraryId, read: async () => ({ revision: '1', notebook: state }), archive: async () => {} });
    await call('list_notes', { foldersOnly: true });
    await call('read_note', { noteId });
    await call('propose_edit', { action: 'folder-delete', folderId: 'source' });
    await call('propose_edit', update('empty'));
    expect(await call('validate_review_draft')).toMatchObject({ valid: true, staged: 2 });
    expect(await call('list_notes', { draft: true, folderId: 'empty' })).toMatchObject({ items: [{ id: noteId }] });
  });

  it('删除非空目录只上提直属内容，出现新成员时拒绝旧稿并保留暂存', async () => {
    const state = fixture(), archived: AiSession[] = [];
    let revision = '1';
    const call = createExternalAiReview({ libraryId, read: async () => ({ revision, notebook: state }),
      archive: async (_, session) => { archived.push(session); } });
    await call('list_notes', { foldersOnly: true });
    await call('propose_edit', { action: 'folder-delete', folderId: 'root' });
    await call('propose_edit', { action: 'folder-delete', folderId: 'source' });
    expect(await call('list_notes', { draft: true, foldersOnly: true, folderId: '', library: 'research' }))
      .toMatchObject({ total: 2, items: expect.arrayContaining([expect.objectContaining({ id: 'other', parentId: null })]) });
    expect(await call('list_notes', { draft: true, folderId: '' }))
      .toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ id: noteId })]) });
    expect(await call('validate_review_draft')).toMatchObject({ valid: true });
    state.notes.find(n => n.id === 'fixture-summary')!.folderId = 'root';
    revision = '2';
    expect(await call('validate_review_draft')).toMatchObject({ valid: false });
    await expect(call('submit_review')).rejects.toThrow(/保留/);
    expect(await call('get_review_draft')).toMatchObject({ staged: 2 });
    expect(archived).toHaveLength(0);
    await call('discard_review_items', { proposalIds: (await call('get_review_draft') as { items: { proposalId: string }[] }).items.map(p => p.proposalId) });
    await expect(call('propose_edit', { action: 'folder-delete', folderId: 'empty' })).rejects.toThrow(/foldersOnly/);
  });

  it('局部授权只投影所选笔记及其祖先目录，猜测 ID 也不能扩大范围', () => {
    const state = fixture(), ctx = createAiToolContext(state, libraryId, [noteId]);
    const folders = executeAiTool(ctx, 'list_notes', { foldersOnly: true });
    expect(folders).toMatchObject({ total: 2, items: [{ id: 'root' }, { id: 'source', path: '试验 / 已整理' }] });
    expect(executeAiTool(ctx, 'list_notes', { query: '试验' })).toMatchObject({ items: [{ id: noteId, folderId: 'source' }] });
    expect(executeAiTool(ctx, 'search_notes', { query: '关系定义' })).toMatchObject({ items: [{ id: noteId, folderPath: '试验 / 已整理' }] });
    expect(() => executeAiTool(ctx, 'propose_edit', update('root'))).toThrow(/读取/);
    expect(executeAiTool(ctx, 'read_note', { noteId })).toMatchObject({ folderId: 'source', folderPath: '试验 / 已整理' });
    for (const id of ['other', 'empty', 'foundation', 'missing']) {
      expect(() => executeAiTool(ctx, 'propose_edit', update(id))).toThrow(/授权/);
      expect(() => executeAiTool(ctx, 'propose_edit', { action: 'note-create', fields: { title: '笔记', folderId: id } })).toThrow(/授权/);
    }
    expect(ctx.proposals).toHaveLength(0);
    expect(executeAiTool(ctx, 'propose_edit', update('root'))).toMatchObject({ action: 'note-update' });
  });

  it('整库目录包含空目录，支持按分区和关键词分页', () => {
    const state = fixture(), ctx = createAiToolContext(state, libraryId, state.notes.map(item => item.id),
      undefined, [], { scope: 'library', references: [], guidance: { instructions: '', skills: [] } });
    expect(executeAiTool(ctx, 'list_notes', { foldersOnly: true, library: 'research', limit: 1 })).toMatchObject({ total: 4, nextOffset: 1 });
    expect(executeAiTool(ctx, 'list_notes', { foldersOnly: true, query: '空目录' })).toMatchObject({ total: 1, items: [{ id: 'empty' }] });
    expect(() => executeAiTool(ctx, 'propose_edit', { action: 'note-create', fields: { title: '笔记', folderId: 'foundation' } })).toThrow(/分区/);
    executeAiTool(ctx, 'read_note', { noteId });
    expect(() => executeAiTool(ctx, 'propose_edit', update('foundation'))).toThrow(/分区/);
    expect(() => executeAiTool(ctx, 'propose_edit', { action: 'note-update', noteId, fields: { order: 1 } })).toThrow(/order/);
    expect(() => executeAiTool(ctx, 'propose_edit', { action: 'note-update', noteId, fields: { frontmatter: { folderId: 'empty' } } })).toThrow(/内部字段/);
  });

  it('移动或移出仅改变目标笔记归属，保留标签和正文，撤回恢复排序', () => {
    for (const folderId of ['empty', '']) {
      const state = fixture(), proposal = createNativeProposal(state, libraryId, update(folderId));
      const moved = applyNativeProposal(state, proposal, libraryId);
      expect(moved.change.effects).toHaveLength(1);
      expect(versionFields(note(moved.state), proposal.edit)).toEqual({ folderId });
      expect(note(moved.state).order).toBeUndefined();
      expect(note(moved.state).tags).toEqual(['验证']);
      expect(note(moved.state).blocks).toBe(note(state).blocks);
      expect(note(undoAiChange(moved.state, moved.change, libraryId))).toEqual(note(state));
      const gone = { ...moved.state, folders: state.folders!.filter(item => item.id !== 'source') };
      expect(() => undoAiChange(gone, moved.change, libraryId)).toThrow(/目录/);
      const concurrent = fixture();
      note(concurrent).folderId = 'other';
      expect(() => applyNativeProposal(concurrent, proposal, libraryId)).toThrow(/变化/);
      expect(() => applyExternalEdit(concurrent, proposal, libraryId)).toThrow(/不同改动/);
    }
  });

  it('分区变化不会带走旧目录，审批前重新验证目录是否存在', () => {
    const state = fixture();
    const proposal = createNativeProposal(state, libraryId, { action: 'note-update', noteId, fields: { library: 'foundation' } });
    const moved = applyNativeProposal(state, proposal, libraryId);
    expect(note(moved.state).folderId).toBeUndefined();
    expect(note(moved.state).order).toBeUndefined();
    const create = createNativeProposal(state, libraryId, { action: 'note-create', fields: { title: '模型', library: 'foundation', folderId: 'foundation' } });
    expect(applyNativeProposal(state, create, libraryId).state.notes.at(-1)?.folderId).toBe('foundation');
    const deleted = { ...state, folders: state.folders!.filter(item => !['foundation', 'empty'].includes(item.id)) };
    expect(() => applyNativeProposal(deleted, create, libraryId)).toThrow(/目录/);
    expect(() => applyExternalEdit(deleted, createNativeProposal(state, libraryId, update('empty')), libraryId)).toThrow(/目录/);
  });

  it('外部送审恢复后可合并新笔记目录，撤回归档保留后续正文改动', async () => {
    const state = fixture(), archived: AiSession[] = [];
    const call = createExternalAiReview({ libraryId, read: async () => ({ revision: 'test', notebook: state }),
      archive: async (_, session) => { archived.push(session); } });
    expect(await call('list_notes', { foldersOnly: true })).toMatchObject({ total: 5 });
    await call('read_note', { noteId });
    await call('propose_edit', update('empty'));
    const created = await call('propose_edit', { action: 'note-create', fields: { title: '实验', folderId: 'source' } }) as { noteId: string };
    await call('propose_edit', { ...update('root'), noteId: created.noteId });
    expect(await call('read_note', { noteId: created.noteId, draft: true })).toMatchObject({ folderId: 'root' });
    expect(await call('validate_review_draft')).toMatchObject({ valid: true, staged: 2 });
    expect(await call('submit_review')).toMatchObject({ count: 2 });
    expect(note(state).folderId).toBe('source');
    const session = restoreAiSessionSnapshot(libraryId, archived[0])!;
    expect(session.proposals).toHaveLength(2);
    const edit = session.proposals[0];
    if (edit.kind !== 'native') throw new Error('非原生建议');
    const applied = applyExternalEdit(state, edit, libraryId);
    expect(note(applied.state).folderId).toBe('empty');
    note(applied.state).title = '后续修改';
    const undo = undoExternalEdit(applied.state, edit, applied.change!, libraryId);
    expect(note(undo)).toMatchObject({ title: '后续修改', order: 4, folderId: 'source' });
  });
});
