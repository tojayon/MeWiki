import { aiConversationHasContent, aiConversationTitle, identifyAiConversation, legacyAiConversationsKey, touchAiConversation, type AiConversationSummary } from './conversations.ts';
import { aiImageSize } from './images.ts';
import type { ReviewStorage } from './externalReviewBatch.ts';
import { createAiSession, legacyAiSessionKey, restoreAiSessionSnapshot, type AiSession } from './session.ts';

const databaseName = 'mewiki:ai-conversations';
const tables = ['libraries', 'sessions', 'summaries'];
const unavailable = 'AI 对话存储不可用。请检查浏览器存储权限后重试。';
const full = '浏览器存储空间不足，无法保存 AI 对话。请先复制当前对话和草稿。';
const unreadable = 'AI 对话无法读取，已保存的记录仍在原处。';
const conflict = '这段 AI 对话已在另一个窗口更新。请先复制当前内容，再重新打开对话。';

interface LibraryRow { id: string; activeId: string; legacyWarning?: boolean }
interface SessionRow { libraryId: string; id: string; revision: string; value: AiSession; writer?: string; sequence?: number }
interface SummaryRow extends AiConversationSummary { id: string }
type RecoveryStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const recoveryKey = (libraryId: string) => `mewiki:library:${encodeURIComponent(libraryId)}:ai-reload:v1`;
const recoveryLimit = 512 * 1024;

let connection: Promise<IDBDatabase> | undefined;
function database(): Promise<IDBDatabase> {
  connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('libraries', { keyPath: 'id' });
      request.result.createObjectStore('sessions', { keyPath: ['libraryId', 'id'] });
      request.result.createObjectStore('summaries', { keyPath: ['libraryId', 'id'] }).createIndex('libraryId', 'libraryId');
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); connection = undefined; };
      db.onclose = () => { connection = undefined; };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      request.onsuccess = () => request.result.close();
      reject(new Error(unavailable));
    };
  }).catch(cause => { connection = undefined; throw cause; });
  return connection;
}
function read<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function storageFailure(cause: unknown): Error {
  if (cause instanceof DOMException && cause.name === 'QuotaExceededError') return new Error(full);
  if (cause instanceof DOMException && ['SecurityError', 'NotAllowedError', 'InvalidStateError'].includes(cause.name)) return new Error(unavailable);
  if (cause instanceof Error && [unreadable, conflict, unavailable, full].includes(cause.message)) return cause;
  return new Error('AI 会话未能保存，请保持窗口打开。');
}
async function transact<T>(mode: IDBTransactionMode, operate: (tx: IDBTransaction) => Promise<T>): Promise<T> {
  try {
    const db = await database();
    const tx = db.transaction(tables, mode, mode === 'readwrite' ? { durability: 'strict' } : undefined);
    const finished = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    void finished.catch(() => {});
    try {
      const result = await operate(tx);
      await finished;
      return result;
    } catch (cause) {
      try { tx.abort(); } catch { /* Transaction already ended. */ }
      await finished.catch(() => {});
      throw cause;
    }
  } catch (cause) { throw storageFailure(cause); }
}
function putSession(tx: IDBTransaction, value: AiSession, writer?: string, sequence?: number): SessionRow {
  const { libraryId, conversationId: id } = value;
  if (!id || !restoreAiSessionSnapshot(libraryId, value)) throw new Error(unreadable);
  const row = { libraryId, id, revision: crypto.randomUUID(), value, writer, sequence };
  tx.objectStore('sessions').put(row);
  const summaries = tx.objectStore('summaries');
  if (aiConversationHasContent(value)) {
    summaries.put({ libraryId, id, conversationId: id, conversationTitle: aiConversationTitle(value), updatedAt: value.updatedAt });
  } else {
    summaries.delete([libraryId, id]);
  }
  return row;
}
function restore(libraryId: string, row: SessionRow | undefined): AiSession {
  const session = row && restoreAiSessionSnapshot(libraryId, row.value);
  if (!session || session.conversationId !== row?.id) throw new Error(unreadable);
  return session;
}
function parseLegacy(value: string | null): unknown {
  if (value === null) return undefined;
  try { return JSON.parse(value); } catch { return null; }
}

