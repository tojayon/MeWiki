import { clampFlowPort, flowRouteShifts, flowWireAlignmentSides, flowWireOffsetLimit, flowWireSegmentLimit, type FlowPort, type FlowPortPositions, type FlowRouteShift, type FlowWireAlignmentSide, type ResearchFlowEdge } from "../domain/researchFlow.ts";

export interface FlowPoint { x: number; y: number }
export interface FlowRect { left: number; right: number; top: number; bottom: number }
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

function simplify(points: FlowPoint[], removeReversals = false): FlowPoint[] {
  const result: FlowPoint[] = [];
  for (const point of points) {
    if (result.length && !distance(result.at(-1)!, point)) continue;
    while (result.length >= 2) {
      const previous = result.at(-1)!, before = result.at(-2)!;
      const axis = before.x === previous.x && previous.x === point.x ? "y"
        : before.y === previous.y && previous.y === point.y ? "x" : undefined;
      if (!axis || (!removeReversals && (previous[axis] - before[axis]) * (point[axis] - previous[axis]) < 0)) break;
      result.pop();
    }
    if (!result.length || distance(result.at(-1)!, point)) result.push(point);
  }
  return result;
}

type FlowWireSegment = { index: number; axis: Axis; start: FlowPoint; end: FlowPoint };
type FlowWireBase = { points: FlowPoint[]; cards: FlowRect[]; width: number };
const nearest = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

const segmentAcross = (axis: Axis) => axis === "horizontal" ? "y" : "x";
const wireDirection = (a: FlowPoint, b: FlowPoint) => Math.sign(b.x - a.x) || Math.sign(b.y - a.y) * 2;
const preservesPortDirections = (points: FlowPoint[], candidate: FlowPoint[]) => candidate.length > 1 &&
  wireDirection(candidate[0], candidate[1]) === wireDirection(points[0], points[1]) &&
  wireDirection(candidate.at(-2)!, candidate.at(-1)!) === wireDirection(points.at(-2)!, points.at(-1)!);
const wireVerticalBounds = ({ points }: FlowWireBase): [number, number] => [
  Math.min(...points.map(point => point.y)) - flowWireOffsetLimit,
  Math.max(...points.map(point => point.y)) + flowWireOffsetLimit,
];

function alignmentPosition(points: FlowPoint[], segment: number, axis: Axis, side: FlowWireAlignmentSide) {
  const peer = segment + (side === "previous" ? -2 : 2);
  const start = points[peer], end = points[peer + 1];
  if (!start || !end || axisOf(start, end) !== axis) return undefined;
  const across = segmentAcross(axis);
  const delta = start[across] - points[segment][across];
  return delta && Math.abs(delta) <= flowWireOffsetLimit ? start[across] : undefined;
}

function moveSegment(base: FlowWireBase, points: FlowPoint[], shift: FlowRouteShift, verticalBounds: [number, number]) {
  const { cards, width } = base;
  const { segment, axis, alignTo } = shift;
  const start = points[segment], end = points[segment + 1];
  if (!start || !end || axisOf(start, end) !== axis) return;
  const along = axis === "horizontal" ? "x" : "y";
  const across = segmentAcross(axis);
  const length = end[along] - start[along];
  const requested = alignTo ? alignmentPosition(points, segment, axis, alignTo) : start[across] + shift.offset;
  if (!length || requested === undefined) return;
  const position = across === "x"
    ? (Number.isFinite(width) ? nearest(requested, 4, width - 4) : requested)
    : nearest(requested, ...verticalBounds);
  if (position === start[across] || (alignTo && position !== requested)) return;
  const stub = Math.sign(length) * Math.min(16, Math.abs(length) / 3);
  // Keep port stubs and existing collinear reversals orthogonal when a segment moves sideways.
  const keepStart = segment === 0 || axisOf(points[segment - 1], start) === axis;
  const keepEnd = segment === points.length - 2 || axisOf(end, points[segment + 2]) === axis;
  const a = keepStart ? { ...start, [along]: start[along] + stub } : start;
  const b = keepEnd ? { ...end, [along]: end[along] - stub } : end;
  const from = { ...a, [across]: position };
  const to = { ...b, [across]: position };
  const next = [
    ...points.slice(0, segment), ...(keepStart ? [start, a] : []), from, to,
    ...(keepEnd ? [b, end] : []), ...points.slice(segment + 2),
  ];
  let cleaned = simplify(next);
  if (alignTo) {
    const folded = simplify(cleaned, true);
    if (preservesPortDirections(points, folded)) cleaned = folded;
    if (cleaned.length >= points.length || !preservesPortDirections(points, cleaned)) return;
  }
  if (!cleaned.slice(1).every((point, index) => segmentClear(cleaned[index], point, cards))) return;
  return { points: cleaned, offset: Math.round(position - start[across]) };
}

