import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNotebookFixture } from '../domain/testUtils/notebook.ts';
import { workspacePageKey, workspacePageTitle } from './researchWorkspacePages.ts';
import { closeWorkspaceSessionTab, moveWorkspaceTab, readWorkspaceSession, replaceWorkspaceTab, saveWorkspaceSession, toggleWorkspacePin, workspaceTabList } from './researchWorkspaceSession.ts';

function memory() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  };
}

describe('workspace session', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('restores ordered pages, active state and pins from this window or the last window', () => {
    const sessionStorage = memory(), localStorage = memory();
    vi.stubGlobal('sessionStorage', sessionStorage);
    vi.stubGlobal('localStorage', localStorage);
    const scope = 'library:test';
    const pages = [{ kind: 'note', id: 'a' }, { kind: 'map', id: 'map' }] as const;
    saveWorkspaceSession(scope, { pages: [...pages], order: ['map', '["note","a"]'], pinned: ['map'] }, 'map');
    expect(readWorkspaceSession(scope).active).toBe('map');
    vi.stubGlobal('sessionStorage', memory());
    expect(readWorkspaceSession(scope)).toEqual({ pages: [...pages], order: ['map', '["note","a"]'], pinned: ['map'], active: 'map' });
  });
  it('filters removed pages, keeps unique panes distinct and gathers current note', () => {
    const state = { ...createNotebookFixture(), notes: [{ ...createNotebookFixture().notes[0], id: 'a', title: '第一篇' }] };
    const pane = { id: 'split', noteId: 'a', parentId: null };
    const result = workspaceTabList({ pages: [{ kind: 'note', id: 'missing' }, { kind: 'note', id: 'a' }], order: ['split', workspacePageKey({ kind: 'note', id: 'a' })], pinned: [] }, state, [pane]);
    expect(result.tabs.map(tab => [tab.id, tab.title])).toEqual([['split', '第一篇'], [workspacePageKey({ kind: 'note', id: 'a' }), '第一篇']]);
    expect(workspacePageTitle(state, { kind: 'note', id: 'missing' })).toBeUndefined();
  });
  it('adds the active page and excludes the primary pane from the tab strip', () => {
    const state = { ...createNotebookFixture(), notes: [{ ...createNotebookFixture().notes[0], id: 'a', title: '第一篇' }] };
    const result = workspaceTabList({ pages: [], order: [], pinned: [] }, state, [{ id: 'primary', noteId: 'a', parentId: null }], { kind: 'note', id: 'a' });
    expect(result.tabs).toEqual([{ id: workspacePageKey({ kind: 'note', id: 'a' }), title: '第一篇', kind: 'note', pinned: false }]);
  });
  it('keeps fixed tabs at the front and bounds reorder within each group', () => {
    const session = { pages: [], order: ['pinned', 'a', 'b'], pinned: ['pinned'] };
    expect(toggleWorkspacePin(session, 'b')).toEqual({ ...session, order: ['pinned', 'b', 'a'], pinned: ['pinned', 'b'] });
    const pinned = toggleWorkspacePin(session, 'a');
    expect(pinned.order).toEqual(['pinned', 'a', 'b']);
    expect(moveWorkspaceTab(pinned, 'b', 'a', false)).toBe(pinned);
    const group = { ...pinned, order: ['pinned', 'a', 'b', 'c'], pinned: ['pinned', 'a', 'b'] };
    expect(moveWorkspaceTab(group, 'a', 'b', true).order).toEqual(['pinned', 'b', 'a', 'c']);
    expect(moveWorkspaceTab(group, 'c', 'b', false)).toBe(group);
  });
  it('replaces old pane IDs and drops removed metadata', () => {
    expect(replaceWorkspaceTab({ pages: [{ kind: 'note', id: 'a' }], order: ['old', 'b'], pinned: ['old'] }, 'old', 'new')).toEqual({ pages: [{ kind: 'note', id: 'a' }], order: ['new', 'b'], pinned: ['new'] });
    expect(closeWorkspaceSessionTab({ pages: [{ kind: 'note', id: 'a' }], order: [workspacePageKey({ kind: 'note', id: 'a' }), 'pane'], pinned: ['pane'] }, workspacePageKey({ kind: 'note', id: 'a' }))).toEqual({ pages: [], order: ['pane'], pinned: ['pane'] });
  });
});
