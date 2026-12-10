import { createNotebookFixture as createResearchNotebook } from "./testUtils/notebook.ts";
import { describe, expect, it } from "vitest";
import { convertResearchBlockType, createResearchContentBlock, createResearchNote, insertResearchBlock, normalizeResearchNotebook, parseResearchMarkdown, removeResearchBlock, serializeResearchMarkdown, type ResearchNotebookBlock } from "./researchNotebook.ts";
import { defaultResearchNoteFilters, filterResearchNotes } from "./researchNoteOrganization.ts";
import { researchBlockClipboardMarkdown } from "./researchBlockClipboard.ts";
import { findResearchBlock } from "./researchBlockTree.ts";
import { moveResearchBlock } from "./researchBlockMovement.ts";
import { createResearchLibraryFile, parseResearchLibraryFile } from "../state/researchLibraryFile.ts";

const appearance = { labelBackground: "#123b70", labelColor: "#ffffff", borderColor: "#2563eb", borderStyle: "dashdot", borderWidth: 2.5 };
const callout = { id: "callout", type: "callout", title: "项目演进", text: "研究 **关系映射** 与 $\\Delta(t)$。\n\n> 需要保留嵌套引用\n\n```text\n<!-- webbench-callout: {} -->\n```", appearance } as ResearchNotebookBlock;

