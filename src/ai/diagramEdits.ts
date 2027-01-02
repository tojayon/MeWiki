import { applyGraphPatch, type Graph } from 'megraph-commands';
import { createGraphDiagram, parseDiagramGraph, type ResearchDiagramBlock } from '../domain/researchDiagram.ts';

/** Keep the model's patch separate from the complete document retained by the notebook. */
export function diagramEditFields(fields: Record<string, unknown>, original?: ResearchDiagramBlock) {
  const { graphPatch, ...metadata } = fields;
  if (original && (original.mode === 'megraph' && fields.mode !== undefined || fields.mode === 'megraph'))
    throw new Error('不能通过建议切换已有绘图的白板模式。');
  if ((original?.mode ?? fields.mode) !== 'megraph') {
    if (graphPatch !== undefined) throw new Error('仅 MeGraph 白板接受 graphPatch。');
    return metadata;
  }
  if (fields.code !== undefined || fields.strokes !== undefined)
    throw new Error('白板修改不能包含流程图源码或草图笔画。');
  const base = original ?? createGraphDiagram('');
  if (!base.graph) throw new Error('白板缺少图形数据。');
  const graph = graphPatch === undefined ? base.graph : patchDiagramGraph(base.graph, graphPatch);
  return { ...(original ? {} : { code: '', strokes: [] }), ...metadata, graph };
}

export function patchDiagramGraph(before: Graph, patch: unknown) {
  return parseDiagramGraph(JSON.stringify(applyGraphPatch(before, patch)));
}
