import { describe, expect, it } from "vitest";
import { convertResearchBlockType, createResearchContentBlock, createResearchNote, parseResearchMarkdown, normalizeResearchBlock, serializeResearchMarkdown } from "./researchNotebook.ts";
import { createNotebookFixture } from "./testUtils/notebook.ts";
import { createResearchLibraryFile, parseResearchLibraryFile } from "../state/researchLibraryFile.ts";
import { fitFlowGroup, flowExpansionLayout, flowLayout, normalizeResearchFlow, splitFlowStep, removeFlowStep, resizeFlowSplit, swapFlowSteps } from "./researchFlow.ts";
import { readableAiNote } from "../ai/readable.ts";

const step = (id: string, x: number) => ({ id, title: id, text: "核对依据\n\n- 保留来源", x, y: 0 });
const block = {
  id: "flow", type: "flow" as const, title: "研究复核",
  steps: [step("整理", 0), step("复核", 400)],
  edges: [
    { id: "forward", source: "整理", sourcePort: "right", target: "复核", targetPort: "left", label: "提交", labelWidth: 156, routeShift: { segment: 1, axis: "horizontal", offset: -36 }, labelOffset: { x: -22, y: 9 } },
    { id: "back", source: "复核", sourcePort: "bottom", target: "整理", targetPort: "bottom", label: "退回补充", routeShifts: [{ segment: 0, axis: "horizontal", offset: 21 }, { segment: 2, axis: "vertical", offset: -12, alignTo: "previous" }] },
  ] as const,
};

