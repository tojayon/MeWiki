import { describe, expect, it } from "vitest";
import { createSymbolEntry, symbolEntryInUse } from "./researchDictionary.ts";
import { positionSlots, symbolPositionSuffix } from "./researchSymbolPositions.ts";
import { createTermEntry, normalizeTermEntries, resolveTermReferenceSymbol, termEntryError, termForSymbol, termReferenceMarkdown, termReferenceSelection } from "./researchTerms.ts";
import { parseFormulaClipboardData, serializeFormulaSelection } from "./formulaTransfer.ts";
import { addTheoryMapCard, ensureTheoryMaps, normalizeTheoryMapDocument } from "./researchTheoryMap.ts";
import { defaultCalloutAppearance } from "./researchCallout.ts";
import { deferredNote, noteCatalogEntry } from "./researchNoteCatalog.ts";
import { assertResearchLibraryNotebook } from "../state/researchLibraryFile.ts";
import { projectSelection } from "../integrations/referenceSelection.ts";
import { createAiToolContext, executeAiTool } from "../ai/tools.ts";
import { createNotebookFixture } from "./testUtils/notebook.ts";

const make = (id: string) => createSymbolEntry({ name: id, meaning: id, category: "custom", notation: "\\boldsymbol{z}" + symbolPositionSuffix,
  slots: positionSlots({ x2: "\\mathrm{" + id + "}", x3: "(t)" }) }, id);
const symbols = [make("x"), make("u")];
const term = (key: string) => createTermEntry({ name: key, meaning: key, aliases: [], symbolId: "x",
  symbolBindings: { x2: "\\mathrm{" + key + "}" }, symbolMatch: ["x2"] }, "term-" + key);