describe("research Callout", () => {
  it("creates a labeled Callout with the reference colors and preserves content during type conversion", () => {
    expect(createResearchContentBlock("callout")).toMatchObject({ type: "callout", title: "提示", appearance: { labelColor: "#ffffff", borderStyle: "solid", borderWidth: 1 } });
    const paragraph = { id: "source", type: "paragraph" as const, text: "原有 $x(t)$ 说明" };
    const converted = convertResearchBlockType(paragraph, "callout");
    expect(converted).toMatchObject({ id: "source", type: "callout", text: paragraph.text });
    expect(convertResearchBlockType(callout, "paragraph")).toMatchObject({ id: "callout", type: "paragraph", text: "项目演进\n" + (callout as { text: string }).text });
  });

  it("retains the complete Callout through browser storage and makes its title and body searchable", () => {
    const note = { ...createResearchNote("建模"), blocks: [callout] };
    const initial = { ...createResearchNotebook(), notes: [note], activeNoteId: note.id };
    const saved = normalizeResearchNotebook(JSON.parse(JSON.stringify(initial)));
    expect(saved.notes.find((item) => item.id === note.id)?.blocks).toEqual([callout]);
    for (const query of ["项目演进", "关系映射"]) expect(filterResearchNotes([note], { ...defaultResearchNoteFilters, query })).toEqual([note]);
  });

  it("recovers malformed appearance values without discarding the title or body", () => {
    const note = { ...createResearchNote("恢复"), blocks: [{ ...callout, appearance: { labelBackground: "url(unsafe)", labelColor: "#F80", borderColor: "", borderStyle: "dotted", borderWidth: Number.POSITIVE_INFINITY } }] };
    const saved = normalizeResearchNotebook({ ...createResearchNotebook(), notes: [note], activeNoteId: note.id });
    expect(saved.notes.find((item) => item.id === note.id)?.blocks[0]).toMatchObject({ type: "callout", title: "项目演进", appearance: { labelBackground: "#153b6d", labelColor: "#ff8800", borderColor: "#224f82", borderStyle: "solid", borderWidth: 1 } });
  });

  it("inserts a native formula into a Callout and preserves the tree across Markdown and library files", async () => {
    const note = { ...createResearchNote("定理"), blocks: [callout] };
    const initial = { ...createResearchNotebook(), notes: [note], activeNoteId: note.id };
    const formula: ResearchNotebookBlock = { id: "step-equation", type: "formula", tex: "x^2=1", caption: "中间公式" };
    const location = { calloutBlockId: callout.id };
    const edited = insertResearchBlock(initial, note.id, formula, undefined, location);
    const [parent] = edited.notes[0].blocks;
    expect(parent).toMatchObject({ ...callout, blocks: [formula] });
    expect(convertResearchBlockType(parent, "paragraph")).toBeNull();
    expect(findResearchBlock(edited.notes[0].blocks, formula.id)).toMatchObject({ block: formula, path: [location] });
    expect(moveResearchBlock(edited, note.id, parent.id, { container: location })).toBe(edited);
    const moved = moveResearchBlock(edited, note.id, formula.id, { beforeBlockId: parent.id });
    expect(moved.notes[0].blocks.map(block => block.id)).toEqual([formula.id, parent.id]);
    expect(removeResearchBlock(edited, note.id, formula.id).notes[0].blocks).toEqual([callout]);

    const markdown = serializeResearchMarkdown(edited.notes[0]);
    expect(markdown).toContain("> x^2=1");
    expect(parseResearchMarkdown(markdown).blocks).toEqual(edited.notes[0].blocks);
    const file = await createResearchLibraryFile(edited);
    const restored = await parseResearchLibraryFile(JSON.stringify(file));
    expect(restored.notebook.notes[0].blocks).toEqual(edited.notes[0].blocks);
    const invalid = structuredClone(edited);
    const invalidParent = invalid.notes[0].blocks[0];
    if (invalidParent.type !== "callout") throw new Error("fixture");
    invalidParent.blocks = [formula, formula];
    await expect(createResearchLibraryFile(invalid)).rejects.toThrow("重复标识");
    Reflect.set(invalidParent, "blocks", [{ ...formula, type: "heading" }]);
    await expect(createResearchLibraryFile(invalid)).rejects.toThrow("资料库内容格式错误");
  });

  it("rejects moving a source reference into the Callout it displays", () => {
    const note = createResearchNote("定理");
    note.blocks = [callout, { id: "reference", type: "noteEmbed", sourceNoteId: note.id, blockIds: [callout.id] }];
    const state = { ...createResearchNotebook(), notes: [note], activeNoteId: note.id };
    expect(moveResearchBlock(state, note.id, "reference", { container: { calloutBlockId: callout.id } })).toBe(state);
  });

  it("preserves subtitle text and colors through notes, Markdown markers, and readable copies", () => {
    const subtitle = { text: "连续时间 <CARE>", color: "#112233", backgroundColor: "#ddeeff" };
    const original = { ...callout, subtitle } as ResearchNotebookBlock;
    const note = { ...createResearchNote("定理"), blocks: [original] };
    const state = normalizeResearchNotebook({ ...createResearchNotebook(), notes: [note], activeNoteId: note.id });
    expect(state.notes[0].blocks[0]).toMatchObject({ subtitle });
    const exported = serializeResearchMarkdown(note);
    expect(exported).toContain("> **项目演进** · **连续时间 \\<CARE\\>**");
    const markerOnly = exported.slice(exported.indexOf("<!-- webbench-callout:"));
    expect(parseResearchMarkdown(markerOnly).blocks[0]).toMatchObject({ subtitle, text: (callout as { text: string }).text });
    expect(researchBlockClipboardMarkdown(state, note.id, state.notes[0].blocks[0])).toContain("连续时间");
    expect(filterResearchNotes([note], { ...defaultResearchNoteFilters, query: "连续时间" })).toEqual([note]);
    expect(convertResearchBlockType(original, "paragraph")).toMatchObject({ text: expect.stringContaining("连续时间 <CARE>") });
    const tabs: ResearchNotebookBlock = { id: "tabs", type: "examples", tabs: [{ id: "tab", title: "定理", blocks: [original] }] };
    expect(convertResearchBlockType(tabs, "paragraph"))
      .toMatchObject({ text: expect.stringContaining("连续时间 <CARE>") });
  });

  it("round trips Callout styles, empty bodies and Markdown without swallowing neighboring content", () => {
    const first = { ...callout, title: "标签 ** <-->" } as ResearchNotebookBlock;
    const second = { ...callout, id: "empty", title: "空内容", text: "", appearance: { ...appearance, borderStyle: "dashed", borderWidth: 0.5 } } as ResearchNotebookBlock;
    const note = { ...createResearchNote("交换"), blocks: [{ id: "before", type: "paragraph", text: "开始" }, first, second, { id: "after", type: "paragraph", text: "结束" }] as ResearchNotebookBlock[] };
    const exported = serializeResearchMarkdown(note);
    expect(exported).toContain("<!-- webbench-callout:");
    expect(exported).toContain("> 研究 **关系映射**");
    const imported = parseResearchMarkdown(exported, note.title);
    const content = (blocks: ResearchNotebookBlock[]) => blocks.map(({ id: _id, ...block }) => block);
    expect(content(imported.blocks)).toEqual(content(note.blocks));
  });

  it("treats Callout markers inside code as literal text and keeps malformed markers readable", () => {
    const marker = '<!-- webbench-callout: {"title":"代码示例"} -->';
    const note = parseResearchMarkdown("```md\n" + marker + "\n\n> 代码中的引用\n```\n\n<!-- webbench-callout: broken -->\n\n> 普通引用");
    expect(note.blocks.map((block) => block.type)).not.toContain("callout");
    expect(note.blocks[0]).toMatchObject({ type: "markdown", kind: "code" });
    expect(note.blocks.at(-1)).toMatchObject({ type: "markdown", kind: "quote", text: "> 普通引用" });
  });

  it("keeps Callouts as independent blocks between Markdown reference contexts", () => {
    const note = { ...createResearchNote("参考"), blocks: [callout] };
    const exported = serializeResearchMarkdown(note);
    const source = '[文献][paper]\n\n' + exported + '\n\n[paper]: https://example.com/paper';
    const imported = parseResearchMarkdown(source);
    expect(imported.blocks.filter((block) => block.type === "callout")).toHaveLength(1);
  });
});
