import { clampFlowPort, type FlowPort } from "../domain/researchFlow.ts";
import { snappedFlowPort, type FlowPoint, type FlowRect } from "./researchFlowWires.ts";

export type FlowAlignmentAxis = "x" | "y";
export type FlowAlignmentGuide = {
  kind: "edge" | "center" | "equal-width" | "equal-height" | "split" | "equal-split" | "port" | "port-tick";
  axis: FlowAlignmentAxis;
  at: number;
  from: number;
  to: number;
  cards?: [string, string];
};
export type FlowSnapTarget = { at: number; guide: FlowAlignmentGuide };

export const flowPortTicks = [0.25, 0.5, 0.75] as const;

const sides = { x: ["left", "right"], y: ["top", "bottom"] } as const;
export const crossFlowAxis = (axis: FlowAlignmentAxis): FlowAlignmentAxis => axis === "x" ? "y" : "x";
export const flowAxisSpan = (rect: FlowRect, axis: FlowAlignmentAxis): [number, number] => {
  const [first, last] = sides[axis];
  return [rect[first], rect[last]];
};
export const flowPortAxis = (side: FlowPort): FlowAlignmentAxis => side === "left" || side === "right" ? "y" : "x";

export function nearestFlowSnap<T extends { at: number }>(at: number, candidates: readonly T[],
  reachable: (at: number) => boolean = () => true, tolerance = 8): T | undefined {
  let closest: T | undefined;
  let distance = tolerance;
  for (const candidate of candidates) {
    const gap = Math.abs(at - candidate.at);
    if (gap > distance || (closest && gap === distance) || !reachable(candidate.at)) continue;
    closest = candidate;
    distance = gap;
  }
  return closest;
}

export function cardAlignmentTargets(rect: FlowRect, side: FlowPort, neighbors: ReadonlyMap<string, FlowRect>, id: string): FlowSnapTarget[] {
  const across = flowPortAxis(side);
  const axis = crossFlowAxis(across);
  const [start, end] = flowAxisSpan(rect, axis);
  const [from, to] = flowAxisSpan(rect, across);
  const leading = side === "left" || side === "top";
  const fixed = leading ? end : start;
  const targets: FlowSnapTarget[] = [];
  for (const [peer, bounds] of neighbors) {
    if (peer === id) continue;
    const [peerStart, peerEnd] = flowAxisSpan(bounds, axis);
    const [peerFrom, peerTo] = flowAxisSpan(bounds, across);
    if (peerEnd <= start || peerStart >= end || (peerFrom < to && peerTo > from)) continue;
    const guide = { axis, from: (from + to) / 2, to: (peerFrom + peerTo) / 2, cards: [id, peer] as [string, string] };
    const edge = leading ? peerStart : peerEnd;
    const center = (peerStart + peerEnd) / 2;
    const sameSize = fixed + (leading ? -1 : 1) * (peerEnd - peerStart);
    targets.push(
      { at: sameSize, guide: { ...guide, kind: axis === "x" ? "equal-width" : "equal-height", at: sameSize } },
      { at: edge, guide: { ...guide, kind: "edge", at: edge } },
      { at: 2 * center - fixed, guide: { ...guide, kind: "center", at: center } },
    );
  }
  return targets;
}

export function flowPortAlignment(rect: FlowRect, side: FlowPort, at: number, peers: readonly { point: FlowPoint }[]) {
  const along = flowPortAxis(side);
  const across = crossFlowAxis(along);
  const [start, end] = flowAxisSpan(rect, along);
  const length = end - start;
  const outward = side === "top" || side === "left" ? -1 : 1;
  const candidates: { at: number; tick?: number; guide: FlowAlignmentGuide }[] = peers.flatMap(({ point }) =>
    (point[across] - rect[side]) * outward > 0
      ? [{ at: point[along], guide: { kind: "port", axis: along, at: point[along], from: rect[side], to: point[across] } }]
      : []);
  for (const tick of flowPortTicks) {
    const position = start + tick * length;
    candidates.push({ at: position, tick,
      guide: { kind: "port-tick", axis: along, at: position, from: rect[side] - 8, to: rect[side] + 8 } });
  }
  const snap = nearestFlowSnap(at, candidates, at => {
    const ratio = (at - start) / length;
    return clampFlowPort(ratio) === ratio;
  }, 9);
  const position = snap ? (snap.at - start) / length : snappedFlowPort(at - start, length);
  return { position, tick: snap?.tick, guide: snap?.guide };
}
