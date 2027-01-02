import { describe, expect, it } from "vitest";
import { createAiToolContext, executeAiTool } from "../ai/tools.ts";
import { applyNativeProposal, createNativeProposal } from "../ai/nativeProposals.ts";
import { applyExternalEdit, suggestedFields, undoExternalEdit } from "../ai/reviewMerge.ts";
import { nativeEditEffects, restoreNativeEffects } from "../ai/nativeEdits.ts";
import { freezeSelection } from "../integrations/referenceSelection.ts";
import { createResearchLibraryFile, parseResearchLibraryFile } from "../state/researchLibraryFile.ts";
import { createNotebookFixture } from "./testUtils/notebook.ts";
import { cloneResearchBlock } from "./researchBlockCopy.ts";
import { researchBlockClipboardMarkdown } from "./researchBlockClipboard.ts";
import { createGraphDiagram, diagramText, normalizeDiagramBlock, parseDiagramGraph, serializeDiagramMarkdown } from "./researchDiagram.ts";
import { convertResearchBlockType, parseResearchMarkdown, serializeResearchMarkdown } from "./researchNotebook.ts";

function fixture() {
  const state = createNotebookFixture();
  const note = state.notes.find(n => n.id === "fixture-definition")!;
  const block = createGraphDiagram("whiteboard");
  block.title = "时序图";
  block.graph!.nodes = [
    { id: "n1", label: "采样 s", shape: "rect", tone: "blue", x: 0, y: 10 },
    { id: "n2", label: "采纳 aₙ", shape: "card", tone: "slate", x: 300, y: 10,
      extension: { type: "custom.card", payload: { private: "PRIVATE_PAYLOAD" }, summary: "公开摘要" } },
    { id: "n3", label: "PRIVATE_HIDDEN", shape: "rect", hidden: true, tone: "blue", x: 0, y: 300 },
  ];
  block.graph!.edges = [
    { id: "e1", source: "n1", target: "n2", label: "采纳包龄", from: "top", to: "top", route: "step", tone: "blue", dashed: true,
      motion: { kind: "particles", speed: 1, count: 4, size: 4 } },
    { id: "e2", source: "n3", target: "n2", label: "PRIVATE_EDGE", from: "top", to: "top", route: "step", tone: "slate", dashed: false },
  ];
  block.code = "flowchart LR\n A[PRIVATE_MERMAID]";
  block.strokes = [{ id: "s1", kind: "text", text: "PRIVATE_STROKE", points: [{ x: 20, y: 40 }], color: "#111", width: 2 }];
  note.blocks = [block];
  return { state, note, block };
}

