import type { PluginManifest } from '../plugins/sdk/types.ts';

export type SimulationQuery = (name: string, args: Record<string, unknown>, signal: AbortSignal) => Promise<unknown>;
export interface SimulationSource { pluginId: string; version: string; typeId: string }

/** A matching prompt may advertise the tools. This never starts a lookup. */
export function requestsSimulation(prompt: string) {
  if (/(?:不(?:要|用|需|必|允许)|禁止|无需|别)[^，。！；\n]{0,8}(?:读|访问|调用|检索|引用|连接|联网|查|取数)|(?:do not|don't|without)\s+(?:access|look|read|search|query|fetch)/i.test(prompt)) return false;
  const subject = /(?:仿真|实验|运行记录|执行记录|工况|冻结参数|webbench|\b(?:experiments?|simulations?)\b|\br[EPCR]_[a-z0-9]+\b|\bE\d{3,}\b)/i;
  const action = /(?:查|检索|读|列出|找|获取|取数|统计|对比|比较|分析|解释|核对|引用|关联|链接|插入|给出|根据|依据|结合|展示|看看|有哪些|是多少|多少次|是什么|哪些|哪次|最近|最新|[?？]|\b(?:list|find|search|query|show|read|compare|analyze|link|cite|summarize|explain)\b)/i;
  return subject.test(prompt) && action.test(prompt);
}

/** Keep the actual origin out of model arguments. Conflicting sources must
 * be resolved by the user in the plugin settings, never by a model guess. */
export function enabledSimulationSource(catalog: readonly PluginManifest[], enabled: Record<string, string>): SimulationSource | undefined {
  const sources = catalog.flatMap(plugin => enabled[plugin.id] === 'enabled' ? plugin.contentTypes
    .filter(type => type.localReference?.inline)
    .map(type => ({ pluginId: plugin.id, version: plugin.version, typeId: type.id })) : []);
  return sources.length === 1 ? sources[0] : undefined;
}
