import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { expect, it } from 'vitest';
import { ResearchLibraryStore } from './researchLibraryStore.ts';
import { createNotebookFixture } from '../src/domain/testUtils/notebook.ts';
import { applyAiProposal } from '../src/ai/proposals.ts';

it('submits proposals over MCP without changing the notebook or replacing active chat', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mewiki-mcp-test-'));
  const settingsFile = path.join(root, 'settings.json');
  const store = new ResearchLibraryStore({ settingsFile });
  const notebook = createNotebookFixture();
  const profile = await store.registerLibrary({ name: 'MCP fixture', directory: path.join(root, 'notes'), mode: 'create', notebook });
  const libraryId = profile.id;
  const active = await store.aiConversations(libraryId, 'open', {}) as { session: { conversationId: string } };
  const client = new Client({ name: 'test', version: '1' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--experimental-strip-types', path.resolve('scripts/mewiki-mcp.mjs'), '--library', libraryId, '--settings', settingsFile],
  });
  try {
    await client.connect(transport);
    expect((await client.listTools()).tools.map(tool => tool.name)).toContain('submit_review');
    const noteId = 'fixture-definition', blockId = noteId + ':text';
    const call = (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args });
    const edit = { action: 'block-update', noteId, blockId, fields: { text: '待审文字' } };
    expect((await call('propose_edit', edit)).isError).toBe(true);
    expect((await call('read_block', { noteId, blockId })).isError).toBeFalsy();
    expect((await call('propose_edit', edit)).isError).toBeFalsy();
    expect((await call('submit_review')).isError).toBeFalsy();
    expect((await call('submit_review')).isError).toBe(true);
    const history = await store.aiConversations(libraryId, 'list', {}) as { conversationId: string }[];
    expect(history).toHaveLength(1);
    const original = await store.aiConversations(libraryId, 'open', {}) as { revision: string; session: typeof active.session };
    expect(original.session.conversationId).toBe(active.session.conversationId);
    const queued = await store.aiConversations(libraryId, 'activate', { current: original.session, revision: original.revision,
      target: history[0].conversationId }) as { session: import('../src/ai/session.ts').AiSession };
    const saved = (await store.read(libraryId)).file!.notebook;
    expect(saved.notes.find(note => note.id === noteId)!.blocks).not.toContainEqual(expect.objectContaining({ text: '待审文字' }));
    expect(applyAiProposal(saved, queued.session.proposals[0], libraryId).state.notes.find(note => note.id === noteId)!.blocks)
      .toContainEqual(expect.objectContaining({ text: '待审文字' }));
  } finally {
    await client.close();
    await rm(root, { recursive: true, force: true });
  }
});
