import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { formatTermReference, resolveDictionaryReference, resolveTermReferenceSymbol, termReferenceSelection } from "./researchTerms.ts";
import { parseResearchNoteLink } from "./researchNoteLinks.ts";
import { resolveResearchNoteAtom } from "./researchNoteAtoms.ts";
import { resolveSymbolEntry } from "./researchDictionary.ts";
import type { ResearchNotebookState } from "./researchNotebook.ts";

export interface MarkdownNode {
  title?: string | null;
  type: string; value?: string; url?: string; identifier?: string; alt?: string;
  position?: { start: { offset?: number }; end: { offset?: number } }; children?: MarkdownNode[];
}
const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath);

export function parseMarkdownReferences(source: string) {
  const root = parser.parse(source) as MarkdownNode, definitions = new Map<string, string>();
  const collect = (node: MarkdownNode) => {
    if (node.type === "definition" && node.identifier && node.url && !definitions.has(node.identifier)) definitions.set(node.identifier, node.url);
    node.children?.forEach(collect);
  };
  collect(root);
  return { root, definitions };
}

export const markdownLabel = (node: MarkdownNode): string => node.value ?? node.alt ?? node.children?.map(markdownLabel).join("") ?? "";
export const literalNodes = new Set(["code", "inlineCode", "math", "inlineMath", "html"]);

export function escapeResearchMarkdownLabel(text: string): string {
  return text.replace(/[\r\n]+/g, " ").replace(/[\\`*_[\]<>#!|$~]/g, "\\$&");
}

export function researchInlineMathMarkdown(tex: string, inTable = false): string {
  const value = tex.trim().replace(/\r\n?|\n/g, " ");
  if (!value) return "";
  const delimiter = "$".repeat(Math.max(0, ...[...value.matchAll(/\$+/g)].map(run => run[0].length)) + 1);
  const padded = value.startsWith("$") || value.endsWith("$") ? ` ${value} ` : value;
  const body = inTable ? padded.replace(/(\\*)\|/g, (pipe, slashes: string) => slashes.length % 2 ? pipe : `${slashes}\\vert `) : padded;
  return delimiter + body + delimiter;
}

/** Strip MeWiki link targets using Markdown source positions, keeping surrounding Markdown verbatim. */
export function cleanResearchMarkdownReferences(source: string, state: Pick<ResearchNotebookState, "notes" | "symbols" | "terms">, mode: "all" | "combined-terms" = "all"): string {
  const { root, definitions } = parseMarkdownReferences(source);
  const changes: { start: number; end: number; text: string }[] = [];
  const privateUrl = /^(?:mewiki-(?:term|symbol):|webbench-asset:|#research-note\/)/;
  const visit = (node: MarkdownNode, inTable = false) => {
    if (literalNodes.has(node.type)) return;
    const start = node.position?.start.offset, end = node.position?.end.offset;
    const isReference = node.type === "linkReference" || node.type === "imageReference";
    const href = isReference ? definitions.get(node.identifier ?? "") : node.url;
    const combination = mode === "combined-terms" && (node.type === "link" || node.type === "linkReference") && !!termReferenceSelection(href).symbolId;
    if (href && (mode === "all" ? privateUrl.test(href) : combination) && start !== undefined && end !== undefined) {
      let text = "";
      if (node.type !== "definition") {
        const reference = resolveDictionaryReference(href, state.symbols, state.terms);
        const noteLink = parseResearchNoteLink(href);
        const label = markdownLabel(node);
        if (reference.kind === "symbol" && reference.entry && "notation" in reference.entry) {
          const entry = reference.entry;
          const bindings = { ...Object.fromEntries(entry.slots.map(slot => [slot.key, slot.defaultValue])), ...reference.bindings };
          text = researchInlineMathMarkdown(resolveSymbolEntry(entry, bindings).tex, inTable);
        } else if (reference.kind === "term" && reference.entry && !("notation" in reference.entry)) {
          const selection = termReferenceSelection(href);
          const attached = resolveTermReferenceSymbol(selection, state.symbols);
          text = escapeResearchMarkdownLabel(formatTermReference(reference.entry, selection));
          if (combination && !attached?.tex.trim()) return;
          if (attached?.tex.trim()) text += ` ${researchInlineMathMarkdown(attached.tex, inTable)}`;
        } else if (href.startsWith("mewiki-symbol:") && node.children?.length === 1 && node.children[0].type === "inlineMath") {
          // The saved label escapes backslashes for the link wrapper.
          text = researchInlineMathMarkdown(label.replace(/\\([\\[\]])/g, "$1"), inTable);
        } else {
          if (combination) return;
          const note = noteLink && state.notes.find(note => note.id === noteLink.noteId);
          const noteTitle = noteLink?.atom ? note && resolveResearchNoteAtom(note.blocks, noteLink.atom)?.title : note && note.title;
          text = escapeResearchMarkdownLabel(noteTitle || (privateUrl.test(label) ? "" : label));
        }
      }
      changes.push({ start, end, text });
      return;
    }
    node.children?.forEach(child => visit(child, inTable || node.type === "tableCell"));
  };
  visit(root);
  let offset = 0;
  let last = "";
  const chunks = changes.sort((a, b) => a.start - b.start).map(({ start, end, text }) => {
    const shared = source.slice(offset, start);
    const before = text.startsWith("$") && (shared.at(-1) ?? last) === "$" ? " " : "";
    const after = text.endsWith("$") && source[end] === "$" ? " " : "";
    const chunk = shared + before + text + after;
    last = chunk.at(-1) ?? last;
    offset = end;
    return chunk;
  });
  return chunks.join("") + source.slice(offset);
}
