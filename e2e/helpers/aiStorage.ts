import type { Page } from '@playwright/test';
import type { AiSession } from '../../src/ai/session.ts';

async function accessSession({ libraryId, replacement }: { libraryId: string; replacement?: AiSession }): Promise<AiSession | null> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('mewiki:ai-conversations');
    request.onupgradeneeded = () => request.transaction!.abort();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch(() => null);
  if (!db) return null;
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(['libraries', 'sessions'], replacement ? 'readwrite' : 'readonly');
      let value: AiSession | null = null;
      const library = tx.objectStore('libraries').get(libraryId);
      library.onsuccess = () => {
        if (!library.result) return;
        const sessions = tx.objectStore('sessions');
        const session = sessions.get([libraryId, library.result.activeId]);
        session.onsuccess = () => {
          if (!session.result) return;
          value = session.result.value;
          if (replacement) sessions.put({ ...session.result, revision: crypto.randomUUID(), value: replacement });
        };
      };
      tx.oncomplete = () => resolve(value);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

export function readSavedAiSession(page: Page, libraryId = 'default') {
  return page.evaluate(accessSession, { libraryId });
}

export function replaceSavedAiSession(page: Page, replacement: AiSession) {
  return page.evaluate(accessSession, { libraryId: replacement.libraryId, replacement });
}

export async function failAiStorageWrites(page: Page, scope: 'session' | 'switch' | 'materials' = 'session', quota = false) {
  await page.evaluate(({ scope, quota }) => {
    const original = IDBObjectStore.prototype.put;
    const win = window as typeof window & { restoreAiStorage?: () => void };
    win.restoreAiStorage = () => { IDBObjectStore.prototype.put = original; delete win.restoreAiStorage; };
    IDBObjectStore.prototype.put = function(value, key) {
      if (this.transaction.db.name === 'mewiki:ai-conversations' && (scope === 'switch' ? this.name === 'libraries' : this.name === 'sessions' && (scope !== 'materials' || !!value.value.materials?.length))) {
        if (quota) throw new DOMException('测试空间已满', 'QuotaExceededError');
        throw new DOMException('测试写入失败', 'UnknownError');
      }
      return original.call(this, value, key);
    };
  }, { scope, quota });
}

export function restoreAiStorageWrites(page: Page) {
  return page.evaluate(() => (window as typeof window & { restoreAiStorage?: () => void }).restoreAiStorage?.());
}
