import { afterEach, describe, expect, it, vi } from 'vitest';
import { workspaceScrollHistory } from './workspaceScroll.ts';

function storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  };
}

describe('workspace scroll history', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('remembers positions per page and library and preserves the current window on reload', () => {
    const first = storage();
    vi.stubGlobal('sessionStorage', first);
    vi.stubGlobal('localStorage', storage());
    const history = workspaceScrollHistory('one');
    history.record('note', 123.5);
    history.record('pane', 90);
    history.flush();
    expect(workspaceScrollHistory('two').get('note')).toBeUndefined();
    vi.stubGlobal('sessionStorage', storage());
    const second = workspaceScrollHistory('one');
    expect(second.get('note')).toBe(123.5);
    expect(second.get('pane')).toBe(90);
    second.record('note', 0);
    second.flush();
    expect(workspaceScrollHistory('one').get('note')).toBe(0);
    vi.stubGlobal('sessionStorage', first);
    expect(workspaceScrollHistory('one').get('note')).toBe(123.5);
  });

  it('merges changes from another window without overwriting its untouched pages', () => {
    const shared = storage(), sessionA = storage(), sessionB = storage();
    vi.stubGlobal('localStorage', shared);
    vi.stubGlobal('sessionStorage', sessionA);
    const first = workspaceScrollHistory('one');
    first.record('first-page', 25);
    first.flush();
    vi.stubGlobal('sessionStorage', sessionB);
    const second = workspaceScrollHistory('one');
    second.record('second-page', 75);
    second.flush();
    expect(workspaceScrollHistory('one').get('first-page')).toBe(25);
    expect(workspaceScrollHistory('one').get('second-page')).toBe(75);
    expect(first.get('second-page')).toBeUndefined();
  });

  it('ignores malformed data and invalid offsets and continues in memory when storage is blocked', () => {
    vi.stubGlobal('sessionStorage', { getItem: () => '{' });
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify([null, ['note', -2], ['pane', 42], ['other', '3']]) });
    const history = workspaceScrollHistory('one');
    expect(history.get('note')).toBeUndefined();
    expect(history.get('other')).toBeUndefined();
    history.record('pane', Number.NaN);
    expect(history.get('pane')).toBe(42);
    history.record('pane', 81);
    history.flush();
    expect(history.get('pane')).toBe(81);
  });
});
