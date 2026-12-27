import { describe, expect, it } from 'vitest';
import { createNotebookFixture } from '../domain/testUtils/notebook.ts';
import { createResearchContentBlock, type ResearchNotebookBlock } from '../domain/researchNotebook.ts';
import { createExternalAiReview } from './externalReview.ts';
import { planExternalApprovals } from './externalReviewBatch.ts';
import { restoreAiSessionSnapshot, type AiSession } from './session.ts';

const noteId = 'fixture-definition', libraryId = 'local-test';
const target = { noteId, blockId: 'parent' };
function fixture(blocks: ResearchNotebookBlock[]) {
  const notebook = createNotebookFixture();
  notebook.notes.find(note => note.id === noteId)!.blocks = blocks;
  const saved: AiSession[] = [];
  const call = createExternalAiReview({ libraryId, read: async () => ({ notebook, revision: 'r' }),
    archive: async (_, session) => { saved.push(restoreAiSessionSnapshot(libraryId, JSON.parse(JSON.stringify(session)))!); } });
  const approve = async () => {
    await call('submit_review');
    const [session] = saved;
    const selected = [{ conversationId: session.conversationId!, ids: session.proposals.map(item => item.id) }];
    const result = planExternalApprovals(notebook, libraryId, selected, [{ session, revision: 'r' }]);
    const undone = planExternalApprovals(result.notebook, libraryId, selected, result.updates, { action: 'undo' });
    expect(undone.notebook.notes).toEqual(notebook.notes);
    return result.notebook.notes.find(note => note.id === noteId)!;
  };
  return { call, approve };
}
const parent = (blocks: ResearchNotebookBlock[]): ResearchNotebookBlock => ({
  ...createResearchContentBlock('callout') as Extract<ResearchNotebookBlock, { type: 'callout' }>, id: 'parent', blocks,
});
const plugin: ResearchNotebookBlock = { id: 'plugin', type: 'external', provider: 'unknown', contentType: 'record',
  schemaVersion: 1, title: '公开标题', summary: '公开摘要', data: { secret: 'DO_NOT_SEND' }, note: '用户备注' };

