import type {
  ResearchNote,
  ResearchNotebookBlock,
} from "./researchNotebook.ts";
import { flattenResearchBlocks } from "./researchBlockTree.ts";
import { blockContentReferences } from "./researchNoteEmbed.ts";

/** Body dependencies used by review invalidation and the workspace before the body is fetched. */
export interface NoteDependencies {
  formulas: string[];
  embeds: string[];
  links: string[];
  hasResults: boolean;
}
export interface NoteCatalogEntry {
  note: Omit<ResearchNote, "blocks">;
  dependencies: NoteDependencies;
}
const deferred = new WeakMap<ResearchNotebookBlock[], NoteDependencies>();

export function noteCatalogEntry(
  source: ResearchNote,
  links: Iterable<string>,
): NoteCatalogEntry {
  const { blocks, ...note } = source;
  const formulas = new Set<string>();
  const embeds = new Set<string>();
  let hasResults = false;
  for (const block of flattenResearchBlocks(blocks)) {
    for (const ref of blockContentReferences(block))
      embeds.add(ref.sourceNoteId);
    if (block.type === "formula") {
      if (block.outputs?.length) hasResults = true;
      for (const part of block.parts ?? [])
        if (part.type === "symbol" && part.source)
          formulas.add(part.source.noteId);
    }
  }
  return {
    note,
    dependencies: {
      formulas: [...formulas],
      embeds: [...embeds],
      links: [...links],
      hasResults,
    },
  };
}

/** The token survives immutable metadata edits but never crosses a serialization boundary. */
export function deferredNote({
  note,
  dependencies,
}: NoteCatalogEntry): ResearchNote {
  const blocks: ResearchNotebookBlock[] = [];
  deferred.set(blocks, dependencies);
  Object.freeze(blocks);
  return { ...note, blocks };
}
export const deferredDependencies = (note: ResearchNote) =>
  deferred.get(note.blocks);
export const isDeferredNote = (note: ResearchNote) => deferred.has(note.blocks);
