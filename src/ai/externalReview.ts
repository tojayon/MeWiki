import { aiTools, createAiToolContext, executeAiTool, type AiToolContext } from './tools.ts';
import { identifyAiConversation } from './conversations.ts';
import { createAiSession, type AiSession } from './session.ts';
import type { ResearchNotebookState } from '../domain/researchNotebook.ts';
import { isMeWikiManualNote } from '../domain/meWikiManual.ts';

const supported = new Set([
  'list_notes', 'search_notes', 'read_note', 'read_block', 'search_dictionary',
  'get_edit_schema', 'propose_edit',
]);
const editActions = new Set(['block-update', 'flow-step-update', 'block-insert']);
const tools = aiTools.filter(tool => supported.has(tool.name));
export const externalAiTools = [
  ...tools.map(tool => ({
    name: tool.name,
    description: tool.name === 'propose_edit'
      ? '在当前连接中暂存待审建议。仅支持 block-update、flow-step-update、block-insert。先读取目标并查询字段 schema，最后调用 submit_review。'
      : tool.description,
    inputSchema: tool.parameters as { type: 'object'; properties?: Record<string, object>; required?: string[] },
    annotations: { readOnlyHint: tool.name !== 'propose_edit' },
  })),
  {
    name: 'submit_review',
    description: '把本连接暂存的建议送入觅维智能助理的对话历史，供用户预览和批准。',
    inputSchema: { type: 'object' as const, properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  },
];

export interface ExternalAiReviewBackend {
  libraryId: string;
  read(): Promise<{ revision: string; notebook: ResearchNotebookState }>;
  archive(revision: string, session: AiSession): Promise<void>;
}

/** Each authenticated connection owns its read scope and unsubmitted suggestions. */
export function createExternalAiReview(backend: ExternalAiReviewBackend) {
  let context: AiToolContext | undefined;
  let revision: string | undefined;
  let queue = Promise.resolve();
  return (name: string, args: Record<string, unknown> = {}) => {
    const result = queue.then(async () => {
      if (!supported.has(name) && name !== 'submit_review') throw new Error('未知的觅维工具。');
      const snapshot = await backend.read();
      if (!context || revision !== snapshot.revision) {
        const discarded = !!context?.proposals.length;
        context = createAiToolContext(snapshot.notebook, backend.libraryId,
          snapshot.notebook.notes.filter(note => !isMeWikiManualNote(note)).map(note => note.id));
        revision = snapshot.revision;
        if (discarded) throw new Error('资料库已变化，未提交的建议已作废。请重新读取目标。');
      }
      if (name === 'submit_review') {
        if (Object.keys(args).length || !context.proposals.length) throw new Error('请先暂存至少一项修改建议。');
        const session = identifyAiConversation({ ...createAiSession(backend.libraryId),
          conversationTitle: '外部智能体修改建议 · ' + new Date().toISOString(),
          proposals: context.proposals.slice(), sourceIds: [...context.sourceIds],
        });
        await backend.archive(snapshot.revision, session);
        context.proposals.length = 0;
        return { conversationId: session.conversationId!, count: session.proposals.length, status: '待审阅',
          location: '觅维智能助理 → 对话历史 → ' + session.conversationTitle };
      }
      if (name === 'propose_edit' && !editActions.has(String(args.action))) throw new Error('外部智能体暂不支持该修改操作。');
      const count = context.proposals.length;
      const value = executeAiTool(context, name, args);
      if (context.proposals.length > 20) {
        context.proposals.length = count;
        throw new Error('每批最多提交 20 条建议。');
      }
      return value;
    });
    queue = result.then(() => {}, () => {});
    return result;
  };
}
