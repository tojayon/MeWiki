import { expect, it } from "vitest";
import { cardAlignmentTargets, flowPortAlignment, nearestFlowSnap } from "./researchFlowAlignment.ts";

const card = { left: 20, right: 160, top: 22, bottom: 132 };
const beside = { left: 240, right: 400, top: 34, bottom: 148 };

it("snaps the moving edge to a peer's edge, center or size", () => {
  const targets = cardAlignmentTargets(card, "bottom", new Map([["a", card], ["b", beside]]), "a");
  expect(nearestFlowSnap(145, targets)?.guide).toMatchObject({ kind: "edge", at: 148, cards: ["a", "b"] });
  expect(nearestFlowSnap(157, targets)?.guide).toMatchObject({ kind: "center", at: 91 });
  expect(nearestFlowSnap(137, targets)?.guide).toMatchObject({ kind: "equal-height" });
  expect(nearestFlowSnap(175, targets)).toBeUndefined();
});

it("only selects reachable guides and avoids unrelated cards outside the row or column", () => {
  const diagonal = { ...beside, top: 300, bottom: 500 };
  const targets = cardAlignmentTargets(card, "bottom", new Map([["b", beside], ["c", diagonal]]), "a");
  expect(nearestFlowSnap(143, targets, position => position <= 140)?.at).toBe(136);
  expect(nearestFlowSnap(350, targets)).toBeUndefined();
});

it("gives a linked port priority when it coincides with an edge tick", () => {
  expect(flowPortAlignment(card, "bottom", 93, [{ point: { x: 90, y: 220 } }])).toMatchObject({
    position: 0.5, guide: { kind: "port", at: 90, to: 220 },
  });
  expect(flowPortAlignment(card, "bottom", 52, [])).toMatchObject({ position: 0.25, tick: 0.25 });
});
