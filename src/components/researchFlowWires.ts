import { clampFlowPort, type FlowPort, type FlowPortPositions, type ResearchFlowEdge } from "../domain/researchFlow.ts";

export interface FlowPoint { x: number; y: number }
export interface FlowRect { left: number; right: number; top: number; bottom: number }
export type FlowEndpoint = { stepId: string; port: FlowPort };
const outward = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] } as const;
const offset = (point: FlowPoint, port: FlowPort, distance: number): FlowPoint => {
  const [x, y] = outward[port];
  return { x: point.x + x * distance, y: point.y + y * distance };
};

export function flowAnchor(rect: FlowRect, port: FlowPort, position = 0.5, lane = 0): FlowPoint {
  const [x, y] = outward[port];
  return {
    x: x < 0 ? rect.left : x > 0 ? rect.right : rect.left + Math.min(rect.right - rect.left, Math.max(0, (rect.right - rect.left) * position + lane)),
    y: y < 0 ? rect.top : y > 0 ? rect.bottom : rect.top + Math.min(rect.bottom - rect.top, Math.max(0, (rect.bottom - rect.top) * position + lane)),
  };
}

export function snappedFlowPort(distance: number, length: number): number {
  const ratio = clampFlowPort(distance / Math.max(1, length));
  const snap = [0.25, 0.5, 0.75].find(point => Math.abs(point * length - distance) <= 9);
  return snap ?? Math.round(ratio * 1000) / 1000;
}

function segmentClear(a: FlowPoint, b: FlowPoint, rectangles: FlowRect[]) {
  if (a.y === b.y) return !rectangles.some(rect => a.y > rect.top && a.y < rect.bottom && Math.max(a.x, b.x) > rect.left && Math.min(a.x, b.x) < rect.right);
  return !rectangles.some(rect => a.x > rect.left && a.x < rect.right && Math.max(a.y, b.y) > rect.top && Math.min(a.y, b.y) < rect.bottom);
}

const distance = (a: FlowPoint, b: FlowPoint) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

type Axis = "horizontal" | "vertical";
type Visit = { cell: number; axis: Axis; bends: number; length: number };
const axisOf = (a: FlowPoint, b: FlowPoint): Axis => a.y === b.y ? "horizontal" : "vertical";
const compareVisits = (a: Visit, b: Visit) => a.bends - b.bends || a.length - b.length;

function routeQueue() {
  const heap: Visit[] = [];
  return {
    add(visit: Visit) {
      let slot = heap.length;
      heap.push(visit);
      while (slot > 0) {
        const parent = Math.floor((slot - 1) / 2);
        if (compareVisits(heap[parent], visit) <= 0) break;
        heap[slot] = heap[parent];
        slot = parent;
      }
      heap[slot] = visit;
    },
    take(): Visit | undefined {
      const first = heap[0];
      const tail = heap.pop();
      if (!tail || !heap.length) return first;
      let slot = 0;
      while (slot * 2 + 1 < heap.length) {
        let child = slot * 2 + 1;
        if (child + 1 < heap.length && compareVisits(heap[child + 1], heap[child]) < 0) child++;
        if (compareVisits(tail, heap[child]) <= 0) break;
        heap[slot] = heap[child];
        slot = child;
      }
      heap[slot] = tail;
      return first;
    },
  };
}

function corridorPath(start: FlowPoint, exit: FlowPoint, entry: FlowPoint, end: FlowPoint, obstacles: FlowRect[]): FlowPoint[] | null {
  const ordered = (values: number[]) => [...new Set(values)].sort((a, b) => a - b);
  const xs = ordered([exit.x, entry.x, ...obstacles.flatMap(rect => [rect.left, rect.right])]);
  const ys = ordered([exit.y, entry.y, ...obstacles.flatMap(rect => [rect.top, rect.bottom])]);
  const width = xs.length;
  const point = (cell: number): FlowPoint => ({ x: xs[cell % width], y: ys[Math.floor(cell / width)] });
  const cellOf = (p: FlowPoint) => ys.indexOf(p.y) * width + xs.indexOf(p.x);
  const target = cellOf(entry);
  const origin = cellOf(exit);
  const targetAxis = axisOf(entry, end);
  const key = (visit: Visit) => visit.cell * 2 + (visit.axis === "vertical" ? 1 : 0);
  const first: Visit = { cell: origin, axis: axisOf(start, exit), bends: 0, length: 0 };
  const queue = routeQueue();
  const best = new Map([[key(first), first]]);
  const previous = new Map<Visit, Visit>();
  queue.add(first);
  let finish: Visit | undefined;
  let finishCost: Visit | undefined;
  for (let current = queue.take(); current; current = queue.take()) {
    if (best.get(key(current)) !== current) continue;
    if (finishCost && compareVisits(current, finishCost) >= 0) break;
    if (current.cell === target) {
      const cost = { ...current, bends: current.bends + Number(current.axis !== targetAxis) };
      if (!finishCost || compareVisits(cost, finishCost) < 0) {
        finish = current;
        finishCost = cost;
      }
      continue;
    }
    const x = current.cell % width;
    const y = Math.floor(current.cell / width);
    const neighbors = [
      ...(x > 0 ? [current.cell - 1] : []), ...(x + 1 < width ? [current.cell + 1] : []),
      ...(y > 0 ? [current.cell - width] : []), ...(y + 1 < ys.length ? [current.cell + width] : []),
    ];
    const here = point(current.cell);
    for (const cell of neighbors) {
      const there = point(cell);
      const axis = axisOf(here, there);
      const next = { cell, axis, bends: current.bends + Number(axis !== current.axis), length: current.length + distance(here, there) };
      const prior = best.get(key(next));
      if ((prior && compareVisits(prior, next) <= 0) || !segmentClear(here, there, obstacles)) continue;
      best.set(key(next), next);
      previous.set(next, current);
      queue.add(next);
    }
  }
  if (!finish) return null;
  const points = [end];
  for (let visit: Visit | undefined = finish; visit; visit = previous.get(visit)) points.push(point(visit.cell));
  points.push(start);
  return simplify(points.reverse());
}