describe("research flow blocks", () => {
  it("creates a flow and carries existing Callout content into a card", () => {
    expect(createResearchContentBlock("flow")).toMatchObject({ type: "flow", groupHeight: 380, steps: [{ text: "" }], edges: [] });
    const callout = { ...createResearchContentBlock("callout")!, title: "核对", text: "完整说明" };
    expect(convertResearchBlockType(callout, "flow")).toMatchObject({ id: callout.id, steps: [{ title: "核对", text: "完整说明" }] });
  });

  it("retains connections, positions and rich text in Markdown and library exchange", async () => {
    const flow = normalizeResearchBlock(block);
    expect(flow).toEqual(block);
    const note = { ...createResearchNote("测试"), blocks: [flow!] };
    const markdown = serializeResearchMarkdown(note);
    expect(markdown).toContain("退回补充");
    expect(parseResearchMarkdown(markdown, note.title).blocks).toEqual([block]);
    const state = { ...createNotebookFixture(), notes: [note], activeNoteId: note.id };
    const file = await createResearchLibraryFile(state);
    expect((await parseResearchLibraryFile(JSON.stringify(file))).notebook.notes[0].blocks).toEqual([block]);
    expect(readableAiNote(note, [note])).toContain("复核 → 整理 · 退回补充");
  });

  it("keeps optional step numbers with the cards through swaps, Markdown and backups", async () => {
    const numbered = normalizeResearchFlow({ ...block, steps: [
      { ...block.steps[0], number: " 2A " }, { ...block.steps[1], number: " " },
    ] });
    expect(numbered.steps[0]).toMatchObject({ number: "2A" });
    expect(numbered.steps[1]).not.toHaveProperty("number");
    const swapped = swapFlowSteps(numbered, "整理", "复核");
    expect(swapped.steps).toEqual(numbered.steps);
    const note = { ...createResearchNote("编号"), blocks: [swapped] };
    const markdown = serializeResearchMarkdown(note);
    expect(markdown).toContain("**2A 整理**");
    expect(parseResearchMarkdown(markdown, note.title).blocks).toEqual([swapped]);
    const state = { ...createNotebookFixture(), notes: [note], activeNoteId: note.id };
    const file = await createResearchLibraryFile(state);
    expect((await parseResearchLibraryFile(JSON.stringify(file))).notebook.notes[0].blocks).toEqual([swapped]);
    expect(readableAiNote(note, [note])).toContain("2A 整理 → 复核");
  });

  it("rejects invalid explicit label widths", () => {
    for (const labelWidth of [47, 600.5, 601, NaN, "156"]) {
      expect(() => normalizeResearchFlow({ ...block, edges: [{ ...block.edges[0], labelWidth }] }))
        .toThrow("流程连线标签宽度无效。");
    }
  });

  it("validates the shape and bounds of manual wire and label positions", () => {
    const valid = block.edges[0];
    const normalize = (patch: object) => normalizeResearchFlow({ ...block, edges: [{ ...valid, ...patch }] });
    expect(() => normalize({ routeShift: { ...valid.routeShift, axis: "diagonal" } })).toThrow("流程连线位置无效。");
    expect(() => normalize({ routeShift: { ...valid.routeShift, offset: 241 } })).toThrow("流程连线位置无效。");
    expect(() => normalize({ labelOffset: { x: 1.5, y: 240 } })).toThrow("流程连线标签位置无效。");
  });

  it("makes room for one step's expansion without changing the base sizes of its neighbors", () => {
    const tree = { direction: "rows", first: { direction: "columns", first: { stepId: "a" },
      second: { stepId: "b" } }, second: { stepId: "c" } } as const;
    const growth = flowExpansionLayout(tree, { width: 700, height: 400, stackColumns: false },
      new Map([["a", { right: 42, bottom: 30 }], ["b", { left: 12 }]]));
    expect(growth.extra).toEqual({ left: 12, right: 42, top: 0, bottom: 30 });
    expect([...growth.regions]).toEqual([["a", { x: -12, y: 0 }], ["b", { x: 42, y: 0 }], ["c", { x: 0, y: 30 }]]);
  });

  it("fits the split tree to content and preserves each step position", () => {
    const layout = { direction: "columns", ratio: 0.7, first: { stepId: "a" },
      second: { direction: "rows", ratio: 0.5, rowHeight: 200, first: { stepId: "b" }, second: { stepId: "c" } } } as const;
    const heights = new Map([["a", 130], ["b", 420], ["c", 180]]);
    expect(fitFlowGroup(layout, heights, 640, false)).toEqual({
      groupHeight: 600,
      layout: [{ direction: "columns", ratio: 0.5 }, { stepId: "a" },
        { direction: "rows", ratio: 0.7 }, { stepId: "b" }, { stepId: "c" }],
    });
    expect(fitFlowGroup(layout, new Map([["b", 1800]]), 640, false)).toMatchObject({
      groupHeight: 2000,
      layout: [{ direction: "columns", ratio: 0.5 }, { stepId: "a" },
        { direction: "rows", ratio: 0.9 }, { stepId: "b" }, { stepId: "c" }],
    });
  });

  it("retains independent frame styles and card port positions through exchange", async () => {
    const appearance = { backgroundColor: "#f2ecff", borderColor: "#767079", borderStyle: "dashdot", borderWidth: 3, borderHidden: true } as const;
    const stepAppearance = { ...appearance, backgroundColor: "#eef9f3", labelBackground: "#123456", labelColor: "#ffffff", borderHidden: false };
    expect(() => normalizeResearchFlow({ ...block, groupHeight: 0 })).toThrow("流程组高度无效。");
    expect(() => normalizeResearchFlow({ ...block, autoLayout: "true" })).toThrow("流程自动布局设置无效。");
    const styled = { ...block, appearance, groupHeight: 460, autoLayout: true, layoutLocked: true, steps: [{ ...block.steps[0], appearance: stepAppearance, ports: { right: 0.25 } }, block.steps[1]] };
    const normalized = normalizeResearchBlock(styled);
    expect(normalized).toEqual(styled);
    const note = { ...createResearchNote("设置"), blocks: [normalized!] };
    expect(parseResearchMarkdown(serializeResearchMarkdown(note), note.title).blocks).toEqual([styled]);
    const state = { ...createNotebookFixture(), notes: [note], activeNoteId: note.id };
    const file = await createResearchLibraryFile(state);
    expect((await parseResearchLibraryFile(JSON.stringify(file))).notebook.notes[0].blocks).toEqual([styled]);
  });

  it("preserves card bounds separately from the split layout through Markdown and backups", async () => {
    const bounds = { left: 0.18, right: 0.07, top: 0.1, bottom: 0.3, regionHeight: 260, expansion: { right: 42, bottom: 36 } };
    const sized = { ...block, layout: [{ direction: "columns", ratio: 0.6 }, { stepId: "整理" }, { stepId: "复核" }],
      steps: [{ ...block.steps[0], bounds }, block.steps[1]] };
    const normalized = normalizeResearchBlock(sized);
    expect(normalized).toEqual(sized);
    const note = { ...createResearchNote("尺寸"), blocks: [normalized!] };
    expect(parseResearchMarkdown(serializeResearchMarkdown(note), note.title).blocks).toEqual([sized]);
    const state = { ...createNotebookFixture(), notes: [note], activeNoteId: note.id };
    const file = await createResearchLibraryFile(state);
    expect((await parseResearchLibraryFile(JSON.stringify(file))).notebook.notes[0].blocks).toEqual([sized]);
    expect(() => normalizeResearchFlow({ ...sized, steps: [{ ...sized.steps[0], bounds: { ...bounds, left: 0.95 } }, sized.steps[1]] })).toThrow("流程步骤边框尺寸无效。");
  });

  it("splits the selected slot independently and collapses it on removal", () => {
    const start = { ...block, steps: [step("整理", 0)], edges: [] };
    const two = splitFlowStep(start, "整理", "columns", "复核");
    const three = splitFlowStep(two, "复核", "rows", "补充");
    expect(flowLayout(three)).toEqual({
      direction: "columns", first: { stepId: "整理" },
      second: { direction: "rows", first: { stepId: "复核" }, second: { stepId: "补充" } },
    });
    const withEdges = { ...three, edges: [...block.edges] };
    const removed = removeFlowStep(withEdges, "复核");
    expect(flowLayout(removed)).toEqual({ direction: "columns", first: { stepId: "整理" }, second: { stepId: "补充" } });
    expect(removed.edges).toEqual([]);
    const note = { ...createResearchNote("布局"), blocks: [three] };
    expect(parseResearchMarkdown(serializeResearchMarkdown(note), note.title).blocks).toEqual([three]);
  });

  it("keeps separate split ratios through layout changes and Markdown exchange", () => {
    const two = resizeFlowSplit({ ...block, edges: [...block.edges] }, [], 0.67);
    const three = splitFlowStep(two, "复核", "rows", "补充");
    const resized = resizeFlowSplit(three, ["second"], 0.34, 175.5);
    expect(resized.layout).toEqual([{ direction: "columns", ratio: 0.67 }, { stepId: "整理" },
      { direction: "rows", ratio: 0.34, rowHeight: 176 }, { stepId: "复核" }, { stepId: "补充" }]);
    const swapped = swapFlowSteps(resized, "整理", "复核");
    expect(swapped.layout).toEqual([{ direction: "columns", ratio: 0.67 }, { stepId: "复核" },
      { direction: "rows", ratio: 0.34, rowHeight: 176 }, { stepId: "整理" }, { stepId: "补充" }]);
    expect(resizeFlowSplit(swapped, ["second"]).layout).toEqual([
      { direction: "columns", ratio: 0.67 }, { stepId: "复核" }, { direction: "rows" }, { stepId: "整理" }, { stepId: "补充" },
    ]);
    expect(swapped.edges).toBe(resized.edges);
    const note = { ...createResearchNote("调整比例"), blocks: [swapped] };
    expect(parseResearchMarkdown(serializeResearchMarkdown(note), note.title).blocks).toEqual([swapped]);
  });

  it("swaps two positions without remapping any connection endpoints", () => {
    const original = { ...block, edges: [...block.edges] };
    const swapped = swapFlowSteps(original, "整理", "复核");
    expect(flowLayout(swapped)).toEqual({ direction: "columns", first: { stepId: "复核" }, second: { stepId: "整理" } });
    expect(swapped.edges).toBe(original.edges);
    const invalid = { ...original, layout: [{ direction: "rows" }, { stepId: "整理" }, { stepId: "整理" }] };
    expect(normalizeResearchBlock(invalid)).toMatchObject({ type: "paragraph" });
  });

  it("derives rows and columns from the previous coordinates without changing saved step IDs or edges", () => {
    const legacy = { ...block, steps: [...block.steps, { ...step("补充", 400), y: 300 }] };
    expect(flowLayout(legacy)).toEqual({
      direction: "columns", first: { stepId: "整理" },
      second: { direction: "rows", first: { stepId: "复核" }, second: { stepId: "补充" } },
    });
    expect(normalizeResearchBlock(legacy)).toEqual(legacy);
  });

  it("preserves malformed data for recovery instead of accepting dangling endpoints", () => {
    const invalid = { ...block, steps: block.steps.slice(0, 1) };
    expect(normalizeResearchBlock(invalid)).toMatchObject({ type: "paragraph", text: JSON.stringify(invalid) });
  });
});
