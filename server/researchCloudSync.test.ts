import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { createResearchNote, type ResearchNotebookState } from '../src/domain/researchNotebook.ts';
import { ResearchCloudSync } from './researchCloudSync.ts';
import type { SyncChange, SyncEntity } from './researchCloudMerge.ts';
import { ResearchLibraryStore } from './researchLibraryStore.ts';
import { ResearchMediaStore } from './researchMediaStore.ts';

it('merges both directions and resumes a committed upload after restart without overwriting later edits', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'mewiki-sync-'));
  try {
    const directory = path.join(temp, 'library');
    const store = new ResearchLibraryStore({ settingsFile: path.join(temp, 'settings.json') });
    const media = new ResearchMediaStore(store);
    const localNote = createResearchNote('local first');
    const remoteNote = createResearchNote('remote first');
    const local: ResearchNotebookState = { version: 8, open: true, view: 'notes', activeNoteId: localNote.id, activeSymbolId: '', notes: [localNote], symbols: [] };
    await store.connect({ directory, mode: 'create', notebook: local });
    const target = { instanceId: randomUUID(), userId: randomUUID(), libraryId: randomUUID(), name: 'fixture', expiresAt: new Date(Date.now() + 60000).toISOString() };
    const cloud = new Map<string, SyncEntity>([[remoteNote.id, { id: remoteNote.id, revision: 1, type: 'note', deleted: false, content: { ...remoteNote } }]]);
    const operations = new Set<string>();
    const attempts: string[] = [];
    let sequence = 1;
    let dropResponse = false;
    let challenge = '';
    const serviceFetch: typeof fetch = async (url, init) => {
      const route = new URL(String(url)).pathname;
      if (route.endsWith('/exchange')) {
        const { device } = JSON.parse(String(init?.body));
        expect(createHash('sha256').update(device).digest('base64url')).toBe(challenge);
        return Response.json(target);
      }
      if (route.endsWith('/connection')) return Response.json(target);
      if (route.endsWith('/snapshot')) return Response.json({ version: 1, sequence, library: { id: target.libraryId }, entities: [...cloud.values()] });
      if (!route.endsWith('/commits')) throw new Error('Unexpected fixture request: ' + route);
      const { operationId, changes } = JSON.parse(String(init?.body)) as { operationId: string; changes: SyncChange[] };
      attempts.push(operationId);
      if (operations.has(operationId)) return Response.json({ sequence });
      for (const change of changes) expect(change.baseRevision).toBe(cloud.get(change.id)?.revision ?? 0);
      for (const { type, id, baseRevision, content, deleted } of changes)
        cloud.set(id, { type, id, revision: baseRevision + 1, content: content ?? null, deleted: Boolean(deleted) });
      operations.add(operationId);
      sequence++;
      if (dropResponse) { dropResponse = false; throw new Error('fixture disconnect'); }
      return Response.json({ sequence });
    };
    const open = () => new ResearchCloudSync(store, media, 'https://sync.example.test', serviceFetch);
    let sync = open();
    const auth = await sync.handle('default', { action: 'authorize' });
    challenge = new URL(auth.authorizationUrl!).searchParams.get('challenge')!;
    await sync.handle('default', { action: 'exchange' });
    const preview = await sync.handle('default', { action: 'preview' });
    expect(preview).toMatchObject({ phase: 'preview', pull: 1, conflicts: [] });
    expect(attempts).toEqual([]);
    await sync.handle('default', { action: 'sync', revision: preview.revision });
    expect((await store.read()).file?.notebook.notes.map(note => note.title)).toEqual(['local first', 'remote first']);

    const edit = async (title: string) => {
      const { file } = await store.read();
      await store.save({ directory, baseRevision: file!.revision, notebook: {
        ...file!.notebook, notes: file!.notebook.notes.map(note => note.id === localNote.id ? { ...note, title } : note),
      } });
    };
    await edit('submitted before disconnect');
    dropResponse = true;
    await expect(sync.handle('default', { action: 'sync' })).rejects.toMatchObject({ status: 503 });
    await edit('later offline edit');
    const serverEdit = cloud.get(remoteNote.id)!;
    cloud.set(remoteNote.id, { ...serverEdit, revision: serverEdit.revision + 1, content: { ...serverEdit.content, title: 'later web edit' } });
    sequence++;
    sync = open();
    await sync.handle('default', { action: 'sync' });
    expect(attempts[1]).toBe(attempts[2]);
    expect(cloud.get(localNote.id)?.content?.title).toBe('later offline edit');
    expect((await store.read()).file?.notebook.notes.map(note => note.title)).toEqual(['later offline edit', 'later web edit']);

    await edit('local conflict');
    const current = cloud.get(localNote.id)!;
    cloud.set(localNote.id, { ...current, revision: current.revision + 1, content: { ...current.content, title: 'web conflict' } });
    sequence++;
    const conflict = await sync.handle('default', { action: 'sync' });
    expect(conflict.conflicts).toMatchObject([{ id: localNote.id, local: { title: 'local conflict' }, remote: { title: 'web conflict' } }]);
    await sync.handle('default', { action: 'sync', revision: conflict.revision, choices: { [conflict.conflicts![0].key]: 'remote' } });
    expect((await store.read()).file?.notebook.notes[0].title).toBe('web conflict');
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
