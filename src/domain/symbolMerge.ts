import type { ResearchNotebookState, ResearchNotebookBlock, ResearchFormulaBlock } from "./researchNotebook.ts";
import { mapResearchBlocks } from "./researchBlockTree.ts";
import { symbolEntryError, type ResearchSymbolEntry } from "./researchDictionary.ts";
import { isDeferredNote } from "./researchNoteCatalog.ts";
import { invalidateResearchReviews } from "./researchNoteOrganization.ts";
import { parseMarkdownReferences, literalNodes, type MarkdownNode } from "./researchMarkdownReferences.ts";
import { positionValue } from "./researchSymbolPositions.ts";
import { dictionaryReferenceId, dictionaryReferenceKind, dictionaryReferenceUrl, termEntryError, termReferenceSelection, termSymbolBindings } from "./researchTerms.ts";
import { variableRecipeSignature } from "./researchVariableRecipes.ts";

type Plan = { state?: ResearchNotebookState; error?: string; noteCount?: number; cardCount?: number; termCount?: number };

function migrateLinks(text: string, source: ResearchSymbolEntry, target: ResearchSymbolEntry) {
  if (!/mewiki-(symbol|term):/.test(text)) return text;
  const patches: { from: number; to: number; url: string }[] = [];
  const visit = (node: MarkdownNode) => {
    if (literalNodes.has(node.type)) return;
    if ((node.type === "link" || node.type === "definition") && node.url) {
      const url = node.url;
      const direct = dictionaryReferenceKind(url) === "symbol" && dictionaryReferenceId(url) === source.id;
      if (direct || termReferenceSelection(url).symbolId === source.id) {
        const start = node.position?.start.offset, end = node.position?.end.offset;
        if (start === undefined || end === undefined) throw Error("无法定位旧符号链接，请检查笔记。");
        const raw = text.slice(start, end);
        const from = raw.indexOf(url, node.type === "link" ? (node.children?.at(-1)?.position?.end.offset ?? start) - start : 0);
        if (from < 0) throw Error("无法定位旧符号链接，请检查笔记。");
        const [base, query] = url.split("?");
        const params = new URLSearchParams(query);
        if (!direct) params.set("symbol", target.id);
        for (const slot of source.slots) {
          const other = target.slots.find(item => item.key === slot.key);
          if (!params.has(slot.key) && other?.defaultValue !== slot.defaultValue) params.set(slot.key, slot.defaultValue);
        }
        const next = (direct ? dictionaryReferenceUrl("symbol", target.id) : base) + (params.size ? "?" + params : "");
        patches.push({ from: start + from, to: start + from + url.length, url: next });
      }
    }
    node.children?.forEach(visit);
  };
  visit(parseMarkdownReferences(text).root);
  for (const patch of patches.sort((a, b) => b.from - a.from)) text = text.slice(0, patch.from) + patch.url + text.slice(patch.to);
  return text;
}

function migrateFormula(block: ResearchFormulaBlock, from: string, to: string) {
  const rebind = <T extends { entryId: string }>(value: T) => value.entryId === from ? { ...value, entryId: to } : value;
  const parts = block.parts?.map(part => part.type === "symbol" ? rebind(part) : part);
  const outputs = block.outputs?.map(output => {
    const next = rebind(output);
    const recipe = output.recipe;
    if (!recipe) return next;
    const signature = recipe.signature === variableRecipeSignature(block)
      ? variableRecipeSignature({ ...block, parts }) : recipe.signature;
    return { ...next, recipe: { ...recipe, signature, inputs: recipe.inputs.map(rebind) } };
  });
  return { ...block, ...(parts && { parts }), ...(outputs && { outputs }) };
}

