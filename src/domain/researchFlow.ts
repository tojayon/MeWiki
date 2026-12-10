import { normalizeCalloutAppearance, normalizeFrameAppearance, type CalloutAppearance, type FrameAppearance } from "./researchCallout.ts";

export const flowPorts = ["top", "right", "bottom", "left"] as const;
export type FlowPort = typeof flowPorts[number];
export type FlowPortPositions = Partial<Record<FlowPort, number>>;
export const flowStepExpansionLimit = 2400;
export type FlowStepBounds = Record<FlowPort, number> & { regionHeight: number; expansion?: Partial<Record<FlowPort, number>> };
export const flowStepMinShare = 0.01;

export const defaultFlowAppearance: Readonly<FrameAppearance> = {
  borderColor: "#a1a1aa", borderStyle: "solid", borderWidth: 1, borderHidden: true,
};

export const flowLimits = { steps: 60, edges: 240, title: 160, stepNumber: 16, text: 24000, label: 180, position: 100000 } as const;

export const flowLabelWidth = { min: 48, max: 600 } as const;
export const flowWireOffsetLimit = 240;
export const flowWireSegmentLimit = 1000;
export const flowWireAxes = ["horizontal", "vertical"] as const;
export const flowWireAlignmentSides = ["previous", "next"] as const;
export type FlowWireAlignmentSide = typeof flowWireAlignmentSides[number];
export type FlowRouteShift = { segment: number; axis: typeof flowWireAxes[number]; offset: number; alignTo?: FlowWireAlignmentSide };
export type FlowLabelOffset = { x: number; y: number };

export interface ResearchFlowStep {
  id: string;
  title: string;
  number?: string;
  text: string;
  /** Coordinates from the first workflow format, used to infer an initial document layout. */
  x?: number;
  y?: number;
  appearance?: CalloutAppearance;
  ports?: FlowPortPositions;
  /** Insets as shares of the slot, with a reference height to reserve its space. */
  bounds?: FlowStepBounds;
}

export interface ResearchFlowEdge {
  id: string;
  source: string;
  sourcePort: FlowPort;
  target: string;
  targetPort: FlowPort;
  label: string;
  labelWidth?: number;
  routeShift?: FlowRouteShift;
  routeShifts?: readonly FlowRouteShift[];
  labelOffset?: FlowLabelOffset;
}

export function flowRouteShifts(edge: ResearchFlowEdge): readonly FlowRouteShift[] {
  return edge.routeShifts ?? (edge.routeShift ? [edge.routeShift] : []);
}

export type FlowEndpoint = { stepId: string; port: FlowPort };
export type FlowEdgeEnd = "source" | "target";

export interface ResearchFlowBlock {
  id: string;
  type: "flow";
  title: string;
  steps: ResearchFlowStep[];
  layout?: FlowLayoutPart[];
  groupHeight?: number;
  layoutLocked?: boolean;
  /** Expanded view saved by the previous editor. Converted to editable dimensions on opening for editing. */
  autoLayout?: boolean;
  appearance?: FrameAppearance;
  edges: ResearchFlowEdge[];
}

