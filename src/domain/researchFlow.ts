import { normalizeCalloutAppearance, normalizeFrameAppearance, type CalloutAppearance, type FrameAppearance } from "./researchCallout.ts";

export const flowPorts = ["top", "right", "bottom", "left"] as const;
export type FlowPort = typeof flowPorts[number];
export type FlowPortPositions = Partial<Record<FlowPort, number>>;

export const defaultFlowAppearance: Readonly<FrameAppearance> = {
  borderColor: "#a1a1aa", borderStyle: "solid", borderWidth: 1, borderHidden: true,
};

export const flowLimits = { steps: 60, edges: 240, title: 160, text: 24000, label: 180, position: 100000 } as const;

export interface ResearchFlowStep {
  id: string;
  title: string;
  text: string;
  /** Coordinates from the first workflow format, used to infer an initial document layout. */
  x?: number;
  y?: number;
  appearance?: CalloutAppearance;
  ports?: FlowPortPositions;
}

export interface ResearchFlowEdge {
  id: string;
  source: string;
  sourcePort: FlowPort;
  target: string;
  targetPort: FlowPort;
  label: string;
}

export interface ResearchFlowBlock {
  id: string;
  type: "flow";
  title: string;
  steps: ResearchFlowStep[];
  layout?: FlowLayoutPart[];
  appearance?: FrameAppearance;
  edges: ResearchFlowEdge[];
}

const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" ? value as Record<string, unknown> : {};
const bounded = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max;
const identifier = (value: unknown): value is string => bounded(value, 160) && /^[\p{L}\p{N}:_.-]+$/u.test(value);
const coordinate = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= flowLimits.position;
const port = (value: unknown): value is FlowPort => flowPorts.some(item => item === value);

export const flowPortMin = 0.06;
export const flowPortMax = 0.94;
export function clampFlowPort(position: number): number {
  return Math.max(flowPortMin, Math.min(flowPortMax, position));
}

function normalizeFlowPorts(value: unknown): FlowPortPositions {
  const source = record(value);
  const positions: FlowPortPositions = {};
  for (const side of flowPorts) {
    const position = source[side];
    if (typeof position === "number" && Number.isFinite(position)) positions[side] = clampFlowPort(position);
  }
  return positions;
}

export type FlowDirection = "columns" | "rows";
export type FlowLayoutPart = { stepId: string } | { direction: FlowDirection };
export type FlowLayout = { stepId: string } | { direction: FlowDirection; first: FlowLayout; second: FlowLayout };

function parseFlowLayout(value: unknown, steps: readonly ResearchFlowStep[]): { parts: FlowLayoutPart[]; tree: FlowLayout | null } {
  const invalid = () => { throw new Error("流程分割布局无效。"); };
  if (!Array.isArray(value) || value.length !== Math.max(0, steps.length * 2 - 1)) return invalid();
  const unplaced = new Set(steps.map(step => step.id));
  const parts: FlowLayoutPart[] = [];
  let index = 0;
  const visit = (): FlowLayout => {
    const { stepId, direction } = record(value[index++]);
    if ((direction === "rows" || direction === "columns") && stepId === undefined) {
      parts.push({ direction });
      const first = visit();
      const second = visit();
      return { direction, first, second };
    }
    if (direction === undefined && typeof stepId === "string" && unplaced.delete(stepId)) {
      parts.push({ stepId });
      return { stepId };
    }
    return invalid();
  };
  const tree = value.length ? visit() : null;
  if (index !== value.length || unplaced.size) return invalid();
  return { parts, tree };
}

function legacyFlowLayout(steps: ResearchFlowStep[]): FlowLayout {
  if (steps.length === 1) return { stepId: steps[0].id };
  let direction: FlowDirection = "rows";
  let sorted = steps;
  let boundary = 1;
  let gap = 0;
  for (const [axis, axisDirection] of [["x", "columns"], ["y", "rows"]] as const) {
    const sortedByAxis = steps.toSorted((first, second) => (first[axis] ?? 0) - (second[axis] ?? 0));
    for (let index = 1; index < sortedByAxis.length; index++) {
      const space = (sortedByAxis[index][axis] ?? 0) - (sortedByAxis[index - 1][axis] ?? 0);
      if (space <= gap) continue;
      gap = space;
      direction = axisDirection;
      sorted = sortedByAxis;
      boundary = index;
    }
  }
  return { direction, first: legacyFlowLayout(sorted.slice(0, boundary)), second: legacyFlowLayout(sorted.slice(boundary)) };
}

export function flowLayout(block: Pick<ResearchFlowBlock, "layout" | "steps">): FlowLayout | null {
  if (block.layout) return parseFlowLayout(block.layout, block.steps).tree;
  return block.steps.length ? legacyFlowLayout(block.steps) : null;
}

function flattenFlowLayout(tree: FlowLayout | null): FlowLayoutPart[] {
  if (!tree) return [];
  if ("stepId" in tree) return [tree];
  return [{ direction: tree.direction }, ...flattenFlowLayout(tree.first), ...flattenFlowLayout(tree.second)];
}

function mapFlowSlots(tree: FlowLayout | null, edit: (stepId: string) => FlowLayout | null): FlowLayout | null {
  if (!tree) return null;
  if ("stepId" in tree) return edit(tree.stepId);
  const first = mapFlowSlots(tree.first, edit);
  const second = mapFlowSlots(tree.second, edit);
  return first && second ? { ...tree, first, second } : first ?? second;
}

