import { describe, expect, it, vi } from 'vitest';
import { checkedAiChatInput } from '../../server/aiTransport.ts';
import { createNotebookFixture } from '../domain/testUtils/notebook.ts';
import { availablePlugins } from '../plugins/registry.ts';
import { createAiToolContext } from './tools.ts';
import { runAiTask } from './runner.ts';
import { localSimulationQuery } from './client.ts';
import { enabledSimulationSource, requestsSimulation } from './simulationAccess.ts';
import { simulationTools } from './simulationTools.ts';

const answer = { message: { role: 'assistant' as const, content: '完成' }, usage: { inputTokens: 0, outputTokens: 0 } };
const call = (name: string, args: object, id = name) => ({ name, arguments: JSON.stringify(args), id });
const context = () => createAiToolContext(createNotebookFixture(), 'fixture', ['fixture-definition']);
const signal = new AbortController().signal;

describe('内置助理按需查询仿真', () => {
  it('requires one enabled inline integration and checks revocation before dispatch', async () => {
    const plugin = availablePlugins.find(item => item.contentTypes.some(type => type.localReference?.inline))!;
    expect(enabledSimulationSource([plugin], {})).toBeUndefined();
    expect(enabledSimulationSource([plugin], { [plugin.id]: 'disabled' })).toBeUndefined();
    expect(enabledSimulationSource([plugin, { ...plugin, id: 'other' }], { [plugin.id]: 'enabled', other: 'enabled' })).toBeUndefined();
    const source = enabledSimulationSource([plugin], { [plugin.id]: 'enabled' })!;
    expect(source.pluginId).toBe(plugin.id);
    await expect(localSimulationQuery(source, () => false)('list_runs', {}, signal)).rejects.toThrow(/已停用/);
  });
  it('limits availability to explicit current requests', () => {
    for (const prompt of ['仅润色实验笔记', '请不要查询仿真记录', '帮我读这篇笔记', '继续']) expect(requestsSimulation(prompt)).toBe(false);
    for (const prompt of ['帮我查一下工况 C002', '不要修改笔记，只读取仿真数据', '请列出 rE_XXXX 的运行记录', 'Link experiment E001']) expect(requestsSimulation(prompt)).toBe(true);
  });
  it('rejects unadvertised calls even when a model or old message asks for them', async () => {
    const query = vi.fn();
    for (const [prompt, enabled] of [['帮我润色', true], ['查询仿真结果', false]] as const) {
      let turn = 0;
      const result = await runAiTask({ context: context(), signal, providerId: 'fixture', prompt, history: [{ role: 'user', content: '查仿真' }],
        querySimulation: enabled ? query : undefined, complete: async request => {
          expect(request.tools?.some(tool => tool.name === 'list_runs')).toBe(false);
          if (turn++) return answer;
          return { ...answer, message: { ...answer.message, toolCalls: [call('list_runs', {})] } };
        } });
      expect(result.steps?.[0].status).toBe('error');
    }
    expect(query).not.toHaveBeenCalled();
  });
  it('returns a verified inline link as a reviewable suggestion while retaining note access checks and budgets', async () => {
    const ctx = context();
    const referenceMarkdown = '[工况 C002](http://127.0.0.1:4183/?page=reference#fixture)';
    const link = { workspaceId: 'fixture', experimentId: 'E001', planId: 'P001', caseId: 'C002' };
    const query = vi.fn(async () => ({ referenceMarkdown }));
    const noteId = 'fixture-definition';
    const before = structuredClone(ctx.state);
    let turn = 0;
    const result = await runAiTask({ context: ctx, signal, providerId: 'fixture', prompt: '请查询仿真并引用工况 C002', querySimulation: query,
      complete: async request => {
        expect(checkedAiChatInput(request).tools).toEqual(expect.arrayContaining(simulationTools));
        expect(request.messages[0].content).toContain('referenceMarkdown');
        const content = request.messages.at(-1)!.content;
        switch (++turn) {
          case 1: return { ...answer, message: { ...answer.message, toolCalls: [call('get_capabilities', {})] } };
          case 2:
            expect(JSON.parse(content).tools).toEqual(request.tools);
            return { ...answer, message: { ...answer.message, toolCalls: [call('make_experiment_link', link)] } };
          case 3:
            expect(JSON.parse(content)).toEqual({ referenceMarkdown });
            expect(ctx.readCharacters).toBe(content.length);
            expect(ctx.readNoteIds.size).toBe(0);
            return { ...answer, message: { ...answer.message, toolCalls: [call('read_note', { noteId: 'fixture-summary' }, 'outside'), call('read_note', { noteId })] } };
          case 4:
            return { ...answer, message: { ...answer.message, toolCalls: [call('propose_note', { noteId, operation: 'append', content: referenceMarkdown })] } };
          default: return answer;
        }
      } });
    expect(query).toHaveBeenCalledExactlyOnceWith('make_experiment_link', link, signal);
    expect(result.steps?.map(item => item.status)).toEqual(['complete', 'complete', 'error', 'complete', 'complete']);
    expect(result.proposals).toMatchObject([{ content: referenceMarkdown }]);
    expect(ctx.state).toEqual(before);
  });
});