/** Preview and commit share one immutable transformation. All source IDs must refer to this library. */
export function planSymbolMerge(state: ResearchNotebookState, sourceId: string, targetId: string, name?: string): Plan {
  const source = state.symbols.find(item => item.id === sourceId);
  const target = state.symbols.find(item => item.id === targetId);
  if (!source || !target || source === target || source.notation !== target.notation)
    return { error: "请选择另一个相同模板的符号。" };
  if (state.notes.some(isDeferredNote)) return { error: "正在读取本地资料库…" };
  const changed = source.slots.filter((slot, i) => positionValue(slot.defaultValue) !== positionValue(target.slots[i].defaultValue));
  const keys = changed.filter(slot => slot.key !== "x3").map(slot => slot.key);
  if (!keys.length) keys.push(...changed.map(slot => slot.key));
  const label = (name ?? target.name).trim();
  const aliases = [...new Set([target.name, source.name, ...target.aliases ?? [], ...source.aliases ?? []])]
    .filter(value => value.toLocaleLowerCase() !== label.toLocaleLowerCase());
  const combined = (left?: string, right?: string) => left === right || !right ? left : [left, source.name + " · " + right].filter(Boolean).join("\n\n");
  const merged = { ...target, name: label, aliases, tags: [...new Set([...target.tags ?? [], ...source.tags ?? []])],
    meaning: combined(target.meaning, source.meaning)!, scope: combined(target.scope, source.scope),
    unit: combined(target.unit, source.unit),
    slots: target.slots.map((slot, i) => ({ ...slot, description: combined(slot.description, source.slots[i].description) })),
  };
  const remaining = state.symbols.filter(item => item.id !== sourceId);
  const issue = symbolEntryError(merged, remaining);
  if (issue) return { error: issue };
  const symbols = remaining.map(item => item.id === targetId ? merged : item);
  const terms = state.terms?.map(term => {
    if (term.symbolId !== sourceId && term.symbolId !== targetId) return term;
    const original = term.symbolId === sourceId ? source : target;
    const values = termSymbolBindings(original, term.symbolBindings);
    const match = term.symbolMatch?.length ? term.symbolMatch : keys.filter(key => !!values[key]?.trim());
    const overrides = { ...term.symbolBindings };
    for (const key of new Set([...keys, ...match, ...changed.map(slot => slot.key)])) overrides[key] = values[key];
    return { ...term, symbolId: targetId, symbolBindings: overrides, ...(match.length && { symbolMatch: match }) };
  });
  const linked = terms?.filter(term => term.symbolId === targetId) ?? [];
  for (const term of linked) {
    const invalid = termEntryError(term, terms ?? [], symbols);
    if (invalid) return { error: invalid };
  }
  const rewrite = (value: string) => migrateLinks(value, source, target);
  const transform = (block: ResearchNotebookBlock): ResearchNotebookBlock => {
    const before = JSON.stringify(block);
    if (!before.includes("mewiki-") && block.type !== "formula") return block;
    let next = block;
    switch (block.type) {
      case "formula": next = { ...migrateFormula(block, sourceId, targetId),
        ...(block.conditions && { conditions: rewrite(block.conditions) }), ...(block.caption && { caption: rewrite(block.caption) }) }; break;
      case "callout": next = { ...block, text: rewrite(block.text), title: rewrite(block.title),
        ...(block.subtitle && { subtitle: { ...block.subtitle, text: rewrite(block.subtitle.text) } }) }; break;
      case "markdown": if (block.kind !== "code") next = { ...block, text: rewrite(block.text) }; break;
      case "heading": case "paragraph": next = { ...block, text: rewrite(block.text) }; break;
      case "list": next = { ...block, items: block.items.map(rewrite) }; break;
      case "flow": next = { ...block, steps: block.steps.map(step => ({ ...step, text: rewrite(step.text), title: rewrite(step.title) })) }; break;
      case "media": next = { ...block, ...(block.caption && { caption: rewrite(block.caption) }),
        ...(block.legacySource && { legacySource: rewrite(block.legacySource) }) }; break;
      case "citation": if (block.notes) next = { ...block, notes: rewrite(block.notes) }; break;
      case "external": case "evidence": if (block.note) next = { ...block, note: rewrite(block.note) }; break;
    }
    return JSON.stringify(next) === before ? block : next;
  };
  const stamp = new Date().toISOString(), affected: string[] = [];
  let cardCount = 0;
  try {
    const notes = state.notes.map(note => {
      const blocks = mapResearchBlocks(note.blocks, transform);
      if (blocks === note.blocks) return note;
      affected.push(note.id);
      return { ...note, blocks, updatedAt: stamp };
    });
    const theoryMaps = state.theoryMaps && { ...state.theoryMaps, documents: state.theoryMaps.documents.map(doc => {
      if (!doc.cards?.some(card => card.type === "symbol" && card.symbolId === sourceId)) return doc;
      return { ...doc, updatedAt: stamp, cards: doc.cards.map(card => {
        if (card.type !== "symbol" || card.symbolId !== sourceId) return card;
        cardCount++;
        return { ...card, symbolId: targetId, symbolBindings: termSymbolBindings(source, card.symbolBindings) };
      }) };
    }) };
    return { state: { ...state, symbols, terms, activeSymbolId: targetId, activeTermId: undefined,
      notes: invalidateResearchReviews(notes, affected), ...(theoryMaps && { theoryMaps }) },
      noteCount: affected.length, termCount: linked.length, cardCount };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "无法定位旧符号链接，请检查笔记。" };
  }
}
