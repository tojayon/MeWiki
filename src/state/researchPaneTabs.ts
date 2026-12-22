import type { ResearchNotebookState } from '../domain/researchNotebook.ts';
import {
  readingTabs, setPaneTabs, mergeIntoPrimary, type ReadingTab, type ResearchReadingPanes,
} from './researchReadingPanes.ts';
import {
  moveWorkspaceTab, replaceWorkspaceTab, type WorkspaceSession,
} from './researchWorkspaceSession.ts';
import { workspacePageKey, workspacePageTitle, type ResearchWorkspacePage } from './researchWorkspacePages.ts';

export function adjacentTab(ids: string[], id: string) {
  const index = ids.indexOf(id);
  return ids[index + 1] ?? ids[index - 1];
}

function primaryPage(state: ResearchNotebookState, tab: ReadingTab): ResearchWorkspacePage {
  if (tab.blockId) {
    const formula = { kind: 'formula' as const, id: tab.noteId, blockId: tab.blockId };
    if (workspacePageTitle(state, formula) !== undefined) return formula;
  }
  return { kind: 'note', id: tab.noteId };
}

function primaryReadingTabs(session: WorkspaceSession, reading: ResearchReadingPanes): ReadingTab[] {
  const splitIds = new Set(reading.panes.filter(pane => pane.id !== 'primary').flatMap(pane => readingTabs(pane).map(tab => tab.id)));
  return session.order.flatMap(id => {
    if (splitIds.has(id)) return [];
    const page = session.pages.find(item => workspacePageKey(item) === id);
    if (!page || (page.kind !== 'note' && page.kind !== 'formula')) return [];
    return [{ id, noteId: page.id, ...(page.kind === 'formula' ? { blockId: page.blockId } : {}) }];
  });
}

export function activatePrimaryReadingTab(reading: ResearchReadingPanes, session: WorkspaceSession, id: string) {
  const tabs = primaryReadingTabs(session, reading);
  const tab = tabs.find(item => item.id === id);
  if (!tab) return reading;
  const next = setPaneTabs(reading, 'primary', tabs, id);
  return {
    ...next, primaryNoteId: tab.noteId, activeId: 'primary',
    panes: next.panes.map(pane => pane.id === 'primary' ? pane
      : pane.parentId === 'primary' ? { ...pane, parentId: null, source: undefined } : pane),
  };
}

// Pane identities stay separate from page keys, including repeated citations of the same note.
export function importReadingTabs(session: WorkspaceSession, state: ResearchNotebookState, tabs: ReadingTab[]) {
  for (const tab of tabs) {
    const page = primaryPage(state, tab);
    const key = workspacePageKey(page);
    const replaced = replaceWorkspaceTab(session, tab.id, key);
    session = {
      ...replaced,
      pages: replaced.pages.some(item => workspacePageKey(item) === key) ? replaced.pages : [...replaced.pages, page],
      order: [...new Set(replaced.order)],
      pinned: [...new Set(replaced.pinned)],
    };
  }
  return session;
}

export interface TransferRequest {
  from: string;
  to: string;
  id: string;
  primaryId?: string;
  insert?: { target: string; after: boolean };
}

