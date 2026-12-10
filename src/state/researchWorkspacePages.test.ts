import { describe, expect, it } from 'vitest';
import { createNotebookFixture } from '../domain/testUtils/notebook.ts';
import { workspacePageKey, workspacePageTitle } from './researchWorkspacePages.ts';

describe('research workspace image pages', () => {
  it('uses the image asset ID to identify and title a library image page', () => {
    const state = { ...createNotebookFixture(), imageLibrary: [{ assetId: 'a'.repeat(64), name: 'network-model.png' }] };
    const page = { kind: 'image' as const, id: 'a'.repeat(64) };
    expect(workspacePageKey(page)).toBe(JSON.stringify(['image', 'a'.repeat(64)]));
    expect(workspacePageTitle(state, page)).toBe('network-model.png');
    expect(workspacePageTitle(state, { kind: 'image', id: 'b'.repeat(64) })).toBeUndefined();
  });
});