export function flowEdgeWithEndpoint(block: ResearchFlowBlock, edgeId: string, end: FlowEdgeEnd, endpoint: FlowEndpoint): ResearchFlowEdge | undefined {
  const edge = block.edges.find(item => item.id === edgeId);
  if (!edge || !block.steps.some(step => step.id === endpoint.stepId)) return;
  const next = end === "source" ? { ...edge, source: endpoint.stepId, sourcePort: endpoint.port }
    : { ...edge, target: endpoint.stepId, targetPort: endpoint.port };
  if (next.source === next.target || block.edges.some(item => item.source === next.source && item.sourcePort === next.sourcePort &&
      item.target === next.target && item.targetPort === next.targetPort)) return;
  return next;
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

function normalizeFlowStepBounds(value: unknown): FlowStepBounds {
  const { left, right, top, bottom, regionHeight, expansion } = record(value);
  const inset = (value: unknown): value is number => typeof value === "number" && value >= 0 && value <= 1 - flowStepMinShare;
  if (!inset(left) || !inset(right) || !inset(top) || !inset(bottom) ||
      left + right > 1 - flowStepMinShare + 1e-10 || top + bottom > 1 - flowStepMinShare + 1e-10 ||
      typeof regionHeight !== "number" || !Number.isFinite(regionHeight) || regionHeight < 1 || regionHeight > flowLimits.position)
    throw new Error("流程步骤边框尺寸无效。");
  const expanded: FlowStepBounds["expansion"] = {};
  if (expansion !== undefined && (!expansion || typeof expansion !== "object" || Array.isArray(expansion)))
    throw new Error("流程步骤边框尺寸无效。");
  for (const side of flowPorts) {
    const amount = record(expansion)[side];
    if (amount === undefined) continue;
    if (typeof amount !== "number" || !Number.isInteger(amount) || amount < 0 || amount > flowStepExpansionLimit)
      throw new Error("流程步骤边框尺寸无效。");
    if (amount > 0) expanded[side] = amount;
  }
  return { left, right, top, bottom, regionHeight, ...(Object.keys(expanded).length ? { expansion: expanded } : {}) };
}

export type FlowDirection = "columns" | "rows";
type FlowSplit = { direction: FlowDirection; ratio?: number; rowHeight?: number };
export type FlowLayoutPart = { stepId: string } | FlowSplit;
export type FlowLayout = { stepId: string } | (FlowSplit & { first: FlowLayout; second: FlowLayout });
export type FlowSplitPath = readonly ("first" | "second")[];

export const flowGroupDefaultHeight = 380;
export const flowGroupRegionMinHeight = 108;
export const flowGroupStackWidth = 500;
export type FlowRegionSize = { width: number; height: number; stackColumns: boolean };

export function flowGroupHasColumns(direction: FlowDirection, width: number, stackColumns: boolean): boolean {
  return direction === "columns" && !stackColumns && width > 290;
}

export function flowGroupChildSizes(direction: FlowDirection, size: FlowRegionSize, share: number): [FlowRegionSize, FlowRegionSize] {
  const axis = flowGroupHasColumns(direction, size.width, size.stackColumns) ? "width" : "height";
  return [{ ...size, [axis]: size[axis] * share }, { ...size, [axis]: size[axis] * (1 - share) }];
}

type FlowOffset = { x: number; y: number };
const emptyExpansion = { left: 0, right: 0, top: 0, bottom: 0 };

export function flowExpansionLayout(layout: FlowLayout | null, size: FlowRegionSize,
  expansions: ReadonlyMap<string, NonNullable<FlowStepBounds["expansion"]>>) {
  const regions = new Map<string, FlowOffset>();
  const dividers = new Map<string, FlowOffset>();
  const visit = (node: FlowLayout, region: FlowRegionSize, path: string): {
    extra: Record<FlowPort, number>; place: (x: number, y: number) => void;
  } => {
    if ("stepId" in node) return { extra: { ...emptyExpansion, ...expansions.get(node.stepId) },
      place: (x, y) => { regions.set(node.stepId, { x, y }); } };
    const columns = flowGroupHasColumns(node.direction, region.width, region.stackColumns);
    const [firstSize, secondSize] = flowGroupChildSizes(node.direction, region, node.ratio ?? 0.5);
    const first = visit(node.first, firstSize, path + "0"), second = visit(node.second, secondSize, path + "1");
    const a = first.extra, b = second.extra;
    return {
      extra: columns
        ? { left: a.left + b.left, right: a.right + b.right, top: Math.max(a.top, b.top), bottom: Math.max(a.bottom, b.bottom) }
        : { left: Math.max(a.left, b.left), right: Math.max(a.right, b.right), top: a.top + b.top, bottom: a.bottom + b.bottom },
      place: (x, y) => {
        if (columns) {
          first.place(x - b.left, y);
          dividers.set(path, { x: x + a.right - b.left, y });
          second.place(x + a.right, y);
        } else {
          first.place(x, y - b.top);
          dividers.set(path, { x, y: y + a.bottom - b.top });
          second.place(x, y + a.bottom);
        }
      },
    };
  };
  if (!layout || !expansions.size) return { extra: emptyExpansion, regions, dividers };
  const plan = visit(layout, size, "");
  plan.place(0, 0);
  return { extra: plan.extra, regions, dividers };
}

export function flowGroupMinimumHeight(layout: FlowLayout | null, width: number, stackColumns: boolean, keepRatios = true): number {
  if (!layout || "stepId" in layout) return flowGroupRegionMinHeight;
  const share = layout.ratio ?? 0.5;
  if (flowGroupHasColumns(layout.direction, width, stackColumns)) {
    return Math.max(flowGroupMinimumHeight(layout.first, width * share, stackColumns, keepRatios),
      flowGroupMinimumHeight(layout.second, width * (1 - share), stackColumns, keepRatios));
  }
  const first = flowGroupMinimumHeight(layout.first, width, stackColumns, keepRatios);
  const second = flowGroupMinimumHeight(layout.second, width, stackColumns, keepRatios);
  return keepRatios ? Math.min(flowLimits.position, Math.ceil(Math.max(first / share, second / (1 - share)))) : first + second;
}

export function flowGroupRowShare(layout: Extract<FlowLayout, { direction: FlowDirection }>, size: FlowRegionSize, share: number): number {
  if (size.height <= 0 || flowGroupHasColumns(layout.direction, size.width, size.stackColumns)) return share;
  const first = flowGroupMinimumHeight(layout.first, size.width, size.stackColumns, false);
  const second = flowGroupMinimumHeight(layout.second, size.width, size.stackColumns, false);
  return Math.max(first / size.height, Math.min(1 - second / size.height, share));
}

export const flowSplitMin = 0.1;
export const flowSplitMax = 0.9;
export function clampFlowSplitRatio(ratio: number): number {
  return Math.min(flowSplitMax, Math.max(flowSplitMin, Math.round(ratio * 1000) / 1000));
}

function parseFlowLayout(value: unknown, steps: readonly ResearchFlowStep[]): { parts: FlowLayoutPart[]; tree: FlowLayout | null } {
  const invalid = () => { throw new Error("流程分割布局无效。"); };
  if (!Array.isArray(value) || value.length !== Math.max(0, steps.length * 2 - 1)) return invalid();
  const unplaced = new Set(steps.map(step => step.id));
  const parts: FlowLayoutPart[] = [];
  let index = 0;
  const visit = (): FlowLayout => {
    const { stepId, direction, ratio, rowHeight } = record(value[index++]);
    if ((direction === "rows" || direction === "columns") && stepId === undefined) {
      if (ratio !== undefined && (typeof ratio !== "number" || !Number.isFinite(ratio) || ratio < flowSplitMin || ratio > flowSplitMax)) return invalid();
      if (rowHeight !== undefined && (direction !== "rows" || typeof rowHeight !== "number" || !Number.isFinite(rowHeight) || rowHeight <= 0 || rowHeight > flowLimits.position)) return invalid();
      const split: FlowSplit = { direction, ...(ratio === undefined ? {} : { ratio }), ...(rowHeight === undefined ? {} : { rowHeight }) };
      parts.push(split);
      const first = visit();
      const second = visit();
      return { ...split, first, second };
    }
    if (direction === undefined && ratio === undefined && rowHeight === undefined && typeof stepId === "string" && unplaced.delete(stepId)) {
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
  const { direction, ratio, rowHeight, first, second } = tree;
  return [{ direction, ...(ratio === undefined ? {} : { ratio }), ...(rowHeight === undefined ? {} : { rowHeight }) }, ...flattenFlowLayout(first), ...flattenFlowLayout(second)];
}

export function fitFlowGroup(layout: FlowLayout, heights: ReadonlyMap<string, number>, width: number, stackColumns: boolean) {
  const fit = (node: FlowLayout, availableWidth: number): { node: FlowLayout; height: number } => {
    if ("stepId" in node) return { node, height: Math.max(flowGroupRegionMinHeight, heights.get(node.stepId) ?? 0) };
    const columns = flowGroupHasColumns(node.direction, availableWidth, stackColumns);
    const childWidth = columns ? availableWidth / 2 : availableWidth;
    const first = fit(node.first, childWidth), second = fit(node.second, childWidth);
    const ratio = columns ? 0.5 : clampFlowSplitRatio(first.height / (first.height + second.height));
    const height = columns ? Math.max(first.height, second.height)
      : Math.min(flowLimits.position, Math.ceil(Math.max(first.height / ratio, second.height / (1 - ratio))));
    return { node: { direction: node.direction, ratio, first: first.node, second: second.node }, height };
  };
  const fitted = fit(layout, width);
  return { layout: flattenFlowLayout(fitted.node), groupHeight: Math.min(flowLimits.position, Math.ceil(fitted.height)) };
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

export function resizeFlowSplit(block: ResearchFlowBlock, path: FlowSplitPath, ratio?: number, rowHeight?: number): ResearchFlowBlock {
  if (ratio !== undefined && !Number.isFinite(ratio)) return block;
  const update = (node: FlowLayout, depth: number): FlowLayout => {
    if ("stepId" in node) return node;
    const side = path[depth];
    if (!side) {
      const next = ratio === undefined ? undefined : clampFlowSplitRatio(ratio);
      const height = node.direction === "rows" && next !== undefined && rowHeight !== undefined && Number.isFinite(rowHeight)
        ? Math.max(1, Math.min(flowLimits.position, Math.round(rowHeight))) : undefined;
      return node.ratio === next && node.rowHeight === height ? node : { ...node, ratio: next, rowHeight: height };
    }
    const child = update(node[side], depth + 1);
    return child === node[side] ? node : { ...node, [side]: child };
  };
  const tree = flowLayout(block);
  if (!tree) return block;
  const next = update(tree, 0);
  return tree === next ? block : { ...block, layout: flattenFlowLayout(next) };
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

function isFlowWireOffset(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && Math.abs(value) <= flowWireOffsetLimit;
}

function normalizeFlowRouteShift(value: unknown): FlowRouteShift {
  const { segment, axis, offset, alignTo } = record(value);
  if (typeof segment !== "number" || !Number.isInteger(segment) || segment < 0 || segment > flowWireSegmentLimit ||
      (axis !== "horizontal" && axis !== "vertical") || !isFlowWireOffset(offset) ||
      (alignTo !== undefined && alignTo !== "previous" && alignTo !== "next"))
    throw new Error("流程连线位置无效。");
  return { segment, axis, offset, ...(alignTo === undefined ? {} : { alignTo }) };
}

function normalizeFlowRouteShifts(value: unknown): FlowRouteShift[] {
  if (!Array.isArray(value) || value.length > flowWireSegmentLimit) throw new Error("流程连线位置无效。");
  return value.map(normalizeFlowRouteShift);
}

function normalizeFlowLabelOffset(value: unknown): FlowLabelOffset {
  const { x, y } = record(value);
  if (!isFlowWireOffset(x) || !isFlowWireOffset(y)) throw new Error("流程连线标签位置无效。");
  return { x, y };
}

export function normalizeFlowEdgePresentation(value: unknown): Omit<ResearchFlowEdge, "id" | "source" | "sourcePort" | "target" | "targetPort"> {
  const { label, labelWidth, routeShift, routeShifts, labelOffset } = record(value);
  if (!bounded(label, flowLimits.label)) throw new Error("流程连线或连接点无效。");
  if (labelWidth !== undefined && (typeof labelWidth !== "number" || !Number.isInteger(labelWidth) ||
      labelWidth < flowLabelWidth.min || labelWidth > flowLabelWidth.max))
    throw new Error("流程连线标签宽度无效。");
  return { label,
    ...(labelWidth === undefined ? {} : { labelWidth }),
    ...(routeShift === undefined ? {} : { routeShift: normalizeFlowRouteShift(routeShift) }),
    ...(routeShifts === undefined ? {} : { routeShifts: normalizeFlowRouteShifts(routeShifts) }),
    ...(labelOffset === undefined ? {} : { labelOffset: normalizeFlowLabelOffset(labelOffset) }) };
}

export function normalizeResearchFlow(value: unknown): ResearchFlowBlock {
  const { id, type, title, steps, edges, layout, groupHeight, autoLayout, layoutLocked, appearance } = record(value);
  if (type !== "flow" || typeof id !== "string" || !id.trim() || !bounded(title, flowLimits.title) ||
      !Array.isArray(steps) || steps.length > flowLimits.steps || !Array.isArray(edges) || edges.length > flowLimits.edges)
    throw new Error("流程块结构无效。");
  if (groupHeight !== undefined && (typeof groupHeight !== "number" || !Number.isInteger(groupHeight) ||
      groupHeight < flowGroupRegionMinHeight || groupHeight > flowLimits.position)) throw new Error("流程组高度无效。");
  if (autoLayout !== undefined && typeof autoLayout !== "boolean") throw new Error("流程自动布局设置无效。");

  const stepIds = new Set<string>();
  const normalizedSteps = steps.map(item => {
    const { id, title, number, text, x, y, appearance, ports, bounds } = record(item);
    if (!identifier(id) || stepIds.has(id) || !bounded(title, flowLimits.title) || !bounded(text, flowLimits.text) || ((x !== undefined || y !== undefined) && (!coordinate(x) || !coordinate(y))) || (layout === undefined && !coordinate(x)))
      throw new Error("流程步骤无效。");
    if (number !== undefined && !bounded(number, flowLimits.stepNumber)) throw new Error("流程步骤编号无效。");
    const stepNumber = number?.replace(/[\r\n\u2028\u2029]+/g, " ").trim();
    stepIds.add(id);
    return { id, title, text, ...(coordinate(x) && coordinate(y) ? { x, y } : {}),
      ...(stepNumber ? { number: stepNumber } : {}),
      ...(appearance === undefined ? {} : { appearance: normalizeCalloutAppearance(appearance) }),
      ...(ports === undefined ? {} : { ports: normalizeFlowPorts(ports) }),
      ...(bounds === undefined ? {} : { bounds: normalizeFlowStepBounds(bounds) }) };
  });

  const edgeIds = new Set<string>();
  const normalizedEdges = edges.map(item => {
    const { id, source, target, sourcePort, targetPort } = record(item);
    if (!identifier(id) || edgeIds.has(id) || !identifier(source) || !identifier(target) ||
        source === target || !stepIds.has(source) || !stepIds.has(target) ||
        !port(sourcePort) || !port(targetPort))
      throw new Error("流程连线或连接点无效。");
    edgeIds.add(id);
    return { id, source, sourcePort, target, targetPort, ...normalizeFlowEdgePresentation(item) };
  });
  return { id, type, title, steps: normalizedSteps, edges: normalizedEdges,
    ...(groupHeight === undefined ? {} : { groupHeight }),
    ...(autoLayout === undefined ? {} : { autoLayout }),
    ...(layoutLocked === true ? { layoutLocked } : {}),
    ...(appearance === undefined ? {} : { appearance: normalizeFrameAppearance(appearance, defaultFlowAppearance) }),
    ...(layout === undefined ? {} : { layout: parseFlowLayout(layout, normalizedSteps).parts }) };
}

export function createResearchFlow(id: string, stepId: string, title = "", text = "", appearance?: CalloutAppearance): ResearchFlowBlock {
  return { id, type: "flow", title: "", groupHeight: flowGroupDefaultHeight, steps: [{ id: stepId, title, text, ...(appearance ? { appearance } : {}) }], layout: [{ stepId }], edges: [] };
}

function stepsInLayoutOrder(block: ResearchFlowBlock): ResearchFlowStep[] {
  const steps = new Map(block.steps.map(step => [step.id, step]));
  return flattenFlowLayout(flowLayout(block)).flatMap(part => "stepId" in part ? [steps.get(part.stepId)!] : []);
}

export function flowStepName(step: ResearchFlowStep, index: number, stepLabel = "步骤"): string {
  return step.title.trim() || stepLabel + " " + (index + 1);
}

export function numberedFlowStepName(step: ResearchFlowStep, name: string): string {
  return step.number ? step.number + " " + name : name;
}

export function researchFlowText(block: ResearchFlowBlock): string {
  const names = new Map(block.steps.map((step, index) => [step.id, numberedFlowStepName(step, flowStepName(step, index))]));
  return [block.title, ...stepsInLayoutOrder(block).flatMap(step => [names.get(step.id), step.text]),
    ...block.edges.map(edge => [names.get(edge.source) + " → " + names.get(edge.target), edge.label].filter(Boolean).join(" · "))]
    .filter(Boolean).join("\n\n");
}

export function serializeResearchFlowMarkdown(block: ResearchFlowBlock): string {
  const literal = (text: string) => text.replace(/[\r\n]+/g, " ").replace(/[\\\u0060*_{}[\]()#+\-.!<>|~$]/g, "\\$&");
  const names = new Map(block.steps.map((step, index) => [step.id, literal(numberedFlowStepName(step, flowStepName(step, index)))]));
  return [
    "**" + literal(block.title.trim() || "流程块") + "**",
    ...stepsInLayoutOrder(block).map(step => ["**" + names.get(step.id) + "**", step.text].filter(Boolean).join("\n\n")),
    block.edges.map(edge => "- " + names.get(edge.source) + " → " + names.get(edge.target) + (edge.label ? " · " + literal(edge.label) : "")).join("\n"),
  ].filter(Boolean).join("\n\n");
}