describe('MCP note editing', () => {
  it('reads, inserts and undoes decoration blocks without writing spacer text into the note', async () => {
    const { call, approve } = fixture([{ type: 'paragraph', id: 'body', text: '正文' }]);
    expect(await call('get_capabilities')).toMatchObject({ contentTypes: expect.arrayContaining([
      expect.objectContaining({ type: 'decoration', label: '修饰块', actions: expect.arrayContaining(['block-insert', 'block-update', 'block-delete', 'block-move']) }),
    ]) });
    const insertion = { action: 'block-insert', blockType: 'decoration' };
    expect(await call('get_edit_schema', insertion)).toMatchObject({ fields: { properties: {
      kind: { enum: ['spacer', 'pageBreak'] }, height: { type: 'integer' },
    } } });
    await call('read_note', { noteId });
    await call('read_block', { noteId, blockId: 'body' });
    const spacer = { kind: 'spacer', height: 72 }, page = { kind: 'pageBreak' };
    const insert = (fields: Record<string, unknown>) => call('propose_edit', { ...insertion, noteId, beforeBlockId: 'body', fields });
    for (const fields of [{ kind: 'rule' }, { ...spacer, height: -4 }, { ...spacer, height: 1.5 }, { ...spacer, height: 100000 }, { ...spacer, text: '正文' }, { ...page, height: 72 }])
      await expect(insert(fields)).rejects.toThrow();
    await insert(spacer);
    await insert(page);
    const { blocks } = await approve();
    expect(blocks).toMatchObject([{ type: 'decoration', ...spacer }, { type: 'decoration', ...page }, { type: 'paragraph', id: 'body', text: '正文' }]);
    const next = fixture(blocks);
    expect(await next.call('read_block', { noteId, blockId: blocks[0].id })).toMatchObject({ fields: spacer, readable: expect.stringContaining('72') });
    expect(await next.call('read_block', { noteId, blockId: blocks[1].id })).toMatchObject({ fields: page, readable: expect.stringContaining('分页符') });
    await next.call('propose_edit', { action: 'block-delete', noteId, blockId: blocks[1].id });
    expect((await next.approve()).blocks).toEqual([blocks[0], blocks[2]]);
  });

  it('restores the original custom height after switching between a spacer and a page break', async () => {
    const { call, approve } = fixture([
      { id: 'gap', type: 'decoration', kind: 'spacer', height: 117 },
      { id: 'break', type: 'decoration', kind: 'pageBreak' },
    ]);
    await call('read_block', { noteId, blockId: 'gap' });
    await call('read_block', { noteId, blockId: 'break' });
    const update = (blockId: string, fields: Record<string, unknown>) => call('propose_edit', { action: 'block-update', noteId, blockId, fields });
    await expect(update('break', { height: 80 })).rejects.toThrow(/height/);
    await update('gap', { kind: 'pageBreak' });
    await update('break', { kind: 'spacer', height: 128 });
    expect((await approve()).blocks).toEqual([
      { id: 'gap', type: 'decoration', kind: 'pageBreak' },
      { id: 'break', type: 'decoration', kind: 'spacer', height: 128 },
    ]);
  });

  it('reads nested user fields without private data and removes the last block as a single proposal', async () => {
    const tabs = createResearchContentBlock('examples')!;
    if (tabs.type !== 'examples') throw new Error();
    tabs.tabs[0].blocks = [plugin, { id: 'math', type: 'formula', tex: 'x=1', caption: '' }];
    const { call, approve } = fixture([parent([tabs])]);
    const remove = { action: 'block-delete', ...target };
    await call('read_block', target);
    await expect(call('propose_edit', remove)).rejects.toThrow(/includeDescendants/);
    const tree = await call('read_block', { ...target, includeDescendants: true });
    expect(JSON.stringify(tree)).not.toContain('DO_NOT_SEND');
    expect(tree).toMatchObject({ descendants: [{ type: 'examples' }, { fields: { note: '用户备注' } }, { fields: { tex: 'x=1' } }] });
    expect(await call('propose_edit', remove)).toMatchObject({ staged: 1 });
    expect(await call('propose_edit', remove)).toMatchObject({ duplicate: true, staged: 1 });
    expect((await approve()).blocks).toEqual([]);
  });

  it('requires gap-free pages from the same projection before deleting a large subtree', async () => {
    const { call, approve } = fixture([parent(Array.from({ length: 3 }, (_, i) => ({
      id: 'p' + i, type: 'paragraph', text: '文字'.repeat(11000),
    })))]);
    const remove = { action: 'block-delete', ...target };
    const read = async (offset: number) => await call('read_block', { ...target, includeDescendants: true, offset }) as
      { blockJson: string; nextOffset: number | null };
    const first = await read(0);
    const pieces = [first.blockJson];
    let offset: number | null = first.nextOffset! * 2;
    while (offset !== null) {
      const next = await read(offset);
      pieces.push(next.blockJson);
      offset = next.nextOffset;
    }
    await call('read_block', target);
    await expect(call('propose_edit', remove)).rejects.toThrow(/读取/);
    pieces.splice(1, 0, (await read(first.nextOffset!)).blockJson);
    expect(JSON.parse(pieces.join('')).descendants).toHaveLength(3);
    await call('propose_edit', remove);
    expect((await approve()).blocks).toEqual([]);
  });

  it('updates all native content types in one review and restores the original data', async () => {
    const edits = {
      paragraph: { text: '修订段落' }, heading: { text: '新标题' }, markdown: { text: '> 修订' },
      list: { items: ['修订项'] }, callout: { title: '新提示' }, formula: { caption: '新说明' }, decoration: { height: 96 },
      examples: { title: '新组名' }, bookmark: { title: '新链接' }, citation: { title: '新题录' },
      dataset: { title: '新数据集' }, diagram: { title: '新图' }, flow: { title: '新流程' },
      media: { caption: '新图注' }, external: { note: '新备注' }, evidence: { note: '新记录' },
      noteEmbed: { sourceNoteId: 'fixture-summary', blockIds: ['fixture-summary:text'] },
    } satisfies Record<ResearchNotebookBlock['type'], Record<string, unknown>>;
    const blocks: ResearchNotebookBlock[] = [
      { id: 'paragraph', type: 'paragraph', text: '段落' }, { id: 'heading', type: 'heading', text: '标题', level: 2 },
      { id: 'markdown', type: 'markdown', kind: 'quote', text: '> 引用' }, { id: 'list', type: 'list', items: ['原文'] },
      parent([]), { id: 'formula', type: 'formula', tex: 'a=b', caption: '' },
      { id: 'gap', type: 'decoration', kind: 'spacer', height: 24 },
      ...(['examples', 'bookmark', 'citation', 'dataset', 'diagram', 'flow', 'image'] as const).map(type => createResearchContentBlock(type)!),
      plugin, { id: 'run', type: 'evidence', runId: 'run', runTitle: '记录', time: 2, note: '观察' },
      { id: 'ref', type: 'noteEmbed', sourceNoteId: 'fixture-conditions', blockIds: ['fixture-conditions:text'] },
    ];
    const { call, approve } = fixture(blocks);
    await call('read_note', { noteId: 'fixture-summary' });
    await call('read_block', { noteId: 'fixture-summary', blockId: 'fixture-summary:text' });
    for (const block of blocks) {
      const location = { noteId, blockId: block.id };
      expect(await call('read_block', location)).toMatchObject({ operations: expect.arrayContaining(['block-update', 'block-move', 'block-delete']) });
      await call('propose_edit', { ...location, action: 'block-update', fields: edits[block.type] });
    }
    const after = await approve();
    expect(after.blocks).toMatchObject(blocks.map(({ id, type }) => ({ id, type, ...edits[type] })));
    expect(after.blocks.find(block => block.type === 'external')).toMatchObject({ data: { secret: 'DO_NOT_SEND' } });
  });
});