describe("MeGraph notebook boards", () => {
  it("round-trips all three retained modes, stable graph IDs, motion and opaque payloads", async () => {
    const { state, note, block } = fixture();
    for (const mode of ["megraph", "mermaid", "drawing"] as const) {
      block.mode = mode;
      expect(normalizeDiagramBlock(block)).toEqual(block);
      expect(parseResearchMarkdown(serializeResearchMarkdown(note)).blocks).toEqual([block]);
      const restored = await parseResearchLibraryFile(JSON.stringify(await createResearchLibraryFile(state)));
      expect(restored.notebook.notes.find(n => n.id === note.id)!.blocks).toEqual([block]);
    }
    expect(convertResearchBlockType(block, "paragraph")).toBeNull();
    const copy = cloneResearchBlock(block);
    expect(copy.id).not.toBe(block.id);
    if (copy.type !== "diagram") throw Error("diagram expected");
    expect(copy.graph).toEqual(block.graph);
    expect(copy.graph).not.toBe(block.graph);
  });
  it("refuses invalid files, invalid retained data and charts missing their board", () => {
    const { block } = fixture();
    expect(() => normalizeDiagramBlock({ ...block, graph: undefined })).toThrow();
    expect(() => normalizeDiagramBlock({ ...block, mode: "drawing", graph: { ...block.graph, version: 99 } })).toThrow();
    expect(() => parseDiagramGraph(" ".repeat(4 * 1024 * 1024 + 1))).toThrow(/4 MB/);
    expect(() => parseDiagramGraph(JSON.stringify({ ...block.graph, nodes: [] }))).toThrow();
  });
  it("limits clipboard, static SVG, read_block and selection snapshots to their intended scope", async () => {
    const { state, note, block } = fixture();
    const ctx = createAiToolContext(state, "a", [note.id]);
    const output = executeAiTool(ctx, "read_block", { noteId: note.id, blockId: block.id });
    for (const text of [diagramText(block), researchBlockClipboardMarkdown(state, note.id, block), JSON.stringify(output)]) {
      expect(text).toContain("采样 s");
      expect(text).toContain("采纳包龄");
      expect(text).not.toMatch(/PRIVATE_|"payload"/);
    }
    const svg = serializeDiagramMarkdown(block);
    expect(svg).toContain("<svg");
    expect(svg).not.toMatch(/PRIVATE_|foreignObject|<image/);
    const address = { libraryId: "lib", noteId: note.id, blockIds: [block.id] };
    await expect(freezeSelection(state, address)).rejects.toThrow(/仅链接/);
    block.mode = "mermaid";
    const ref = await freezeSelection(state, address);
    expect(JSON.stringify(ref)).not.toMatch(/PRIVATE_PAYLOAD|PRIVATE_HIDDEN|PRIVATE_EDGE/);
  });
  it("projects only visible graph content and validates patches before proposing edits", () => {
    const { state, note, block } = fixture();
    const ctx = createAiToolContext(state, "a", [note.id]);
    const target = { noteId: note.id, blockId: block.id };
    const graphPatch = { updateNodes: [{ id: "n2", x: 777 }], updateEdges: [{ id: "e1", motion: { kind: "dash" } }] };
    const edit = { action: "block-update", ...target, fields: { graphPatch } };
    expect(() => executeAiTool(ctx, "propose_edit", edit)).toThrow();
    const output = executeAiTool(ctx, "read_block", target);
    expect(output).toMatchObject({ fields: { mode: "megraph", graphView: {
      nodes: [{ id: "n1" }, { id: "n2", edit: "geometry" }], edges: [{ id: "e1", motion: { kind: "particles" } }],
    } } });
    expect(JSON.stringify(output)).not.toMatch(/PRIVATE_|custom.card|payload|extension/);
    const proposal = createNativeProposal(state,"a",edit);
    const shown = suggestedFields(proposal);
    expect(shown).not.toHaveProperty("graphPatch");
    const { state: next, change } = applyExternalEdit(state,proposal,"a");
    const expected = structuredClone(block);
    expected.graph!.nodes[1].x = 777;
    expected.graph!.edges[0].motion!.kind = "dash";
    expect(next.notes.find(n => n.id === note.id)!.blocks).toEqual([expected]);
    expect(shown.graph).toEqual(expected.graph);
    expect(applyExternalEdit(next, proposal, "a").change).toBeUndefined();
    const after = structuredClone(next);
    after.notes.find(n => n.id === note.id)!.title = "用户同时修改标题";
    const restored = undoExternalEdit(after,proposal,change!,"a").notes.find(n => n.id === note.id)!;
    expect(restored.blocks).toEqual([block]);
    expect(restored.title).toBe("用户同时修改标题");
    const competing = after.notes.find(n => n.id === note.id)!.blocks[0];
    if (competing.type !== "diagram") throw Error("diagram expected");
    competing.graph!.nodes[1].x = 888;
    expect(() => applyExternalEdit(after,proposal,"a",true)).toThrow(/白板/);
    expect(() => applyNativeProposal(after,proposal,"a")).toThrow(/变化/);
    expect(() => undoExternalEdit(after,proposal,change!,"a",{})).toThrow(/白板/);
    for (const invalid of [
      { updateNodes: [{ id: "n3", label: "隐藏对象" }] },
      { updateNodes: [{ id: "n2", label: "改卡片" }] },
      { updateNodes: [{ id: "n1", payload: {} }] },
      { addEdges: [{ id:"loop", source:"n3", target:"n1" }] },
      { removeEdges: ["e2"] },
    ]) expect(() => createNativeProposal(state,"a",{ ...edit, fields: { graphPatch:invalid } })).toThrow();
    block.mode = "mermaid";
    expect(() => createNativeProposal(state,"a",edit)).toThrow();
    expect(() => createNativeProposal(state,"a",{ ...edit, fields:{mode:"megraph"} })).toThrow();
  });

  it("builds new whiteboards with Markdown and rejects a mixed mode insert", () => {
    const { state, note } = fixture();
    const insert = { action:"block-insert", noteId:note.id, blockType:"diagram" };
    const graphPatch = { addNodes:[{id:"m",label:"**采纳 aₙ**",shape:"markdown",x:0,y:0}] };
    for(const fields of [{ graphPatch },{ mode:"megraph", code:"x" },{ mode:"megraph", strokes:[] },{mode:"megraph",graph:{}}])
      expect(() => createNativeProposal(state,"a",{...insert,fields})).toThrow();
    const proposal = createNativeProposal(state,"a",{...insert,fields:{mode:"megraph",title:"采样",graphPatch}});
    expect(proposal.edit.block).toMatchObject({mode:"megraph",code:"",strokes:[],graph:{version:2,nodes:[{id:"m",shape:"markdown"}]}});
    expect(proposal.edit.block).not.toHaveProperty("graphPatch");
  });

  it("rejects direct graph writes and supports reviewing and undoing title edits", () => {
    const { state, note, block } = fixture();
    const edit = { action: "block-update" as const, noteId: note.id, blockId: block.id };
    for (const fields of [{ mode: "drawing" }, { graph: {} }, { code: "test" }]) {
      expect(() => createNativeProposal(state, "a", { ...edit, fields })).toThrow();
    }
    const proposal = createNativeProposal(state, "a", { ...edit, fields: { title: "新版图名" } });
    const next = applyNativeProposal(state, proposal, "a").state;
    expect(next.notes.find(n => n.id === note.id)!.blocks).toEqual([{ ...block, title: "新版图名" }]);
    expect(restoreNativeEffects(next, nativeEditEffects(state, next)).notes).toEqual(state.notes);
  });
});
