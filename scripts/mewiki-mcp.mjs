import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { ResearchLibraryStore } from '../server/researchLibraryStore.ts';
import { createExternalAiReview, externalAiInstructions, externalAiTools, externalAiVersion } from '../src/ai/externalReview.ts';
import { simulationOrigin, simulationStatus } from '../src/ai/simulationTools.ts';

const { values } = parseArgs({ options: { library: { type: 'string' }, settings: { type: 'string' }, workbench: { type: 'string' } } });
const origin = simulationOrigin(values.workbench ?? process.env.WEBBENCH_URL ?? 'http://127.0.0.1:4183');
const libraryId = values.library;
if (!libraryId) throw new Error('请使用 --library 指定一个已经配置磁盘目录的资料库 ID。');
// Only the source checkout has a well-defined relative settings path. A packaged MCP must be explicitly bound.
const settingsFile = values.settings ?? process.env.MEWIKI_RESEARCH_SETTINGS ??
  (import.meta.env?.SSR ? undefined : fileURLToPath(new URL('../.mewiki/research-library-settings.json', import.meta.url)));
if (!settingsFile || !path.isAbsolute(settingsFile)) throw new Error('请使用绝对的设置文件路径。');
const store = new ResearchLibraryStore({ settingsFile });
const profile = (await store.catalog()).libraries.find(item => item.id === libraryId);
const directory = profile?.directory;
if (!directory) throw new Error('指定资料库未登记，或尚未绑定目录。');

const call = createExternalAiReview({
  simulationStatus: () => simulationStatus(origin),
  libraryId,
  libraryName: profile.name,
  read: store.createExternalAiReader(libraryId, directory),
  resume: conversationId => store.readExternalAiReview(libraryId, directory, conversationId),
  archive: (revision, session, replaces) => store.archiveExternalAiReview(libraryId, directory, revision, session, replaces),
});

const server = new Server({ name: 'mewiki-mcp', version: externalAiVersion }, {
  capabilities: { tools: {} },
  instructions: externalAiInstructions,
});
server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: externalAiTools }));
server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  try {
    const result = await call(params.name, params.arguments);
    return { content: [{ type: 'text', text: JSON.stringify(result) }] };
  } catch (error) {
    return { isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : '觅维操作失败。' }] };
  }
});
await server.connect(new StdioServerTransport());