export function positionFlowWire(base: FlowWireBase, edge: ResearchFlowEdge) {
  let points = base.points;
  let appliedShifts = 0;
  const verticalBounds = wireVerticalBounds(base);
  for (const shift of flowRouteShifts(edge)) {
    // Later moves address the result of this one, so stop if layout changes invalidate an earlier move.
    const moved = moveSegment(base, points, shift, verticalBounds);
    if (!moved) break;
    points = moved.points;
    appliedShifts++;
  }
  const path = points.map(({ x, y }, i) => (i ? "L" : "M") + x + " " + y).join(" ");
  const length = points.slice(1).reduce((sum, point, i) => sum + distance(points[i], point), 0);
  let remaining = length / 2;
  let center = points[0];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const size = distance(a, b);
    if (remaining <= size) {
      center = { x: a.x + (b.x - a.x) * remaining / size, y: a.y + (b.y - a.y) * remaining / size };
      break;
    }
    remaining -= size;
  }
  const label = { x: center.x + (edge.labelOffset?.x ?? 0), y: center.y + (edge.labelOffset?.y ?? 0) };
  const segments: FlowWireSegment[] = points.slice(1).map((end, index) => ({ index, axis: axisOf(points[index], end), start: points[index], end }));
  return { edge, base, path, points, label, segments, appliedShifts };
}

type PositionedFlowWire = ReturnType<typeof positionFlowWire>;

function alignmentCandidates(points: FlowPoint[], segment: number): { shift: FlowRouteShift; delta: number }[] {
  const axis = axisOf(points[segment], points[segment + 1]);
  return flowWireAlignmentSides.flatMap(alignTo => {
    const position = alignmentPosition(points, segment, axis, alignTo);
    if (position === undefined) return [];
    const delta = position - points[segment][segmentAcross(axis)];
    return [{ shift: { segment, axis, offset: Math.round(delta), alignTo }, delta }];
  });
}

export function planFlowWireDrag(wire: PositionedFlowWire, segment: number, offset: number): FlowRouteShift | undefined {
  const { base, points } = wire;
  if (!offset || segment >= points.length - 1) return;
  const bounds = wireVerticalBounds(base);
  const snaps = alignmentCandidates(points, segment)
    .filter(({ delta }) => Math.sign(delta) === Math.sign(offset) && Math.abs(delta - offset) <= 6)
    .sort((first, second) => Math.abs(first.delta - offset) - Math.abs(second.delta - offset));
  for (const { shift } of snaps) if (moveSegment(base, points, shift, bounds)) return shift;
  const shift = { segment, axis: axisOf(points[segment], points[segment + 1]), offset };
  const moved = moveSegment(base, points, shift, bounds);
  if (moved?.offset && preservesPortDirections(points, moved.points)) return { ...shift, offset: moved.offset };
}

export function straightenFlowWire(wire: PositionedFlowWire): FlowRouteShift[] {
  const { base } = wire;
  const bounds = wireVerticalBounds(base);
  const shifts: FlowRouteShift[] = [];
  let points = wire.points;
  while (wire.appliedShifts + shifts.length < flowWireSegmentLimit) {
    const candidates = points.slice(1).flatMap((_, segment) => alignmentCandidates(points, segment))
      .sort((first, second) => Math.abs(first.delta) - Math.abs(second.delta));
    let next: FlowPoint[] | undefined;
    for (const { shift } of candidates) {
      const moved = moveSegment(base, points, shift, bounds);
      if (!moved) continue;
      next = moved.points;
      shifts.push(shift);
      break;
    }
    if (!next) break;
    points = next;
  }
  return shifts;
}

export function flowWires(edges: ResearchFlowEdge[], rectangles: ReadonlyMap<string, FlowRect>, ports?: ReadonlyMap<string, FlowPortPositions>, width = Infinity) {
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
    const [sourceX, sourceY] = outward[edge.sourcePort];
    const [targetX, targetY] = outward[edge.targetPort];
    // Switching layouts can introduce a tiny rounding difference at otherwise aligned ports.
    if (sourceX === -targetX && sourceY === -targetY) {
      const axis = sourceX ? "y" : "x";
      if (Math.abs(start[axis] - end[axis]) < 0.05) end[axis] = start[axis];
    }
    const clearance = 12 + (index % 3) * 4;
    const obstacles = cards.map(rect => ({
      left: rect.left - clearance, right: rect.right + clearance, top: rect.top - clearance, bottom: rect.bottom + clearance,
    }));
    const exit = offset(start, edge.sourcePort, clearance);
    const entry = offset(end, edge.targetPort, clearance);
    const points = route(start, exit, entry, end, obstacles);
    if (!points) return [];
    return [positionFlowWire({ points, cards, width }, edge)];
  });
}
