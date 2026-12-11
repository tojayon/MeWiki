import { describe, expect, it } from "vitest";
import { cloneResearchBlock } from "./researchBlockCopy.ts";

describe("cloneResearchBlock", () => {
  it("assigns new block and tab IDs while preserving nested content", () => {
    const source = {
      id: "tabs", type: "examples" as const, title: "例子", tabs: [
        { id: "tab-a", title: "甲", blocks: [{ id: "paragraph", type: "paragraph" as const, text: "完整内容" }] },
      ],
    };
    const copy = cloneResearchBlock(source);
    expect(copy).toMatchObject({ title: "例子", tabs: [{ title: "甲", blocks: [{ text: "完整内容" }] }] });
    expect(copy.id).not.toBe(source.id);
    if (copy.type !== "examples") throw new Error("Expected a tabs block");
    expect(copy.tabs[0].id).not.toBe("tab-a");
    expect(copy.tabs[0].blocks[0].id).not.toBe("paragraph");
    if (source.tabs[0].blocks[0].type !== "paragraph" || copy.tabs[0].blocks[0].type !== "paragraph") throw new Error("Expected paragraph blocks");
    copy.tabs[0].blocks[0].text = "副本修改";
    expect(source.tabs[0].blocks[0].text).toBe("完整内容");
  });

  it("rewrites flow step IDs in both layout and connections", () => {
    const source = {
      id: "flow", type: "flow" as const, title: "流程", steps: [
        { id: "first", title: "开始", text: "A" }, { id: "last", title: "结束", text: "B" },
      ], layout: [{ direction: "columns" as const, ratio: 0.65 }, { stepId: "first" }, { stepId: "last" }],
      edges: [{ id: "edge", source: "first", sourcePort: "right" as const, target: "last", targetPort: "left" as const, label: "继续" }],
    };
    const copy = cloneResearchBlock(source);
    expect(copy.id).not.toBe(source.id);
    if (copy.type !== "flow") throw new Error("Expected a flow block");
    expect(copy.steps.map(step => step.id)).not.toEqual(["first", "last"]);
    expect(copy.layout).toEqual([{ direction: "columns", ratio: 0.65 }, { stepId: copy.steps[0].id }, { stepId: copy.steps[1].id }]);
    expect(copy.edges[0]).toMatchObject({ source: copy.steps[0].id, target: copy.steps[1].id, label: "继续" });
    expect(copy.edges[0].id).not.toBe("edge");
  });
});