export function splitFlowStep(block: ResearchFlowBlock, stepId: string, direction: FlowDirection, newId: string): ResearchFlowBlock {
  if (block.steps.length >= flowLimits.steps || !block.steps.some(step => step.id === stepId) || block.steps.some(step => step.id === newId)) return block;
  const layout = mapFlowSlots(flowLayout(block), id => id === stepId
    ? { direction, first: { stepId }, second: { stepId: newId } }
    : { stepId: id });
  return { ...block, steps: [...block.steps, { id: newId, title: "", text: "" }], layout: flattenFlowLayout(layout) };
}

export function removeFlowStep(block: ResearchFlowBlock, stepId: string): ResearchFlowBlock {
  const layout = mapFlowSlots(flowLayout(block), id => id === stepId ? null : { stepId: id });
  return { ...block, layout: flattenFlowLayout(layout), steps: block.steps.filter(step => step.id !== stepId),
    edges: block.edges.filter(edge => edge.source !== stepId && edge.target !== stepId) };
}

export function swapFlowSteps(block: ResearchFlowBlock, firstId: string, secondId: string): ResearchFlowBlock {
  if (!block.steps.some(step => step.id === firstId) || !block.steps.some(step => step.id === secondId)) return block;
  const layout = mapFlowSlots(flowLayout(block), id => ({ stepId: id === firstId ? secondId : id === secondId ? firstId : id }));
  return { ...block, layout: flattenFlowLayout(layout) };
}

export function normalizeResearchFlow(value: unknown): ResearchFlowBlock {
  const { id, type, title, steps, edges, layout, appearance } = record(value);
  if (type !== "flow" || typeof id !== "string" || !id.trim() || !bounded(title, flowLimits.title) ||
      !Array.isArray(steps) || steps.length > flowLimits.steps || !Array.isArray(edges) || edges.length > flowLimits.edges)
    throw new Error("流程块结构无效。");

  const stepIds = new Set<string>();
  const normalizedSteps = steps.map(item => {
    const { id, title, text, x, y, appearance, ports } = record(item);
    if (!identifier(id) || stepIds.has(id) || !bounded(title, flowLimits.title) || !bounded(text, flowLimits.text) || ((x !== undefined || y !== undefined) && (!coordinate(x) || !coordinate(y))) || (layout === undefined && !coordinate(x)))
      throw new Error("流程步骤无效。");
    stepIds.add(id);
    return { id, title, text, ...(coordinate(x) && coordinate(y) ? { x, y } : {}),
      ...(appearance === undefined ? {} : { appearance: normalizeCalloutAppearance(appearance) }),
      ...(ports === undefined ? {} : { ports: normalizeFlowPorts(ports) }) };
  });

  const edgeIds = new Set<string>();
  const normalizedEdges = edges.map(item => {
    const { id, source, target, sourcePort, targetPort, label } = record(item);
    if (!identifier(id) || edgeIds.has(id) || !identifier(source) || !identifier(target) ||
        source === target || !stepIds.has(source) || !stepIds.has(target) ||
        !port(sourcePort) || !port(targetPort) || !bounded(label, flowLimits.label))
      throw new Error("流程连线或连接点无效。");
    edgeIds.add(id);
    return { id, source, sourcePort, target, targetPort, label };
  });
  return { id, type, title, steps: normalizedSteps, edges: normalizedEdges,
    ...(appearance === undefined ? {} : { appearance: normalizeFrameAppearance(appearance, defaultFlowAppearance) }),
    ...(layout === undefined ? {} : { layout: parseFlowLayout(layout, normalizedSteps).parts }) };
}

export function createResearchFlow(id: string, stepId: string, title = "", text = "", appearance?: CalloutAppearance): ResearchFlowBlock {
  return { id, type: "flow", title: "", steps: [{ id: stepId, title, text, ...(appearance ? { appearance } : {}) }], layout: [{ stepId }], edges: [] };
}

function stepsInLayoutOrder(block: ResearchFlowBlock): ResearchFlowStep[] {
  const steps = new Map(block.steps.map(step => [step.id, step]));
  return flattenFlowLayout(flowLayout(block)).flatMap(part => "stepId" in part ? [steps.get(part.stepId)!] : []);
}

export function researchFlowText(block: ResearchFlowBlock): string {
  const names = new Map(block.steps.map((step, index) => [step.id, step.title.trim() || "步骤 " + (index + 1)]));
  return [block.title, ...stepsInLayoutOrder(block).flatMap(step => [names.get(step.id), step.text]),
    ...block.edges.map(edge => [names.get(edge.source) + " → " + names.get(edge.target), edge.label].filter(Boolean).join(" · "))]
    .filter(Boolean).join("\n\n");
}

export function serializeResearchFlowMarkdown(block: ResearchFlowBlock): string {
  const literal = (text: string) => text.replace(/[\r\n]+/g, " ").replace(/[\\\u0060*_{}[\]()#+\-.!<>|~$]/g, "\\$&");
  const names = new Map(block.steps.map((step, index) => [step.id, literal(step.title.trim() || "步骤 " + (index + 1))]));
  return [
    "**" + literal(block.title.trim() || "流程块") + "**",
    ...stepsInLayoutOrder(block).map(step => ["**" + names.get(step.id) + "**", step.text].filter(Boolean).join("\n\n")),
    block.edges.map(edge => "- " + names.get(edge.source) + " → " + names.get(edge.target) + (edge.label ? " · " + literal(edge.label) : "")).join("\n"),
  ].filter(Boolean).join("\n\n");
}
