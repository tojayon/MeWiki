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
