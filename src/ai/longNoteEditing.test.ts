import { describe, expect, it } from 'vitest';
import { createNotebookFixture } from '../domain/testUtils/notebook.ts';
import { beginAiChatTask, continueAiChatTask, retryAiChatTask } from './chatActions.ts';
import { createAiSession, restoreAiSessionSnapshot } from './session.ts';
import { createAiToolContext, executeAiTool, refreshAiEditCoverage } from './tools.ts';
import { runAiTask } from './runner.ts';
import { aiSectionReview } from './noteSections.ts';
import { createNativeProposal } from './nativeProposals.ts';

const provider = { id: 'test', name: '测试服务', baseUrl: 'http://127.0.0.1:9876/v1', protocol: 'openai-chat' as const, model: 'test', hasApiKey: false };
function fixture() {
  const state = createNotebookFixture(), note = state.notes[0];
  note.blocks = [
    { id: 'first', type: 'heading', level: 2, text: '定义' },
    { id: 'first-body', type: 'paragraph', text: '定义原文' },
    { id: 'child', type: 'heading', level: 3, text: '记号' },
    { id: 'second', type: 'heading', level: 2, text: '推导' },
    { id: 'second-body', type: 'paragraph', text: '推导原文' },
    { id: 'appendix', type: 'heading', level: 2, text: '附录' },
    ...Array.from({ length: 30 }, (_, index) => ({ id: `long-${index}`, type: 'paragraph' as const, text: '长篇正文'.repeat(1000) })),
  ];
  return { state, note, context: createAiToolContext(state, 'test', [note.id]) };
}

