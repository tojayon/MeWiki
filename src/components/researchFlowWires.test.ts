import { expect, it } from "vitest";
import type { ResearchFlowEdge } from "../domain/researchFlow.ts";
import { flowAnchor, flowWires, planFlowWireDrag, positionFlowWire, straightenFlowWire } from "./researchFlowWires.ts";

const cards = new Map([
  ["a", { left: 22, right: 172, top: 22, bottom: 142 }],
  ["b", { left: 250, right: 400, top: 22, bottom: 142 }],
  ["c", { left: 478, right: 628, top: 22, bottom: 142 }],
]);
const forward: ResearchFlowEdge = { id: "forward", source: "a", sourcePort: "right", target: "c", targetPort: "left", label: "" };

it("connects vertically aligned cards with one straight segment by default", () => {
  const aligned = new Map([
    ["a", { left: 32, right: 555, top: 19, bottom: 344 }],
    ["b", { left: 32, right: 555, top: 424, bottom: 505 }],
  ]);
  const [wire] = flowWires([{ ...forward, sourcePort: "bottom", target: "b", targetPort: "top" }], aligned);
  expect(wire.points).toEqual([{ x: 293.5, y: 344 }, { x: 293.5, y: 424 }]);
  const [custom] = flowWires([{ ...forward, sourcePort: "bottom", target: "b", targetPort: "top" }], aligned,
    new Map([["a", { bottom: 0.25 }], ["b", { top: 0.25 }]]));
  expect(custom.points).toEqual([{ x: 162.75, y: 344 }, { x: 162.75, y: 424 }]);
});

it("keeps opposite ports straight when layout rounding differs by a fraction of a pixel", () => {
  const edge = { ...forward, target: "b" };
  const [wire] = flowWires([edge], cards, new Map([["a", { right: 0.50003 }]]));
  expect(wire.points).toHaveLength(2);
  expect(wire.points[0].y).toBe(wire.points[1].y);
});

it("uses two bends between offset bottom and top ports in an open row gap", () => {
  const layout = new Map([
    ["a", { left: 32, right: 555, top: 19, bottom: 344 }],
    ["b", { left: 32, right: 260, top: 424, bottom: 505 }],
    ["c", { left: 328, right: 555, top: 424, bottom: 505 }],
  ]);
  const edge = { ...forward, sourcePort: "bottom", target: "b", targetPort: "top" } as const;
  const [wire] = flowWires([edge], layout);
  expect(wire.points).toEqual([
    { x: 293.5, y: 344 }, { x: 293.5, y: 384 }, { x: 146, y: 384 }, { x: 146, y: 424 },
  ]);
});

it("uses a single bend when the requested ports face into the same open corner", () => {
  const layout = new Map([
    ["a", { left: 22, right: 172, top: 22, bottom: 142 }],
    ["b", { left: 262, right: 422, top: 222, bottom: 342 }],
  ]);
  const [wire] = flowWires([{ ...forward, target: "b", targetPort: "top" }], layout);
  expect(wire.points).toHaveLength(3);
});

it("finds a two-bend corridor off-center when the usual turn points are blocked", () => {
  const layout = new Map([
    ["a", { left: 20, right: 160, top: 20, bottom: 100 }],
    ["b", { left: 320, right: 460, top: 300, bottom: 380 }],
    ["top", { left: 180, right: 280, top: 103, bottom: 128 }],
    ["middle", { left: 180, right: 280, top: 184, bottom: 214 }],
    ["bottom", { left: 180, right: 280, top: 266, bottom: 292 }],
  ]);
  const [wire] = flowWires([{ ...forward, sourcePort: "bottom", target: "b", targetPort: "top" }], layout);
  expect(wire.points).toHaveLength(4);
  expect(wire.points[1].y).toBe(wire.points[2].y);
});

it("routes past an intervening card and ends on the requested border", () => {
  const [wire] = flowWires([forward], cards);
  expect(wire.points[0]).toEqual(flowAnchor(cards.get("a")!, "right"));
  expect(wire.points.at(-1)).toEqual(flowAnchor(cards.get("c")!, "left"));
  expect(wire.points.some(point => point.y < 22 || point.y > 142)).toBe(true);
  const b = cards.get("b")!;
  for (let i = 1; i < wire.points.length; i++) {
    const first = wire.points[i - 1], last = wire.points[i];
    if (first.y === last.y && first.y > b.top && first.y < b.bottom)
      expect(Math.max(first.x, last.x) <= b.left || Math.min(first.x, last.x) >= b.right).toBe(true);
    if (first.x === last.x && first.x > b.left && first.x < b.right)
      expect(Math.max(first.y, last.y) <= b.top || Math.min(first.y, last.y) >= b.bottom).toBe(true);
  }
});

it("moves the span between same-side ports and positions the label relative to the new route", () => {
  const edge = { ...forward, sourcePort: "top", target: "b", targetPort: "top" } as const;
  const [original] = flowWires([edge], cards);
  const [adjusted] = flowWires([{ ...edge, routeShift: { segment: 1, axis: "horizontal", offset: -38 },
    labelOffset: { x: 24, y: 8 } }], cards);
  expect(adjusted.points).toEqual([
    original.points[0], { x: original.points[1].x, y: original.points[1].y - 38 },
    { x: original.points[2].x, y: original.points[2].y - 38 }, original.points[3],
  ]);
  expect(adjusted.label).toEqual({ x: original.label.x + 24, y: original.label.y - 38 + 8 });

  const [blocked] = flowWires([{ ...edge, routeShift: { segment: 1, axis: "horizontal", offset: 50 } }], cards);
  expect(blocked.points).toEqual(original.points);
});

