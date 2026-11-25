import { expect, it } from "vitest";
import type { ResearchFlowEdge } from "../domain/researchFlow.ts";
import { flowAnchor, flowWires } from "./researchFlowWires.ts";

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

it("keeps reciprocal arrows distinguishable when they share the same pair of ports", () => {
  const edges: ResearchFlowEdge[] = [
    { ...forward, target: "b", label: "通过" },
    { id: "back", source: "b", sourcePort: "left", target: "a", targetPort: "right", label: "退回" },
  ];
  const [outbound, inbound] = flowWires(edges, cards);
  expect(Math.abs(outbound.label.y - inbound.label.y)).toBeGreaterThan(20);
  expect(outbound.path).not.toEqual(inbound.path);
});