describe('long note editing', () => {
  it('reads a heading tree and one section, then inserts at a verified root anchor without a full-note read', () => {
    const { note, context } = fixture(), noteId = note.id;
    expect(executeAiTool(context, 'read_note_sections', { noteId })).toMatchObject({ sections: [{ id: 'first', parentId: null }, { id: 'child', parentId: 'first' }, { id: 'second', parentId: null }, { id: 'appendix', parentId: null }] });
    expect(executeAiTool(context, 'read_note_sections', { noteId, sectionId: 'first' })).toMatchObject({ blocks: [{ id: 'first' }, { id: 'first-body', fields: { text: '定义原文' } }] });
    const args = { action: 'block-insert', noteId, beforeBlockId: 'first-body', blockType: 'paragraph', fields: { text: '补充定义' } };
    expect(executeAiTool(context, 'propose_edit', args)).toHaveProperty('proposalId');
    expect(context.readFullNoteIds.size).toBe(0);
    expect(aiSectionReview(context.proposals[0])).toMatchObject({ id: 'first', title: '定义' });
    expect(() => executeAiTool(context, 'propose_edit', { ...args, beforeBlockId: 'second-body' })).toThrow(/读取/);
    expect(() => executeAiTool(context, 'read_note_sections', { noteId: 'outside' })).toThrow(/授权/);
  });

  it('restores an editing task, preserves its decisions, and flags only changed sections on continuation', async () => {
    const { state, note, context } = fixture(), noteId = note.id;
    const task = beginAiChatTask(createAiSession('test'), provider, 'test', '统一公式记号', [noteId], state, undefined, true);
    const calls = [{ id: 'a', name: 'read_note_sections', arguments: JSON.stringify({ noteId, sectionId: 'first' }) }, { id: 'b', name: 'read_note_sections', arguments: JSON.stringify({ noteId, sectionId: 'second' }) }, { id: 'c', name: 'update_edit_task', arguments: JSON.stringify({ decisions: '采用正体 d', next: '检查推导', reviewedSectionIds: ['first', 'second'] }) }];
    let turn = 0;
    const progress = await runAiTask({ context, providerId: provider.id, prompt: task.prompt, editTask: task.editTask, signal: new AbortController().signal, complete: async () => ({ message: { role: 'assistant', content: '', ...(turn++ ? {} : { toolCalls: calls }) }, usage: { inputTokens: 1, outputTokens: 2 } }) });
    expect(progress.editTask).toMatchObject({ noteId, goal: '统一公式记号', decisions: '采用正体 d', next: '检查推导' });
    const restored = restoreAiSessionSnapshot('test', { ...task.session, ...progress, status: 'complete' });
    expect(restored?.editTask?.reviewed.map(section => section.id)).toEqual(['first', 'second']);
    note.blocks[1] = { ...note.blocks[1], type: 'paragraph', text: '手动改过' };
    const resumed = continueAiChatTask(restored!, [provider], state);
    expect(resumed.editTask?.reviewed.map(section => section.id)).toEqual(['first', 'second']);
    let request = '';
    await runAiTask({ context: createAiToolContext(state, 'test', [noteId]), providerId: provider.id, prompt: resumed.prompt, editTask: resumed.editTask, signal: new AbortController().signal, complete: async input => {
      request = JSON.stringify(input.messages);
      return { message: { role: 'assistant', content: '继续' }, usage: { inputTokens: 1, outputTokens: 1 } };
    } });
    expect(request).toContain('采用正体 d');
    expect(request).toContain(JSON.stringify('"changedSectionIds":["first"]').slice(1, -1));
    expect(request).not.toContain('手动改过');
  });

  it('does not treat a draft or a partial read as proof and confines writes to the task note', () => {
    const { context, note, state } = fixture();
    const noteId = note.id;
    context.editTask = beginAiChatTask(createAiSession('test'), provider, 'test', '整理附录', [noteId], state, undefined, true).editTask;
    executeAiTool(context, 'read_note_sections', { noteId, sectionId: 'appendix' });
    expect(() => executeAiTool(context, 'update_edit_task', { reviewedSectionIds: ['appendix'] })).toThrow(/完整读取/);
    executeAiTool(context, 'read_note_sections', { noteId, sectionId: 'first', draft: true });
    expect(() => executeAiTool(context, 'propose_edit', { action: 'block-update', noteId, blockId: 'first-body', fields: { text: '不应登记' } })).toThrow(/读取/);
    expect(() => executeAiTool(context, 'propose_term', { name: '术语', meaning: '定义' })).toThrow(/当前笔记/);
  });

  it('uses the same composed draft for the outline and section bodies after a cross-section move', () => {
    const { context, note, state } = fixture();
    const noteId = note.id;
    context.editTask = beginAiChatTask(createAiSession('test'), provider, 'test', '整理结构', [noteId], state, undefined, true).editTask;
    context.pendingEditProposals = [createNativeProposal(state, 'test', { action: 'block-move', noteId, blockId: 'first-body', beforeBlockId: 'second-body', fields: {} })];
    expect(executeAiTool(context, 'read_note_sections', { noteId, draft: true })).toMatchObject({ sections: expect.arrayContaining([expect.objectContaining({ id: 'second', blockCount: 3 })]) });
    expect(executeAiTool(context, 'read_note_sections', { noteId, sectionId: 'second', draft: true })).toMatchObject({ blocks: [{ id: 'second' }, { id: 'first-body' }, { id: 'second-body' }] });
    expect(executeAiTool(context, 'read_note_sections', { noteId, sectionId: 'second' })).toMatchObject({ blocks: [{ id: 'second' }, { id: 'second-body' }] });
  });

  it('restores Unicode decisions and refuses to retry with a missing editing scope', () => {
    const { context, note, state } = fixture();
    const task = beginAiChatTask(createAiSession('test'), provider, 'test', '整理正文', [note.id], state, undefined, true);
    context.editTask = task.editTask;
    const decisions = '🧭'.repeat(3000);
    executeAiTool(context, 'update_edit_task', { decisions });
    const original = { ...task.session, editTask: context.editTask, status: 'error' as const };
    expect(restoreAiSessionSnapshot('test', original)?.editTask?.decisions).toBe(decisions);
    expect(() => retryAiChatTask({ ...original, editTask: undefined }, [provider], state)).toThrow(/范围/);
  });

  it('combines unchanged chapter pages across runs without granting write access to earlier pages', () => {
    const { context, note, state } = fixture();
    const noteId = note.id;
    const task = beginAiChatTask(createAiSession('test'), provider, 'test', '分段核对附录', [noteId], state, undefined, true);
    context.editTask = task.editTask;
    const read = (ctx: typeof context, offset: number) => executeAiTool(ctx, 'read_note_sections', { noteId, sectionId: 'appendix', offset }) as { nextOffset: number | null };
    let offset = 0;
    for (let i = 0; i < 6; i++) offset = read(context, offset).nextOffset!;
    expect(() => read(context, offset)).toThrow(/上限/);
    refreshAiEditCoverage(context);
    const restored = restoreAiSessionSnapshot('test', { ...task.session, editTask: context.editTask })!;
    const continued = createAiToolContext(state, 'test', [noteId]);
    continued.editTask = restored.editTask;
    let cursor: number | null = offset;
    while (cursor !== null) cursor = read(continued, cursor).nextOffset;
    expect(executeAiTool(continued, 'update_edit_task', { reviewedSectionIds: ['appendix'] })).toHaveProperty('reviewed', 1);
    expect(() => executeAiTool(continued, 'propose_edit', { action: 'block-update', noteId, blockId: 'long-0', fields: { text: '过期读取不能授权写入' } })).toThrow(/读取/);
  });

  it('sends valid screenshot payloads even when the image exceeds the text budget', async () => {
    const { context } = fixture(), data = 'iVBORw0KGgoA' + 'A'.repeat(410000);
    let sent = '';
    const result = await runAiTask({ context, providerId: provider.id, prompt: '识别截图', images: [{ mediaType: 'image/png', data }], signal: new AbortController().signal, complete: async request => {
      sent = request.messages.at(-1)?.images?.[0].data ?? '';
      return { message: { role: 'assistant', content: '已收到' }, usage: { inputTokens: 1, outputTokens: 1 } };
    } });
    expect(result.finishReason).toBe('complete');
    expect(sent).toBe(data);
  });
});