it("moves an initially straight connection while keeping both ports and avoiding cards", () => {
  const edge = { ...forward, target: "b", routeShift: { segment: 0, axis: "horizontal", offset: -30 } } as const;
  const [wire] = flowWires([edge], cards);
  expect(wire.points[0]).toEqual(flowAnchor(cards.get("a")!, "right"));
  expect(wire.points.at(-1)).toEqual(flowAnchor(cards.get("b")!, "left"));
  expect(wire.points[2].y).toBe(wire.points[0].y - 30);
  expect(wire.points[3].y).toBe(wire.points[2].y);
});

it("moves a vertical span sideways within the available document width", () => {
  const layout = new Map([
    ["a", { left: 22, right: 172, top: 22, bottom: 142 }],
    ["b", { left: 22, right: 172, top: 222, bottom: 342 }],
  ]);
  const edge = { ...forward, sourcePort: "left", target: "b", targetPort: "left" } as const;
  const [wire] = flowWires([{ ...edge, routeShift: { segment: 1, axis: "vertical", offset: -40 } }], layout, undefined, 250);
  expect(wire.points).toEqual([{ x: 22, y: 82 }, { x: 4, y: 82 }, { x: 4, y: 282 }, { x: 22, y: 282 }]);
  const [unmatched] = flowWires([{ ...edge, routeShift: { segment: 1, axis: "horizontal", offset: -40 } }], layout);
  expect(unmatched.path).toBe(flowWires([edge], layout)[0].path);
});

it("keeps other segments draggable and replays consecutive moves on the same wire", () => {
  const edge = { ...forward, sourcePort: "top", target: "b", targetPort: "top" } as const;
  const routeShift = { segment: 1, axis: "horizontal", offset: -38 } as const;
  const [first] = flowWires([{ ...edge, routeShift }], cards);
  expect(first.segments.map(segment => segment.index)).toEqual([0, 1, 2]);
  const routeShifts = [routeShift, { segment: 0, axis: "vertical", offset: -24 }] as const;
  const [second] = flowWires([{ ...edge, routeShifts: [...routeShifts] }], cards);
  expect(second.appliedShifts).toBe(2);
  expect(second.points[0]).toEqual(first.points[0]);
  expect(second.points.at(-1)).toEqual(first.points.at(-1));
  expect(second.points[2].x).toBe(first.points[0].x - 24);
  expect(second.points[3].y).toBe(first.points[1].y);
});

it("lets short segments move while keeping the port and adjacent span connected", () => {
  const base = { points: [{ x: 70, y: 20 }, { x: 70, y: 14 }, { x: 150, y: 14 }], cards: [], width: 200 };
  const wire = positionFlowWire(base, { ...forward, routeShifts: [{ segment: 0, axis: "vertical", offset: 8 }] });
  expect(wire.points).toEqual([{ x: 70, y: 20 }, { x: 70, y: 18 }, { x: 78, y: 18 }, { x: 78, y: 14 }, { x: 150, y: 14 }]);
  expect(wire.segments.map(segment => segment.index)).toEqual([0, 1, 2, 3]);
});

it("snaps a dragged dogleg flat and removes the intermediate points after replay", () => {
  const base = { points: [{ x: 25, y: 60.25 }, { x: 180, y: 60.25 }], cards: [], width: 200 };
  const edge = { ...forward, routeShifts: [{ segment: 0, axis: "horizontal", offset: -24 }] } as const;
  const bent = positionFlowWire(base, edge);
  const shift = planFlowWireDrag(bent, 2, 21);
  expect(shift).toMatchObject({ alignTo: "previous" });
  const flat = positionFlowWire(base, { ...edge, routeShifts: [...edge.routeShifts, shift!] });
  expect(flat.points).toEqual(base.points);
  expect(flat.segments).toHaveLength(1);
  expect(straightenFlowWire(bent)).toEqual([shift]);
});

it("folds collinear reversals but keeps the required approach to a port", () => {
  const pointingBack = { points: [
    { x: 10, y: 30 }, { x: 45, y: 30 }, { x: 45, y: 50 }, { x: 35, y: 50 }, { x: 35, y: 30 }, { x: 100, y: 30 },
  ], cards: [], width: 120 };
  const routeShifts = straightenFlowWire(positionFlowWire(pointingBack, forward));
  expect(positionFlowWire(pointingBack, { ...forward, routeShifts }).points).toEqual([pointingBack.points[0], pointingBack.points.at(-1)]);
  const [sameSide] = flowWires([{ ...forward, sourcePort: "top", target: "b", targetPort: "top" }], cards);
  expect(planFlowWireDrag(sameSide, 1, 12)).toBeUndefined();
});

it("keeps a detour when straightening would cross a card", () => {
  const points = [{ x: 10, y: 50 }, { x: 30, y: 50 }, { x: 30, y: 25 }, { x: 90, y: 25 }, { x: 90, y: 50 }, { x: 110, y: 50 }];
  const base = { points, cards: [{ left: 40, right: 80, top: 40, bottom: 65 }], width: 120 };
  const wire = positionFlowWire(base, forward);
  expect(straightenFlowWire(wire)).toEqual([]);
  expect(positionFlowWire(base, { ...forward, routeShifts: [{ segment: 2, axis: "horizontal", offset: 25, alignTo: "previous" }] }).points).toEqual(points);
});

it("keeps reciprocal arrows distinguishable when they share the same pair of ports", () => {
  const edges: ResearchFlowEdge[] = [
    { ...forward, target: "b", label: "通过" },
    { id: "back", source: "b", sourcePort: "left", target: "a", targetPort: "right", label: "退回" },
  ];
  const [outbound, inbound] = flowWires(edges, cards);
  expect(Math.abs(outbound.label.y - inbound.label.y)).toBeGreaterThan(20);
  expect(outbound.path).not.toEqual(inbound.path);
});