export function transferReadingTab(
  reading: ResearchReadingPanes, session: WorkspaceSession, state: ResearchNotebookState,
  { from, to, id, primaryId, insert }: TransferRequest,
) {
  const source = reading.panes.find(pane => pane.id === from);
  const target = reading.panes.find(pane => pane.id === to);
  if (!source || !target || source === target) return;
  const primarySource = from === 'primary';
  const page = primarySource ? session.pages.find(item => workspacePageKey(item) === id) : undefined;
  if (primarySource && (!page || (page.kind !== 'note' && page.kind !== 'formula'))) return;
  const originalTab = primarySource
    ? { id, noteId: page!.id, ...(page!.kind === 'formula' ? { blockId: page!.blockId } : {}) }
    : readingTabs(source).find(tab => tab.id === id);
  if (!originalTab) return;
  const moved = primarySource
    ? { ...originalTab, id: crypto.randomUUID(), ...(source.source ? { source: source.source } : {}) }
    : originalTab;
  let nextSession = primarySource ? replaceWorkspaceTab(session, id, moved.id) : session;
  let nextReading = reading;

  if (!primarySource && to === 'primary') {
    const pageKey = workspacePageKey(primaryPage(state, moved));
    const existing = session.pages.find(item => workspacePageKey(item) === pageKey);
    if (existing) {
      const remaining = readingTabs(source).filter(tab => tab.id !== id);
      nextReading = setPaneTabs(reading, from, remaining);
      nextReading = activatePrimaryReadingTab(nextReading, session, pageKey);
      return { reading: nextReading, session, destination: 'primary', open: moved, tabId: pageKey };
    }
  }

  if (primarySource) {
    const isActive = id === primaryId;
    const remaining = primaryReadingTabs(nextSession, nextReading);
    const fallbackId = isActive ? adjacentTab(remaining.map(tab => tab.id), id) : primaryId;
    const fallback = remaining.find(tab => tab.id === fallbackId);
    if (fallback) {
      nextReading = setPaneTabs(nextReading, 'primary', remaining, fallback.id);
      if (isActive) {
        nextReading = {
          ...nextReading, primaryNoteId: fallback.noteId,
          panes: nextReading.panes.map(pane => pane.id === 'primary' ? { ...pane, parentId: null } : pane),
        };
      }
    } else if (isActive) {
      const mergedTabs = [...readingTabs(target), moved];
      nextReading = mergeIntoPrimary(nextReading, to);
      nextSession = importReadingTabs(nextSession, state, mergedTabs);
      const pageKey = workspacePageKey(primaryPage(state, moved));
      nextReading = activatePrimaryReadingTab(nextReading, nextSession, pageKey);
      return { reading: nextReading, session: nextSession, destination: 'primary', open: moved, tabId: pageKey };
    }
  } else {
    const remaining = readingTabs(source).filter(tab => tab.id !== id);
    nextReading = setPaneTabs(nextReading, from, remaining, adjacentTab(
      session.order.filter(key => readingTabs(source).some(tab => tab.id === key)), id,
    ));
  }

  if (to === 'primary') {
    const pageKey = workspacePageKey(primaryPage(state, moved));
    nextSession = importReadingTabs(nextSession, state, [moved]);
    nextReading = activatePrimaryReadingTab(nextReading, nextSession, pageKey);
  } else {
    const targetTabs = readingTabs(target);
    const mergedTabs = targetTabs.some(tab => tab.id === moved.id) ? targetTabs : [...targetTabs, moved];
    nextReading = setPaneTabs(nextReading, to, mergedTabs, moved.id);
  }

  const targetTabs = to === 'primary'
    ? primaryReadingTabs(nextSession, nextReading)
    : readingTabs(nextReading.panes.find(pane => pane.id === to) ?? target);
  const targetIds = new Set(targetTabs.map(tab => to === 'primary' ? workspacePageKey(primaryPage(state, tab)) : tab.id));
  const movedKey = to === 'primary' ? workspacePageKey(primaryPage(state, moved)) : moved.id;
  const compatible = (key: string) => nextSession.pinned.includes(key) === nextSession.pinned.includes(movedKey);
  const requested = insert && targetIds.has(insert.target) && compatible(insert.target) ? insert.target : undefined;
  const anchor = requested ?? [...nextSession.order].reverse().find(key => key !== movedKey && targetIds.has(key) && compatible(key));
  if (anchor) nextSession = moveWorkspaceTab(nextSession, movedKey, anchor, requested ? insert!.after : true);
  nextReading = { ...nextReading, activeId: to };
  return { reading: nextReading, session: nextSession, destination: to, open: to === 'primary' ? moved : undefined, tabId: movedKey };
}
