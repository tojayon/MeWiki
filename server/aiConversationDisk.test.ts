import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { createNotebookFixture } from '../src/domain/testUtils/notebook.ts';
import { createAiSession, externalReviewProblem, type AiSession } from '../src/ai/session.ts';
import { identifyAiConversation, type AiConversationSummary } from '../src/ai/conversations.ts';
import { createNativeProposal } from '../src/ai/nativeProposals.ts';
import { reviewChanged, type ReviewSnapshot } from '../src/ai/externalReviewBatch.ts';
import { diskAiConversations } from './aiConversationDisk.ts';

it('distinguishes invalid incoming proposal fields from a broken stored file and keeps the batch atomic', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'mewiki-review-'));
  const library = 'review', state = createNotebookFixture(), noteId = 'fixture-definition';
  const execute = (op: string, input: Record<string, unknown> = {}) =>
    diskAiConversations(directory, library, op, input, (file, content) => writeFile(file, content));
  try {
    state.notes.find(note => note.id === noteId)!.blocks.push({ id: 'empty', type: 'paragraph', text: '' });
    const proposals = ['一', '二'].map(text => createNativeProposal(state, library,
      { action: 'block-insert', noteId, blockType: 'paragraph', fields: { text } }));
    const session = identifyAiConversation({ ...createAiSession(library), proposals });
    expect(externalReviewProblem(library, session)).toBeUndefined();
    const invalid = structuredClone({ ...session, proposals });
    invalid.proposals[1].edit.fields.text = { text: '不要返回正文' };
    const problem = externalReviewProblem(library, invalid)!;
    expect(problem).toContain(proposals[1].id);
    expect(problem).toContain('edit/fields/text');
    expect(problem).not.toContain('不要返回正文');
    await expect(execute('archive', { session: invalid })).rejects.toThrow(problem);
    const baseline = structuredClone(session);
    (baseline.proposals[0].before as { blocks: unknown[] }).blocks.push({
      id: 'group', type: 'examples', tabs: [{ id: 'tab', title: '标签', blocks: [{ id: 'bad', type: 'heading', level: 8, text: '' }] }],
    });
    await expect(execute('archive', { session: baseline })).rejects.toThrow('before/blocks/2/tabs/0/blocks/0/level');
    expect(await execute('list')).toEqual([]);
    const archived = await execute('archive', { session }) as ReviewSnapshot;
    expect(await execute('open')).toEqual(archived);
    await writeFile(path.join(directory, archived.revision + '.json'), JSON.stringify(invalid));
    await expect(execute('open')).rejects.toThrow('磁盘中的 AI 对话无法读取。');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

it('indexes legacy reviews once, rejects stale or unrelated writes and publishes a whole batch without switching chats', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'mewiki-review-'));
  const library = 'review', state = createNotebookFixture();
  const index = path.join(directory, 'index.json');
  const execute = (op: string, input: Record<string, unknown> = {}, write = async (name: string, text: string) => writeFile(name, text)) =>
    diskAiConversations(directory, library, op, input, write);
  try {
    const active = await execute('open') as ReviewSnapshot;
    const guard = { activeId: active.session.conversationId, revision: active.revision };
    for (const text of ['甲', '乙']) {
      const proposal = createNativeProposal(state, library, { action: 'block-insert', noteId: 'fixture-definition', blockType: 'paragraph', fields: { text } });
      const session: AiSession = identifyAiConversation({ ...createAiSession(library),
        conversationTitle: '外部智能体修改建议 · ' + new Date().toISOString(), proposals: [proposal] });
      await execute('archive', { session });
    }
    const old = JSON.parse(await readFile(index, 'utf8'));
    for (const item of old.entries) delete item.review;
    old.entries[1].review = { submittedAt: 'invalid', targets: 'corrupt' };
    await writeFile(index, JSON.stringify(old));
    const list = await execute('list') as AiConversationSummary[];
    expect(list).toHaveLength(2);
    expect(list.every(item => item.review?.targets[0].noteId === 'fixture-definition')).toBe(true);
    await execute('list', {}, async () => { throw new Error('unnecessary write'); });
    const items = list.map(item => ({ conversationId: item.conversationId, revision: item.reviewRevision }));
    const snapshots = await execute('read-reviews', { ...guard, items }) as ReviewSnapshot[];
    await expect(execute('read-reviews', { ...guard, items: [...items, items[0]] })).rejects.toThrow(reviewChanged);
    await expect(execute('read-reviews', { ...guard, items: [{ conversationId: guard.activeId, revision: guard.revision }] })).rejects.toThrow(reviewChanged);
    const update = snapshots.map(({ session, revision }) => ({ revision, conversationId: session.conversationId,
      session: { ...session, rejectedIds: [session.proposals[0].id] } }));
    const previous = await readFile(index, 'utf8');
    await expect(execute('save-reviews', { ...guard, items: update }, async (file, value) => {
      if (file === index) throw new Error('storage full');
      await writeFile(file, value);
    })).rejects.toThrow('storage full');
    expect(await readFile(index, 'utf8')).toEqual(previous);
    expect(await execute('read-reviews', { ...guard, items })).toEqual(snapshots);
    await expect(execute('save-reviews', { ...guard, items: [{ ...update[0], revision: 'other' }, update[1]] })).rejects.toThrow(reviewChanged);
    await expect(execute('save-reviews', { ...guard, items: [update[0], { ...update[1], session: update[0].session }] })).rejects.toThrow(reviewChanged);
    expect(await execute('save-reviews', { ...guard, items: update })).toHaveLength(2);
    expect(await execute('open')).toEqual(active);
    expect((await execute('list') as AiConversationSummary[]).every(item => !item.review?.targets.length)).toBe(true);
    await expect(execute('save-reviews', { ...guard, items: update })).rejects.toThrow(reviewChanged);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

it.each([true, false])('recovers the correct side of an interrupted review after restart, committed=%s', async committed => {
  const directory = await mkdtemp(path.join(tmpdir(), 'mewiki-review-'));
  const library = 'review', state = createNotebookFixture(), transaction = crypto.randomUUID();
  const write = (name: string, content: string) => writeFile(name, content);
  const proposal = createNativeProposal(state, library, { action: 'block-insert', noteId: 'fixture-definition', blockType: 'paragraph', fields: { text: '审阅' } });
  const session: AiSession = identifyAiConversation({ ...createAiSession(library),
    conversationTitle: '外部智能体修改建议 · ' + new Date().toISOString(), proposals: [proposal] });
  const commit = {
    contains: async () => committed, save: async () => { if (!committed) throw new Error('pre-commit failure'); },
    receipt: async () => undefined,
  };
  try {
    const active = await diskAiConversations(directory, library, 'archive', { session }, write) as ReviewSnapshot;
    const input = { transaction, write: {}, activeId: session.conversationId, revision: active.revision,
      items: [{ ...active, conversationId: session.conversationId, session: { ...session, rejectedIds: [proposal.id] } }] };
    let attempts = 0;
    await expect(diskAiConversations(directory, library, 'save-reviews', input, async (name, text) => {
      if (path.basename(name) === 'index.json' && ++attempts === 2) throw new Error('power loss');
      await write(name, text);
    }, commit)).rejects.toThrow('power loss');
    const restored = await diskAiConversations(directory, library, 'open', {}, write, commit) as ReviewSnapshot;
    if (committed) expect(restored.session.rejectedIds).toEqual([proposal.id]);
    else expect(restored).toEqual(active);
    expect(await diskAiConversations(directory, library, 'open', {}, write, commit)).toEqual(restored);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
