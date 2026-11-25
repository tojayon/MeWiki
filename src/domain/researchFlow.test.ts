import { describe, expect, it } from "vitest";
import { convertResearchBlockType, createResearchContentBlock, createResearchNote, parseResearchMarkdown, normalizeResearchBlock, serializeResearchMarkdown } from "./researchNotebook.ts";
import { createNotebookFixture } from "./testUtils/notebook.ts";
import { createResearchLibraryFile, parseResearchLibraryFile } from "../state/researchLibraryFile.ts";
import { flowLayout, splitFlowStep, removeFlowStep, swapFlowSteps } from "./researchFlow.ts";
import { readableAiNote } from "../ai/readable.ts";

const step = (id: string, x: number) => ({ id, title: id, text: "核对依据\n\n- 保留来源", x, y: 0 });
const block = {
  id: "flow", type: "flow" as const, title: "研究复核",
  steps: [step("整理", 0), step("复核", 400)],
  edges: [
    { id: "forward", source: "整理", sourcePort: "right", target: "复核", targetPort: "left", label: "提交" },
    { id: "back", source: "复核", sourcePort: "bottom", target: "整理", targetPort: "bottom", label: "退回补充" },
  ] as const,
};

describe("research flow blocks", () => {
  it("creates a flow and carries existing Callout content into a card", () => {
    expect(createResearchContentBlock("flow")).toMatchObject({ type: "flow", steps: [{ text: "" }], edges: [] });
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

  it("retains independent frame styles and card port positions through exchange", async () => {
    const appearance = { backgroundColor: "#f2ecff", borderColor: "#767079", borderStyle: "dashdot", borderWidth: 3, borderHidden: true } as const;
    const stepAppearance = { ...appearance, backgroundColor: "#eef9f3", labelBackground: "#123456", labelColor: "#ffffff", borderHidden: false };
    const styled = { ...block, appearance, steps: [{ ...block.steps[0], appearance: stepAppearance, ports: { right: 0.25 } }, block.steps[1]] };
    const normalized = normalizeResearchBlock(styled);
    expect(normalized).toEqual(styled);
    const note = { ...createResearchNote("设置"), blocks: [normalized!] };
    expect(parseResearchMarkdown(serializeResearchMarkdown(note), note.title).blocks).toEqual([styled]);
    const state = { ...createNotebookFixture(), notes: [note], activeNoteId: note.id };
    const file = await createResearchLibraryFile(state);
    expect((await parseResearchLibraryFile(JSON.stringify(file))).notebook.notes[0].blocks).toEqual([styled]);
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
