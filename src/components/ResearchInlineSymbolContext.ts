import { createContext } from "react";

export const InlineSymbolDetailsContext = createContext(true);
export interface InlineSymbolEdit {
  entryId: string;
  start: number;
  end: number;
  bindings: Record<string, string>;
}

export const EditInlineSymbolContext = createContext<((target: HTMLElement, symbol?: InlineSymbolEdit) => void) | null>(null);