function migrate(tx: IDBTransaction, libraryId: string, storage: Pick<Storage, 'getItem' | 'removeItem'>) {
  const activeKey = legacyAiSessionKey(libraryId), historyKey = legacyAiConversationsKey(libraryId);
  const rawActive = storage.getItem(activeKey), rawHistory = storage.getItem(historyKey);
  const active = restoreAiSessionSnapshot(libraryId, parseLegacy(rawActive));
  const archive = parseLegacy(rawHistory) as { version?: number; libraryId?: string; sessions?: unknown[] } | undefined;
  const legacyRows = archive?.version === 1 && archive.libraryId === libraryId && Array.isArray(archive.sessions) ? archive.sessions : [];
  let legacyWarning = rawActive !== null && !active || rawHistory !== null && legacyRows !== archive?.sessions;
  const recovered = new Map<string, AiSession>();
  for (const value of legacyRows) {
    const restored = restoreAiSessionSnapshot(libraryId, value);
    if (!restored?.conversationId || recovered.has(restored.conversationId)) { legacyWarning = true; continue; }
    recovered.set(restored.conversationId, restored);
  }
  const session = identifyAiConversation(active ?? createAiSession(libraryId));
  recovered.delete(session.conversationId!);
  for (const archived of recovered.values()) putSession(tx, archived);
  const row = putSession(tx, session);
  tx.objectStore('libraries').put({ id: libraryId, activeId: row.id, legacyWarning });
  return { row, legacyWarning, removeLegacy: () => {
    if (legacyWarning) return;
    // Clean up only after the transaction commits, and only if an old tab has not changed the source.
    for (const [key, value] of [[activeKey, rawActive], [historyKey, rawHistory]] as const) {
      try { if (value !== null && storage.getItem(key) === value) storage.removeItem(key); } catch { /* The committed copy is authoritative. */ }
    }
  } };
}

function readRecovery(libraryId: string, row: SessionRow, raw: string | null | undefined): AiSession | undefined {
  if (!raw || raw.length > recoveryLimit) return;
  const copy = parseLegacy(raw) as { id?: string; base?: string; writer?: string; sequence?: number; draft?: AiSession; snapshot?: AiSession } | null;
  if (!copy || copy.id !== row.id || !Number.isSafeInteger(copy.sequence)) return;
  if (copy.base !== row.revision && (!row.writer || copy.writer !== row.writer || copy.sequence! <= (row.sequence ?? 0))) return;
  const draft = copy.draft;
  const session = restoreAiSessionSnapshot(libraryId, copy.snapshot ?? (draft && {
    ...row.value, draft: draft.draft, draftImages: draft.draftImages, messageEdit: draft.messageEdit, inlineReferences: draft.inlineReferences,
    inlineReferencesInvalid: draft.inlineReferencesInvalid, selection: draft.selection, references: draft.references,
    referenceMode: draft.referenceMode, libraryScope: draft.libraryScope, skillIds: draft.skillIds,
    memoryInstructions: draft.memoryInstructions, activeMaterialIds: draft.activeMaterialIds,
  }));
  if (session?.conversationId === row.id) return session;
}

export interface AiConversationStore {
  session: AiSession;
  legacyWarning?: boolean;
  recovered: boolean;
  list(): Promise<AiConversationSummary[]>;
  reviews?: ReviewStorage;
  stage(value: AiSession, includeTask?: boolean): void;
  save(value: AiSession): Promise<void>;
  activate(current: AiSession, target: AiSession | string): Promise<AiSession>;
}

