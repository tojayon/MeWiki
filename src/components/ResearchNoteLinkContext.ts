import { createContext } from "react";
import type { ResearchNote, ResearchNotebookState } from "../domain/researchNotebook.ts";
import type { ResearchSymbolEntry } from "../domain/researchDictionary.ts";
import type { ResearchTermEntry } from "../domain/researchTerms.ts";
import type { ResearchNoteAtomAddress } from '../domain/researchNoteAtoms.ts';

export const ResearchNoteLinkContext = createContext<{
  notes: readonly ResearchNote[];
  symbols: readonly ResearchSymbolEntry[];
  terms: readonly ResearchTermEntry[];
  sourceNoteId: string;
  state: ResearchNotebookState;
  citationNumbers?: ReadonlyMap<string, number>;
  staticCitations?: boolean;
  openNote: (noteId: string, blockId?: string, source?: HTMLElement, atom?: ResearchNoteAtomAddress) => void;
  openProductModule?: (id: string) => void;
} | null>(null);
