import { describe, expect, it, vi } from "vitest";
import { buildPublicationDocument } from "./publication.ts";
import { collectPublicationImages } from "./publicationImages.ts";
import { researchBlockClipboardMarkdown } from "./researchBlockClipboard.ts";
import { defaultCalloutAppearance, type ResearchCalloutBlock } from "./researchCallout.ts";
import { migrateResearchMediaNotebook } from "./researchMedia.ts";
import { listResearchNoteAtoms, resolveResearchNoteAtom } from "./researchNoteAtoms.ts";
import { expandNoteEmbedBlocks, noteEmbedSelectionError, orderedNoteEmbedIds } from "./researchNoteEmbed.ts";
import type { ResearchNotebookBlock } from "./researchNotebook.ts";
import { createNotebookFixture } from "./testUtils/notebook.ts";

const assetId = "a".repeat(64);
const callout = (blocks: ResearchNotebookBlock[]): ResearchCalloutBlock => ({
  id: "card", type: "callout", title: "定理", text: "原有导读", appearance: { ...defaultCalloutAppearance }, blocks,
});
const formula: ResearchNotebookBlock = { id: "equation", type: "formula", tex: "x^2+1", caption: "推导" };

describe("nested Callout projections", () => {
  it("exports formulas and local images from a Callout in order under the selected source", async () => {
    const state = createNotebookFixture();
    const note = state.notes[0];
    note.blocks = [callout([formula, { id: "photo", type: "media", kind: "image", source: { type: "asset", assetId }, alt: "配图" }])];
    const resolveImage = vi.fn(async () => "data:image/png;base64,AA==");
    const output = await buildPublicationDocument(state, note.id, ["card"], { resolveImage, renderVisual: vi.fn() });
    expect(output.blocks.map(block => [block.kind, block.sourceId])).toEqual([
      ["markdown", "card"], ["formula", "card"], ["image", "card"],
    ]);
    expect(output.blocks[1].content).toBe("x^2+1");
    expect(resolveImage).toHaveBeenCalledExactlyOnceWith({ type: "asset", assetId });
    expect(collectPublicationImages(state, note.id)).toMatchObject([
      { name: "配图", source: { assetId }, location: [note.title, "定理"] },
    ]);
  });

  it("includes nested formulas in Markdown copies and locates their atom by its own ID", () => {
    const state = createNotebookFixture();
    const note = state.notes[0];
    const block = callout([formula]);
    note.blocks = [block];
    expect(researchBlockClipboardMarkdown(state, note.id, block)).toBe("> **定理**\n>\n> 原有导读\n>\n> $$\n> x^2+1\n> $$\n>\n> 推导");
    const address = { blockId: "equation", kind: "formula" as const };
    expect(listResearchNoteAtoms(note.blocks)).toContainEqual({
      ...address, title: "推导", parentTitles: ["定理"], path: [{ calloutBlockId: "card" }],
    });
    expect(resolveResearchNoteAtom(note.blocks, address)).toMatchObject({ ...address, path: [{ calloutBlockId: "card" }] });
    expect(orderedNoteEmbedIds(note, ["equation", "card"])).toEqual(["card"]);
  });

  it("expands live references inside Callouts and detects a reference back to its own container", () => {
    const state = createNotebookFixture();
    const [note, source] = state.notes;
    const embed: ResearchNotebookBlock = { id: "embed", type: "noteEmbed", sourceNoteId: source.id, blockIds: [formula.id] };
    source.blocks = [formula];
    note.blocks = [callout([embed])];
    expect(expandNoteEmbedBlocks(state.notes, note.blocks, note.id)).toEqual([callout([formula])]);
    expect(noteEmbedSelectionError(state.notes, { noteId: note.id, blockId: "embed" }, {
      sourceNoteId: note.id, blockIds: ["card"],
    })).toContain("循环");
  });

  it("migrates a legacy standalone image inside a Callout without changing its ID", () => {
    const state = createNotebookFixture();
    const note = state.notes[0];
    note.blocks = [callout([{ id: "photo", type: "markdown", kind: "image", text: "![配图](https://example.com/example.png)" }])];
    const migrated = migrateResearchMediaNotebook(state);
    expect(migrated.notes[0].blocks[0]).toMatchObject({
      type: "callout", text: "原有导读", blocks: [{ id: "photo", type: "media", kind: "image", alt: "配图" }],
    });
  });
});
