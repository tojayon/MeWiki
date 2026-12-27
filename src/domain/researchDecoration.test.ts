import { describe, expect, it } from "vitest";
import { assertResearchLibraryNotebook, createResearchLibraryFile, parseResearchLibraryFile } from "../state/researchLibraryFile.ts";
import { freezeSelection, readSelection } from "../integrations/referenceSelection.ts";
import { researchBlockClipboardMarkdown } from "./researchBlockClipboard.ts";
import { cloneResearchBlock } from "./researchBlockCopy.ts";
import { defaultCalloutAppearance } from "./researchCallout.ts";
import { createResearchDecoration, defaultSpacerHeight, maxSpacerHeight, minSpacerHeight, normalizeSpacerHeight } from "./researchDecoration.ts";
import { convertResearchBlockType, createResearchContentBlock, createResearchNote, normalizeResearchNotebook,
  parseResearchMarkdown, researchBlockText, serializeResearchMarkdown, type ResearchNotebookBlock } from "./researchNotebook.ts";
import { countNoteWords } from "./researchWordCount.ts";
import { createNotebookFixture } from "./testUtils/notebook.ts";

const spacer = createResearchDecoration("gap", "spacer", 72);
const pageBreak = createResearchDecoration("next", "pageBreak");
const body = { id: "body", type: "paragraph" as const, text: "示例" };

describe("修饰块", () => {
  it("creates a bounded spacer and protects existing content during type conversion", () => {
    expect(createResearchContentBlock("decoration")).toMatchObject({ type: "decoration", kind: "spacer", height: defaultSpacerHeight });
    expect(normalizeSpacerHeight(-1)).toBe(minSpacerHeight);
    expect(normalizeSpacerHeight(123456)).toBe(maxSpacerHeight);
    expect(normalizeSpacerHeight(48.7)).toBe(49);
    expect(normalizeSpacerHeight(NaN)).toBe(defaultSpacerHeight);
    expect(convertResearchBlockType(body, "decoration")).toBeNull();
    expect(convertResearchBlockType({ ...body, text: "", section: "given" }, "decoration")).toMatchObject({
      id: body.id, section: "given", type: "decoration", kind: "spacer",
    });
    expect(cloneResearchBlock(spacer)).toEqual({ ...spacer, id: expect.not.stringMatching(/^gap$/) });
    expect(researchBlockText(spacer)).toBe("");
    expect(countNoteWords([spacer, body, pageBreak])).toBe(2);
  });

  it("round trips a nested spacer and consecutive page breaks in the library and Markdown", async () => {
    const blocks: ResearchNotebookBlock[] = [
      { ...spacer, section: "given" }, body, pageBreak, { ...pageBreak, id: "page3" },
      { id: "frame", type: "callout", title: "提示", text: "结尾", appearance: { ...defaultCalloutAppearance },
        blocks: [{ ...spacer, id: "inner", height: 111 }] },
    ];
    const note = { ...createResearchNote("排版"), blocks };
    const state = { ...createNotebookFixture(), notes: [note], activeNoteId: note.id };
    expect(normalizeResearchNotebook(state).notes.find(item => item.id === note.id)?.blocks).toEqual(blocks);
    const file = await createResearchLibraryFile(state);
    expect((await parseResearchLibraryFile(JSON.stringify(file))).notebook.notes[0].blocks).toEqual(blocks);
    const exported = serializeResearchMarkdown(note);
    expect(exported).toContain('data-mewiki="spacer" style="height:72px"');
    expect(exported).toContain('data-mewiki="page-break"');
    expect(parseResearchMarkdown(exported, note.title).blocks).toEqual(blocks);
    expect(() => assertResearchLibraryNotebook({ ...state, notes: [{ ...note, blocks: [{ ...spacer, height: -4 }] }] })).toThrow();
    expect(() => assertResearchLibraryNotebook({ ...state, notes: [{ ...note, blocks: [{ ...spacer, kind: "unknown" }] }] })).toThrow();
  });

  it("recognizes standalone exported Markdown only, including after edits outside the app", () => {
    const state = createNotebookFixture();
    const text = (item: ResearchNotebookBlock) => researchBlockClipboardMarkdown(state, state.notes[0].id, item);
    const source = [text(spacer), "正文", text(pageBreak)].join("\n\n");
    expect(parseResearchMarkdown(source).blocks).toMatchObject([
      { type: "decoration", kind: "spacer", height: 72 }, { type: "paragraph", text: "正文" }, { type: "decoration", kind: "pageBreak" },
    ]);
    expect(parseResearchMarkdown("~~~\n" + source + "\n~~~").blocks[0]).toMatchObject({ type: "markdown", kind: "code" });
    expect(parseResearchMarkdown(text(spacer).replace("72px", "72px;color:red")).blocks[0].type).toBe("markdown");
  });

  it("shares layout fields only, omitting other blocks and private fields from the selected snapshot", async () => {
    const note = { ...createResearchNote("示例"), blocks: [{ ...spacer, privateData: "私密" }, body, pageBreak] };
    const state = { ...createNotebookFixture(), notes: [note] };
    const selection = await freezeSelection(state, { libraryId: "fixture", noteId: note.id, blockIds: [spacer.id, pageBreak.id] });
    expect(selection.content).not.toContain("私密");
    const fixed = await readSelection(selection);
    expect(fixed.notes[0].blocks).toEqual([spacer, pageBreak]);
    expect(fixed.symbols).toEqual([]);
    expect(fixed.terms).toEqual([]);
    expect(fixed.literature).toEqual([]);
  });
});