function route(start: FlowPoint, exit: FlowPoint, entry: FlowPoint, end: FlowPoint, obstacles: FlowRect[]) {
  const x = (exit.x + entry.x) / 2;
  const y = (exit.y + entry.y) / 2;
  const candidates = [
    [exit, { x, y: exit.y }, { x, y: entry.y }, entry],
    [exit, { x: exit.x, y }, { x: entry.x, y }, entry],
    [exit, { x: exit.x, y: entry.y }, entry],
    [exit, { x: entry.x, y: exit.y }, entry],
  ];
  // Compare the whole route, including the short segments perpendicular to each port.
  const simple = candidates
    .filter(path => path.slice(1).every((p, i) => segmentClear(path[i], p, obstacles)))
    .map(path => simplify([start, ...path, end]))
    .sort((a, b) => a.length - b.length)[0];
  if (simple && simple.length <= 4) return simple;
  return corridorPath(start, exit, entry, end, obstacles) ?? simple;
}

function simplify(points: FlowPoint[]): FlowPoint[] {
  const result: FlowPoint[] = [];
  for (const point of points) {
    const previous = result.at(-1);
    if (previous && !distance(previous, point)) continue;
    const before = result.at(-2);
    if (previous && before && ((before.x === previous.x && previous.x === point.x) || (before.y === previous.y && previous.y === point.y))
        && distance(before, previous) + distance(previous, point) === distance(before, point)) result.pop();
    result.push(point);
  }
  return result;
}

export function flowWires(edges: ResearchFlowEdge[], rectangles: ReadonlyMap<string, FlowRect>, ports?: ReadonlyMap<string, FlowPortPositions>) {
  const cards = [...rectangles.values()];
  const ends = (edge: ResearchFlowEdge, reverse = false) => JSON.stringify(reverse
    ? [edge.target, edge.targetPort, edge.source, edge.sourcePort]
    : [edge.source, edge.sourcePort, edge.target, edge.targetPort]);
  const pairs = new Set(edges.map(edge => ends(edge)));
  return edges.flatMap((edge, index) => {
    const source = rectangles.get(edge.source);
    const target = rectangles.get(edge.target);
    if (!source || !target) return [];
    const lane = pairs.has(ends(edge, true)) ? (ends(edge) < ends(edge, true) ? -12 : 12) : 0;
    const start = flowAnchor(source, edge.sourcePort, ports?.get(edge.source)?.[edge.sourcePort], lane);
    const end = flowAnchor(target, edge.targetPort, ports?.get(edge.target)?.[edge.targetPort], lane);
    const clearance = 12 + (index % 3) * 4;
    const obstacles = cards.map(rect => ({
      left: rect.left - clearance, right: rect.right + clearance, top: rect.top - clearance, bottom: rect.bottom + clearance,
    }));
    const exit = offset(start, edge.sourcePort, clearance);
    const entry = offset(end, edge.targetPort, clearance);
    const points = route(start, exit, entry, end, obstacles);
    if (!points) return [];
    const path = points.map(({ x, y }, i) => (i ? "L" : "M") + x + " " + y).join(" ");
    const length = points.slice(1).reduce((sum, point, i) => sum + distance(points[i], point), 0);
    let remaining = length / 2;
    let label = start;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const size = distance(a, b);
      if (remaining <= size) {
        label = { x: a.x + (b.x - a.x) * remaining / size, y: a.y + (b.y - a.y) * remaining / size };
        break;
      }
      remaining -= size;
    }
    return [{ edge, path, points, label }];
  });
}
