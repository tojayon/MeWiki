import { describe, expect, it } from 'vitest';
import { createResearchNote, type ResearchNotebookState } from '../domain/researchNotebook.ts';
import { createNotebookFixture } from '../domain/testUtils/notebook.ts';
import { createReadingPanes, readingTabs, setPaneTabs, splitReadingPane } from './researchReadingPanes.ts';
import { workspacePageKey } from './researchWorkspacePages.ts';
import { transferReadingTab } from './researchPaneTabs.ts';
import type { WorkspaceSession } from './researchWorkspaceSession.ts';

function setup() {
  const state = createNotebookFixture();
  state.notes = ['a', 'b', 'c', 'd'].map((id, index) => ({ ...createResearchNote(String.fromCharCode(65 + index)), id }));
  const pages = state.notes.map(note => ({ kind: 'note' as const, id: note.id }));
  const order = pages.map(workspacePageKey);
  const session: WorkspaceSession = { pages, order, pinned: [order[1]], active: order[0] };
  let reading = createReadingPanes('a');
  reading = setPaneTabs(reading, 'primary', pages.slice(0, 2).map(page => ({ id: workspacePageKey(page), noteId: page.id })), order[0]);
  reading = splitReadingPane(reading, { id: 'right', noteId: 'c' }, 'right');
  reading = setPaneTabs(reading, 'right', [
    { id: order[2], noteId: 'c' }, { id: order[3], noteId: 'd' },
  ], order[2]);
  return { state: state as ResearchNotebookState, reading, session, order };
}

describe('跨屏移动单个标签页', () => {
  it('moves one non-active primary tab into a multi-tab pane and preserves other tabs, pins and reading sources', () => {
    const { state, reading, session, order } = setup();
    const result = transferReadingTab(reading, session, state, {
      from: 'primary', to: 'right', id: order[1], primaryId: order[0],
    })!;
    const primary = result.reading.panes.find(pane => pane.id === 'primary')!;
    const right = result.reading.panes.find(pane => pane.id === 'right')!;
    expect(readingTabs(primary).map(tab => tab.noteId)).toEqual(['a']);
    expect(readingTabs(right).map(tab => tab.noteId)).toEqual(['b', 'c', 'd']);
    expect(right.tabId).not.toBe('right');
    expect(result.session.pinned).toContain(right.tabId);
    expect(result.session.pages.map(workspacePageKey)).not.toContain(order[1]);
  });

  it('moves a secondary tab into the primary pane and leaves all other secondary tabs intact', () => {
    const { state, reading, session, order } = setup();
    const outgoing = transferReadingTab(reading, session, state, {
      from: 'primary', to: 'right', id: order[1], primaryId: order[0],
    })!;
    const moved = readingTabs(outgoing.reading.panes.find(pane => pane.id === 'right')!)[0];
    const back = transferReadingTab(outgoing.reading, outgoing.session, state, {
      from: 'right', to: 'primary', id: moved.id, primaryId: order[0],
    })!;
    expect(back.reading.panes.find(pane => pane.id === 'primary')?.noteId).toBe('b');
    expect(readingTabs(back.reading.panes.find(pane => pane.id === 'primary')!).map(tab => tab.noteId)).toEqual(['b', 'a']);
    expect(readingTabs(back.reading.panes.find(pane => pane.id === 'right')!).map(tab => tab.noteId)).toEqual(['c', 'd']);
    expect(back.open?.noteId).toBe('b');
    expect(back.session.pages.map(workspacePageKey)).toContain(order[1]);
  });

  it('keeps a page already registered in the session when its split tab moves back to primary', () => {
    const { state, reading, session, order } = setup();
    const duplicate = setPaneTabs(splitReadingPane(reading, {
      id: 'duplicate-pane', noteId: 'b',
    }, 'right'), 'duplicate-pane', [{ id: order[1], noteId: 'b' }], order[1]);
    const result = transferReadingTab(duplicate, session, state, {
      from: 'duplicate-pane', to: 'primary', id: order[1], primaryId: order[0],
    })!;
    expect(result.reading.panes.some(pane => pane.id === 'duplicate-pane')).toBe(false);
    expect(result.reading.panes.find(pane => pane.id === 'primary')?.noteId).toBe('b');
    expect(result.session.pages.map(workspacePageKey)).toContain(order[1]);
  });

  it('closes an emptied secondary pane and merges its remaining destination tabs when primary is emptied', () => {
    const { state, reading, session, order } = setup();
    const singlePane = setPaneTabs(reading, 'right', [{ id: order[2], noteId: 'c' }], order[2]);
    const singleSession = { ...session, pages: session.pages.filter(page => workspacePageKey(page) !== order[3]), order: session.order.filter(id => id !== order[3]) };
    const emptied = transferReadingTab(singlePane, singleSession, state, {
      from: 'right', to: 'primary', id: order[2], primaryId: order[0],
    });
    expect(emptied?.reading.panes.some(pane => pane.id === 'right')).toBe(false);
    const onlyPrimary = setPaneTabs(createReadingPanes('a'), 'primary', [
      { id: order[0], noteId: 'a' },
    ], order[0]);
    const onlySession = {
      ...session,
      pages: session.pages.filter(page => workspacePageKey(page) === order[0] || workspacePageKey(page) === order[2]),
      order: [order[0], order[2]], pinned: [],
    };
    const onePane = setPaneTabs(splitReadingPane(onlyPrimary, { id: 'right', noteId: 'c' }, 'right'), 'right', [
      { id: order[2], noteId: 'c' },
    ], order[2]);
    const last = transferReadingTab(onePane, onlySession, state, {
      from: 'primary', to: 'right', id: order[0], primaryId: order[0],
    })!;
    expect(last.reading.panes.map(pane => pane.id)).toEqual(['primary']);
    expect(readingTabs(last.reading.panes[0]!).map(tab => tab.noteId)).toEqual(['a', 'c']);
    expect(last.open?.noteId).toBe('a');
  });
});
