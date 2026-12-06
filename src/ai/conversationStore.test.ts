import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { openAiConversationStore } from './conversationStore.ts';
import { createAiSession, legacyAiSessionKey } from './session.ts';
import { legacyAiConversationsKey } from './conversations.ts';

function legacy() {
  const rows = new Map<string, string>();
  return { getItem: (key: string) => rows.get(key) ?? null, removeItem: (key: string) => { rows.delete(key); }, setItem: (key: string, value: string) => { rows.set(key, value); } };
}

describe('durable chat storage', () => {
  it('migrates the latest active snapshot and keeps each library independent', async () => {
    const storage = legacy(), libraryId = 'migration';
    const activeKey = legacyAiSessionKey(libraryId), archiveKey = legacyAiConversationsKey(libraryId);
    const saved = { ...createAiSession(libraryId), conversationId: 'one', draft: '旧归档草稿' };
    storage.setItem(activeKey, JSON.stringify({ ...saved, draft: '最新草稿' }));
    storage.setItem(archiveKey, JSON.stringify({ version: 1, libraryId, sessions: [saved, { ...saved, conversationId: 'two' }] }));
    const [first, concurrent] = await Promise.all([openAiConversationStore(libraryId, storage), openAiConversationStore(libraryId, storage)]);
    expect(first.session.draft).toBe('最新草稿');
    expect(concurrent.session).toEqual(first.session);
    expect((await first.list()).map(item => item.conversationId).sort()).toEqual(['one', 'two']);
    expect(storage.getItem(activeKey)).toBeNull();
    expect(storage.getItem(archiveKey)).toBeNull();
    expect(await (await openAiConversationStore('separate', storage)).list()).toEqual([]);
  });

  it('saves and switches a conversation larger than the legacy storage ceiling', async () => {
    const libraryId = 'large', storage = legacy(), store = await openAiConversationStore(libraryId, storage);
    const chapter = '正文'.repeat(44000);
    const long = { ...store.session, history: Array.from({ length: 50 }, () => ({ role: 'assistant' as const, content: chapter })), draft: '下一问' };
    await store.save(long);
    const next = { ...createAiSession(libraryId), conversationId: 'fresh' };
    await store.activate(long, next);
    const resumed = await openAiConversationStore(libraryId, storage);
    expect(resumed.session.conversationId).toBe('fresh');
    expect((await resumed.activate(resumed.session, long.conversationId!)).history).toEqual(long.history);
  });

  it('rolls back a failed switch and permits retry without overwriting the saved draft', async () => {
    const libraryId = 'rollback', storage = legacy(), store = await openAiConversationStore(libraryId, storage);
    const current = { ...store.session, draft: '已保存' }, next = { ...createAiSession(libraryId), conversationId: 'next' };
    await store.save(current);
    const put = IDBObjectStore.prototype.put;
    const fault = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
      if (this.name === 'libraries') throw new DOMException('full', 'QuotaExceededError');
      return put.apply(this, args);
    });
    try {
      await expect(store.activate({ ...current, draft: '内存草稿' }, next)).rejects.toThrow(/空间不足/);
    } finally { fault.mockRestore(); }
    expect((await openAiConversationStore(libraryId, storage)).session.draft).toBe('已保存');
    expect(await store.activate({ ...current, draft: '内存草稿' }, next)).toEqual(next);
    expect((await store.activate(next, current.conversationId!)).draft).toBe('内存草稿');
  });

  it('imports readable history and retains damaged legacy bytes for recovery', async () => {
    const libraryId = 'damaged', storage = legacy(), archiveKey = legacyAiConversationsKey(libraryId);
    const raw = JSON.stringify({ version: 1, libraryId, sessions: [false, { ...createAiSession(libraryId), conversationId: 'valid', draft: '保留我' }] });
    storage.setItem(archiveKey, raw);
    const store = await openAiConversationStore(libraryId, storage);
    expect(store.legacyWarning).toBe(true);
    expect(storage.getItem(archiveKey)).toBe(raw);
    expect((await store.activate(store.session, 'valid')).draft).toBe('保留我');
  });

  it('retains legacy snapshots until migration commits', async () => {
    const libraryId = 'migration-retry', storage = legacy(), key = legacyAiSessionKey(libraryId);
    const raw = JSON.stringify({ ...createAiSession(libraryId), draft: '迁移失败也保留' });
    storage.setItem(key, raw);
    const fault = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    try { await expect(openAiConversationStore(libraryId, storage)).rejects.toThrow(/空间不足/); }
    finally { fault.mockRestore(); }
    expect(storage.getItem(key)).toBe(raw);
    expect((await openAiConversationStore(libraryId, storage)).session.draft).toBe('迁移失败也保留');
    expect(storage.getItem(key)).toBeNull();
  });

  it('orders queued writes and protects data saved by another window', async () => {
    const libraryId = 'concurrent', storage = legacy();
    const first = await openAiConversationStore(libraryId, storage);
    const other = await openAiConversationStore(libraryId, storage);
    const one = { ...first.session, draft: '较早' }, two = { ...first.session, draft: '最新' };
    await Promise.all([first.save(one), first.save(two)]);
    await expect(other.save({ ...other.session, draft: '其他窗口旧版本' })).rejects.toThrow(/另一个窗口/);
    expect((await openAiConversationStore(libraryId, storage)).session.draft).toBe('最新');
  });

  it('recovers a draft on reload while a prior write is pending, and skips a draft if another window updated it', async () => {
    const libraryId = 'reload', storage = legacy(), tab = legacy();
    const first = await openAiConversationStore(libraryId, storage, tab);
    const initial = { ...first.session, draft: '正在写' }, next = { ...first.session, draft: '继续写' };
    first.stage(initial);
    const saving = first.save(initial);
    first.stage(next);
    await saving;
    const restored = await openAiConversationStore(libraryId, storage, tab);
    expect(restored.session.draft).toBe('继续写');
    expect(restored.recovered).toBe(true);
    const peer = await openAiConversationStore(libraryId, storage);
    await peer.save({ ...peer.session, draft: '另一窗口的新版本' });
    expect((await openAiConversationStore(libraryId, storage, tab)).session.draft).toBe('另一窗口的新版本');
  });
});