export async function openAiConversationStore(libraryId: string, storage: Pick<Storage, 'getItem' | 'removeItem'>, recovery?: RecoveryStorage): Promise<AiConversationStore> {
  const key = recoveryKey(libraryId);
  let rawRecovery: string | null | undefined;
  try { rawRecovery = recovery?.getItem(key); } catch { /* Database storage works independently. */ }
  const initial = await transact('readwrite', async tx => {
    const library = await read<LibraryRow | undefined>(tx.objectStore('libraries').get(libraryId));
    if (!library) return migrate(tx, libraryId, storage);
    const row = await read<SessionRow | undefined>(tx.objectStore('sessions').get([libraryId, library.activeId]));
    if (!row) throw new Error(unreadable);
    return { row, legacyWarning: library.legacyWarning, removeLegacy: undefined };
  });
  initial.removeLegacy?.();
  let active = initial.row;
  const recovered = readRecovery(libraryId, active, rawRecovery);
  try { if (!recovered && rawRecovery && recovery?.getItem(key) === rawRecovery) recovery.removeItem(key); } catch { /* Keep the committed record. */ }
  const writer = crypto.randomUUID();
  let sequence = 0;
  let staged = recovered && rawRecovery ? { value: recovered, raw: rawRecovery } : undefined;
  const sequences = new WeakMap<AiSession, number>();
  const nextSequence = (value: AiSession) => {
    const index = sequences.get(value) ?? ++sequence;
    sequences.set(value, index);
    return index;
  };
  function clearStage(value?: AiSession) {
    if (!staged || value && staged.value !== value) return;
    try { if (recovery?.getItem(key) === staged.raw) recovery.removeItem(key); } catch { /* Browser may deny tab storage. */ }
    staged = undefined;
  }
  let pending: Promise<unknown> | undefined;
  function ordered<T>(write: () => Promise<T>): Promise<T> {
    const task = pending ? pending.then(write, write) : write();
    pending = task;
    const settled = () => { if (pending === task) pending = undefined; };
    void task.then(settled, settled);
    return task;
  }
  async function verify(tx: IDBTransaction, current: AiSession) {
    if (current.libraryId !== libraryId || current.conversationId !== active.id) throw new Error(conflict);
    const row = await read<SessionRow | undefined>(tx.objectStore('sessions').get([libraryId, active.id]));
    if (row?.revision !== active.revision) throw new Error(conflict);
  }
  return {
    session: recovered ?? restore(libraryId, active),
    recovered: !!recovered,
    legacyWarning: initial.legacyWarning,
    stage: (value, includeTask = false) => {
      if (!recovery || value.conversationId !== active.id) return;
      // This recovery copy only bridges a reload in the same tab while IndexedDB is committing.
      const { draft, draftImages, messageEdit, inlineReferences, inlineReferencesInvalid, selection, references, referenceMode, libraryScope, skillIds, memoryInstructions, activeMaterialIds } = value;
      const metadata = { id: active.id, base: active.revision, writer, sequence: nextSequence(value) };
      const editable = { draft: draft ?? '', draftImages, messageEdit: messageEdit ?? null, inlineReferences: inlineReferences ?? [], inlineReferencesInvalid: inlineReferencesInvalid ?? false,
        selection: selection ?? null, references: references ?? [], referenceMode: referenceMode ?? 'auto', libraryScope: libraryScope ?? false,
        skillIds: skillIds ?? [], memoryInstructions: memoryInstructions ?? '', activeMaterialIds: activeMaterialIds ?? [] };
      try {
        const size = value.history.reduce((sum, message) => sum + message.content.length + aiImageSize(message.images), value.output.length + aiImageSize(draftImages));
        const snapshot = includeTask && size < recoveryLimit ? JSON.stringify({ ...metadata, snapshot: value }) : '';
        const raw = snapshot && snapshot.length <= recoveryLimit ? snapshot : JSON.stringify({ ...metadata, draft: editable });
        if (raw.length <= recoveryLimit) { recovery.setItem(key, raw); staged = { value, raw }; }
      } catch { /* Recovery is best effort and never prevents a database write. */ }
    },
    list: () => transact('readonly', async tx => {
      const rows = await read<SummaryRow[]>(tx.objectStore('summaries').index('libraryId').getAll(libraryId));
      return rows.map(({ libraryId, conversationId, conversationTitle, updatedAt }) => ({ libraryId, conversationId, conversationTitle, updatedAt }));
    }),
    save: value => ordered(async () => {
      active = await transact('readwrite', async tx => {
        await verify(tx, value);
        return putSession(tx, value, writer, nextSequence(value));
      });
      clearStage(value);
    }),
    activate: (current, target) => ordered(async () => {
      const row = await transact('readwrite', async tx => {
        await verify(tx, current);
        const sessions = tx.objectStore('sessions');
        const next = typeof target === 'string' ? await read<SessionRow | undefined>(sessions.get([libraryId, target])) : undefined;
        const value = typeof target === 'string' ? touchAiConversation(restore(libraryId, next)) : target;
        if (value.libraryId !== libraryId) throw new Error(unreadable);
        if (value.conversationId !== current.conversationId) {
          if (aiConversationHasContent(current)) putSession(tx, current, writer, nextSequence(current));
          else sessions.delete([libraryId, active.id]);
        }
        const saved = putSession(tx, value, writer, nextSequence(value));
        const libraries = tx.objectStore('libraries');
        const library = await read<LibraryRow>(libraries.get(libraryId));
        libraries.put({ ...library, activeId: saved.id });
        return saved;
      });
      active = row;
      clearStage();
      return row.value;
    }),
  };
}
