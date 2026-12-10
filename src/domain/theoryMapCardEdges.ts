import {
  flowLabelWidth, flowLimits, flowPorts, flowWireAlignmentSides, flowWireAxes, flowWireOffsetLimit,
  flowWireSegmentLimit, normalizeFlowEdgePresentation, type ResearchFlowEdge,
} from "./researchFlow.ts";

export const theoryMapCardEdgeLimit = flowLimits.edges;
const id = { type: "string", minLength: 1 };
const offset = { type: "integer", minimum: -flowWireOffsetLimit, maximum: flowWireOffsetLimit };
const routeShift = {
  type: "object", required: ["segment", "axis", "offset"], additionalProperties: false,
  properties: {
    segment: { type: "integer", minimum: 0, maximum: flowWireSegmentLimit },
    axis: { enum: flowWireAxes },
    offset,
    alignTo: { enum: flowWireAlignmentSides },
  },
};
export const theoryMapCardEdgesSchema = {
  type: "array", maxItems: theoryMapCardEdgeLimit,
  items: {
    type: "object", required: ["id", "source", "sourcePort", "target", "targetPort", "label"], additionalProperties: false,
    properties: {
      id, source: id, target: id,
      sourcePort: { enum: flowPorts }, targetPort: { enum: flowPorts },
      label: { type: "string", maxLength: flowLimits.label },
      labelWidth: { type: "integer", minimum: flowLabelWidth.min, maximum: flowLabelWidth.max },
      routeShift,
      routeShifts: { type: "array", maxItems: flowWireSegmentLimit, items: routeShift },
      labelOffset: { type: "object", required: ["x", "y"], additionalProperties: false, properties: { x: offset, y: offset } },
    },
  },
};

const endpoints = (edge: ResearchFlowEdge) => JSON.stringify([edge.source, edge.sourcePort, edge.target, edge.targetPort]);

export function anyMatchingCardEdge(edges: readonly ResearchFlowEdge[], edge: ResearchFlowEdge) {
  return edges.some(item => item.id !== edge.id && endpoints(item) === endpoints(edge));
}

export function normalizeTheoryMapCardEdges(value: unknown, cardIds: ReadonlySet<string>): ResearchFlowEdge[] {
  const edges: ResearchFlowEdge[] = [];
  const ids = new Set<string>(), usedEndpoints = new Set<string>();
  for (const item of Array.isArray(value) ? value : []) {
    if (edges.length >= theoryMapCardEdgeLimit) break;
    if (!item || typeof item !== "object") continue;
    const { id, source, target, sourcePort, targetPort } = item as Partial<ResearchFlowEdge>;
    if (typeof id !== "string" || !id || ids.has(id) || typeof source !== "string" || typeof target !== "string" ||
        source === target || !cardIds.has(source) || !cardIds.has(target) ||
        !sourcePort || !targetPort || !flowPorts.includes(sourcePort) || !flowPorts.includes(targetPort)) continue;
    try {
      const edge = { id, source, target, sourcePort, targetPort, ...normalizeFlowEdgePresentation(item) };
      const key = endpoints(edge);
      if (usedEndpoints.has(key)) continue;
      usedEndpoints.add(key);
      ids.add(id);
      edges.push(edge);
    } catch { /* Preserve other connections when saved data contains an invalid connection. */ }
  }
  return edges;
}