describe("symbol variants", () => {
  it("pastes an editable equation with only its ambiguous atom pending, retaining local bindings", () => {
    const text = "\\boldsymbol{z}_{\\mathrm{x}}(0)+\\boldsymbol{z}_{\\mathrm{u},i}(t_k)+\\boldsymbol{z}(t)+\\mathscr{W}";
    const parsed = parseFormulaClipboardData({ text }, symbols);
    expect(parsed.error).toBeUndefined();
    expect(parsed.parts).toMatchObject([
      { type: "symbol", entryId: "x", bindings: { x3: "(0)" } }, { operator: "plus" },
      { type: "symbol", entryId: "u", bindings: { x2: "\\mathrm{u},i", x3: "(t_k)" } },
      { operator: "plus" }, { type: "latex", tex: "\\boldsymbol{z}(t)", pending: true },
      { operator: "plus" }, { type: "latex", tex: "\\mathscr{W}" },
    ]);
    const copied = serializeFormulaSelection(parsed.parts!, symbols, { start: 4, end: 5 });
    expect(parseFormulaClipboardData(copied, symbols).parts).toEqual([parsed.parts![4]]);
    for (const invalid of ["\\frac{1}{", "\\unknown{x}", "\\href{foo}{x}"]) {
      expect(parseFormulaClipboardData({ text: invalid }, symbols).error).toBeTruthy();
    }
  });
  it("pins a term's displayed instance and only matches the selected slots", () => {
    const terms = normalizeTermEntries([term("x"), term("u")]);
    expect(termEntryError(terms[1], [terms[0]], symbols)).toBeNull();
    expect(termEntryError({ ...term("u"), id: "duplicate", name: "other" }, terms, symbols)).toBeTruthy();
    expect(termForSymbol(terms, "x")).toBeUndefined();
    expect(termForSymbol(terms, "x", { x2: "\\mathrm{u},i", x3: "(0)" })).toEqual(terms[1]);
    expect(termForSymbol(terms, "x", { x2: "\\mathrm{u1}" })).toBeUndefined();
    expect(termForSymbol(terms, "x", { x2: "u" })).toBeUndefined();
    const href = termReferenceMarkdown(terms[1], { form: "name", symbolId: "x" }).split("](")[1].slice(0,-1);
    expect(resolveTermReferenceSymbol(termReferenceSelection(href), symbols)?.tex).toBe("\\boldsymbol{z}_{\\mathrm{u}}(t)");
    expect(symbolEntryInUse({ ...createNotebookFixture(), terms, notes: [] }, "x")).toBe(true);
  });
  it("migrates the two definitions and nested links without rewriting examples inside code", async () => {
    const state = createNotebookFixture();
    state.symbols = symbols;
    state.terms = symbols.map(({ id }) => createTermEntry({ symbolId: id, aliases: [], name: id, meaning: id }, "term-" + id));
    const part = { type: "symbol" as const, entryId: "u", bindings: { x2: "\\mathrm{u}", x3: "(0)" } };
    const text = "[输入](mewiki-term:term-u?symbol=u) [z](mewiki-symbol:u?x3=%280%29) `[样例](mewiki-symbol:u)`";
    const note = { id: "demo", title: "demo", createdAt: "", updatedAt: "", blocks: [
      { type: "callout" as const, id: "group", title: "Demo", text, appearance: defaultCalloutAppearance, blocks: [
        { id: "eq", type: "formula" as const, tex: "z", parts: [part], outputs: [{ ...part, id: "out" }] },
      ] },
    ] };
    state.notes = [note];
    state.activeNoteId = note.id;
    const start = addTheoryMapCard(ensureTheoryMaps(state), { type: "symbol", symbolId: "u", id: "node" });
    const before = JSON.stringify(start);
    const { planSymbolMerge } = await import("./symbolMerge.ts");
    const result = planSymbolMerge(start, "u", "x", "轨迹差");
    expect(result.error).toBeUndefined();
    expect(JSON.stringify(start)).toBe(before);
    const next = result.state!;
    expect(next.symbols.map(item => item.id)).toEqual(["x"]);
    expect(next.terms!.map(item => item.symbolMatch)).toEqual([["x2"], ["x2"]]);
    expect(termForSymbol(next.terms, "x", part.bindings)?.id).toBe("term-u");
    const block = next.notes[0].blocks[0];
    if (block.type !== "callout") throw Error();
    expect(block.text).toContain("mewiki-term:term-u?symbol=x&x2=%5Cmathrm%7Bu%7D");
    expect(block.text).toContain("mewiki-symbol:x?");
    expect(block.text).toContain("`[样例](mewiki-symbol:u)`");
    expect(block.blocks![0]).toMatchObject({ parts: [{ ...part, entryId: "x" }], outputs: [{ entryId: "x" }] });
    const doc = next.theoryMaps!.documents.find(item => item.cards?.length)!;
    expect(normalizeTheoryMapDocument(doc)?.cards?.[0]).toMatchObject({ symbolId: "x", symbolBindings: { x2: "\\mathrm{u}" } });
    assertResearchLibraryNotebook(next);
    const ctx = createAiToolContext(next, "lib", ["demo"]);
    expect(executeAiTool(ctx, "read_dictionary_entry", { kind: "symbol", entryId: "x" })).toMatchObject({
      entry: { linkedTermCount: 2, linkedTerms: [{ name: "x" }, { name: "u", resolved: { bindings: { x2: "\\mathrm{u}" } } }] },
    });
    expect(executeAiTool(ctx, "read_dictionary_entry", { kind: "term", entryId: "term-u" })).toMatchObject({
      entry: { linkedSymbol: { resolved: { bindings: { x2: "\\mathrm{u}" } } }, referenceWithSymbolMarkdown: expect.stringContaining("x2=%5Cmathrm%7Bu%7D") },
    });
    const projected = projectSelection(next, { libraryId: "lib", noteId: "demo", blockIds: ["eq"] });
    expect(projected.terms?.map(item => item.id)).toEqual(["term-u"]);
    expect(projected.terms?.[0].symbolMatch).toEqual(["x2"]);
    const generic = createTermEntry({ name: "通用说明", aliases: [], meaning: "其他含义", symbolId: "x" }, "generic");
    const scoped = projectSelection({ ...next, terms: [...next.terms!, generic] }, { libraryId: "lib", noteId: "demo", blockIds: ["eq"] });
    expect(scoped.terms?.map(item => item.id)).toEqual(["term-u"]);
    expect(planSymbolMerge({ ...start, notes: [deferredNote(noteCatalogEntry(note, []))] }, "u", "x").error).toBeTruthy();
    expect(planSymbolMerge({ ...start, symbols: [make("x"), { ...make("u"), notation: "w" + symbolPositionSuffix }] }, "u", "x").error).toBeTruthy();
  });
});
