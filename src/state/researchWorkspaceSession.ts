import { workspacePageKey, workspacePageTitle, type ResearchWorkspacePage } from './researchWorkspacePages.ts';
import type { ResearchNotebookState } from '../domain/researchNotebook.ts';
import { readingTabs, type ResearchReadingPane } from './researchReadingPanes.ts';
import { t } from '../i18n/locale.ts';

export interface WorkspaceSession {
  pages: ResearchWorkspacePage[];
  order: string[];
  pinned: string[];
  active?: string;
}

export type StoredWorkspaceSession = WorkspaceSession;

export function readWorkspaceSession(scope: string): StoredWorkspaceSession {
  const key = 'mewiki:workspace-tabs:v1:' + scope;
  const read = (storage: () => Storage) => {
    try {
      const value = JSON.parse(storage().getItem(key) ?? 'null');
      if (!Array.isArray(value?.pages) || !Array.isArray(value.order) || !Array.isArray(value.pinned)) return;
      const pages: ResearchWorkspacePage[] = [];
      for (const page of value.pages) {
        if (!page || typeof page.id !== 'string' || !page.id) continue;
        if (page.kind === 'formula' && typeof page.blockId === 'string' && page.blockId)
          pages.push({ kind: 'formula', id: page.id, blockId: page.blockId });
        else if (['note', 'note-map', 'symbol', 'term', 'map', 'image'].includes(page.kind))
          pages.push({ kind: page.kind, id: page.id });
      }
      const knownIds = new Set(pages.map(workspacePageKey));
      const order = [...new Set(value.order.filter((id: unknown) => typeof id === 'string' && id))] as string[];
      const pinned = [...new Set(value.pinned.filter((id: unknown) => typeof id === 'string' && id))] as string[];
      const active: string | undefined = typeof value.active === 'string' ? value.active : undefined;
      return { pages, order, pinned, active: active && (knownIds.has(active) || order.includes(active)) ? active : undefined };
    } catch { /* Invalid or unavailable storage. */ }
  };
  return read(() => sessionStorage) ?? read(() => localStorage) ?? { pages: [], order: [], pinned: [], active: undefined };
}

export function saveWorkspaceSession(scope: string, session: WorkspaceSession, active?: string) {
  const key = 'mewiki:workspace-tabs:v1:' + scope;
  const raw = JSON.stringify({ pages: session.pages, order: session.order, pinned: session.pinned, active });
  try { sessionStorage.setItem(key, raw); } catch { /* Browser storage is optional. */ }
  try { localStorage.setItem(key, raw); } catch { /* Keep this window's session. */ }
}

function same<T>(left: T[], right: T[]) {
  return left.length === right.length && left.every((item, i) => item === right[i]);
}

// Pane identities stay separate from page keys, including repeated citations of the same note.
export function workspaceTabList(session: WorkspaceSession, state: ResearchNotebookState, panes: ResearchReadingPane[], opened?: ResearchWorkspacePage) {
  const entries = new Map<string, { title: string; kind: ResearchWorkspacePage['kind'] }>();
  const pages: ResearchWorkspacePage[] = [];
  for (const page of opened ? [...session.pages, opened] : session.pages) {
    const id = workspacePageKey(page);
    if (entries.has(id)) continue;
    const title = workspacePageTitle(state, page);
    if (title === undefined) continue;
    entries.set(id, { title, kind: page.kind });
    pages.push(page);
  }
  for (const pane of panes) {
    if (pane.id === 'primary') continue;
    for (const tab of readingTabs(pane)) {
      const note = state.notes.find(item => item.id === tab.noteId);
      if (!note) continue;
      const formula = tab.blockId && workspacePageTitle(state, { kind: 'formula', id: tab.noteId, blockId: tab.blockId });
      entries.set(tab.id, { title: formula || note.title.trim() || t('未命名笔记'), kind: formula ? 'formula' : 'note' });
    }
  }
  const pinned = new Set(session.pinned.filter(id => entries.has(id)));
  const ids = [...new Set([...session.order.filter(id => entries.has(id)), ...entries.keys()])];
  const order = [...ids.filter(id => pinned.has(id)), ...ids.filter(id => !pinned.has(id))];
  const tabs = order.map(id => ({ id, ...entries.get(id)!, pinned: pinned.has(id) }));
  const next = same(session.pages, pages) && same(session.order, order) && same(session.pinned, [...pinned])
    ? session : { ...session, pages, order, pinned: [...pinned] };
  return { tabs, next };
}

export function toggleWorkspacePin(session: WorkspaceSession, id: string): WorkspaceSession {
  const pin = !session.pinned.includes(id);
  const pinned = pin ? [...session.pinned, id] : session.pinned.filter(item => item !== id);
  const order = session.order.filter(item => item !== id);
  order.splice(pinned.length - Number(pin), 0, id);
  return { ...session, order, pinned };
}

export function moveWorkspaceTab(session: WorkspaceSession, id: string, target: string, after: boolean): WorkspaceSession {
  if (id === target || session.pinned.includes(id) !== session.pinned.includes(target) || !session.order.includes(id)) return session;
  const order = session.order.filter(item => item !== id);
  const index = order.indexOf(target);
  if (index < 0) return session;
  order.splice(index + Number(after), 0, id);
  return { ...session, order };
}

export function replaceWorkspaceTab(session: WorkspaceSession, id: string, replacement: string): WorkspaceSession {
  const replace = (value: string) => value === id ? replacement : value;
  return {
    ...session,
    pages: session.pages.filter(page => workspacePageKey(page) !== id),
    order: session.order.map(replace), pinned: session.pinned.map(replace),
  };
}

export function closeWorkspaceSessionTab(session: WorkspaceSession, id: string): WorkspaceSession {
  return {
    ...session,
    pages: session.pages.filter(page => workspacePageKey(page) !== id),
    order: session.order.filter(item => item !== id),
    pinned: session.pinned.filter(item => item !== id),
  };
}
