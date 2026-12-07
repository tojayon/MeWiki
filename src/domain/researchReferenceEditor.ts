import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import katex from "katex";
import { dictionaryReferenceKind, dictionaryReferenceUrl, formatTermReference, resolveDictionaryReference, termReferenceSelection } from "./researchTerms.ts";
import { parseResearchNoteLink, researchNoteLinkId } from "./researchNoteLinks.ts";
import { resolveResearchNoteAtom } from './researchNoteAtoms.ts';
import { resolveSymbolEntry, type ResearchSymbolEntry } from "./researchDictionary.ts";
import { createReferenceDocument } from "./researchRichText.ts";
import type { ResearchNotebookState } from "./researchNotebook.ts";

export type ResearchReferenceKind = "term" | "symbol" | "note" | "file";
export interface ResearchReferenceToken {
  start: number; end: number; source: string; href: string; label: string; kind: ResearchReferenceKind;
}
interface MarkdownNode {
  type: string; value?: string; url?: string; identifier?: string; alt?: string;
  position?: { start: { offset?: number }; end: { offset?: number } }; children?: MarkdownNode[];
}
const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath);
export const referenceAssetPattern = /^webbench-asset:([a-f0-9]{64})(?:#page=([1-9]\d*))?$/;

export function validatedInlineMathSource(tex: string, original?: { source: string; tex: string }): string | null {
  if (!tex.trim()) return null;
  const delimiter = original?.source.match(/^\$+/)?.[0] ?? "$";
  const offset = original?.source.indexOf(original.tex, delimiter.length) ?? -1;
  const source = original && offset !== -1
    ? original.source.slice(0, offset) + tex + original.source.slice(offset + original.tex.length)
    : delimiter + tex + delimiter;
  const paragraph = createReferenceDocument(source).firstChild;
  const formula = paragraph?.firstChild;
  if (formula?.type.name !== "inline_math" || formula.attrs.source !== source || formula.attrs.tex !== tex) return null;
  try {
    katex.renderToString(tex, { throwOnError: true, strict: "ignore", trust: false });
    return source;
  } catch { return null; }
}

export function editedResearchSymbolReference(entry: ResearchSymbolEntry, overrides: Record<string, string>): string {
  const bindings = { ...Object.fromEntries(entry.slots.map(slot => [slot.key, slot.defaultValue])), ...overrides };
  const original = dictionaryReferenceUrl("symbol", entry.id, bindings);
  const [base, query] = original.split("?"), parameters = new URLSearchParams(query);
  // Empty and absent differ: x2= explicitly suppresses a nonempty dictionary default.
  for (const slot of entry.slots) if (slot.defaultValue && overrides[slot.key] === "") parameters.set(slot.key, "");
  const href = parameters.size ? `${base}?${parameters}` : base;
  const label = `$${resolveSymbolEntry(entry, bindings).tex}$`.replace(/[\r\n]+/g, " ").replace(/[\\[\]]/g, "\\$&");
  return `[${label}](${href})`;
}

export function researchReferenceKind(href: string): ResearchReferenceKind | null {
  return dictionaryReferenceKind(href) ?? (researchNoteLinkId(href) ? "note" : referenceAssetPattern.test(href) ? "file" : null);
}

function parseMarkdownReferences(source: string) {
  const root = parser.parse(source) as MarkdownNode, definitions = new Map<string, string>();
  const collect = (node: MarkdownNode) => {
    if (node.type === "definition" && node.identifier && node.url && !definitions.has(node.identifier)) definitions.set(node.identifier, node.url);
    node.children?.forEach(collect);
  };
  collect(root);
  return { root, definitions };
}

const markdownLabel = (node: MarkdownNode): string => node.value ?? node.alt ?? node.children?.map(markdownLabel).join("") ?? "";
const literalNodes = new Set(["code", "inlineCode", "math", "inlineMath", "html"]);

/** Only known, sourced links become atoms. Positions always refer to the unmodified Markdown. */
export function researchReferenceTokens(source: string): ResearchReferenceToken[] {
  const { root, definitions } = parseMarkdownReferences(source);
  const result: ResearchReferenceToken[] = [];
  const visit = (node: MarkdownNode) => {
    if (literalNodes.has(node.type) || ["image", "imageReference", "definition"].includes(node.type)) return;
    const href = node.type === "link" ? node.url : node.type === "linkReference" ? definitions.get(node.identifier ?? "") : undefined;
    const kind = href && researchReferenceKind(href), start = node.position?.start.offset, end = node.position?.end.offset;
    if (href && kind && start !== undefined && end !== undefined) {
      result.push({ start, end, source: source.slice(start, end), href, kind, label: markdownLabel(node) });
      return;
    }
    node.children?.forEach(visit);
  };
  visit(root);
  return result;
}

export function escapeResearchMarkdownLabel(text: string): string {
  return text.replace(/[\r\n]+/g, " ").replace(/[\\`*_[\]<>#!|$~]/g, "\\$&");
}

function clipboardInlineMath(tex: string, inTable: boolean): string {
  const value = tex.trim().replace(/\r\n?|\n/g, " ");
  if (!value) return "";
  const delimiter = "$".repeat(Math.max(0, ...[...value.matchAll(/\$+/g)].map(run => run[0].length)) + 1);
  const padded = value.startsWith("$") || value.endsWith("$") ? ` ${value} ` : value;
  const body = inTable ? padded.replace(/(\\*)\|/g, (pipe, slashes: string) => slashes.length % 2 ? pipe : `${slashes}\\vert `) : padded;
  return delimiter + body + delimiter;
}

/** Strip MeWiki link targets using Markdown source positions, keeping surrounding Markdown verbatim. */
export function cleanResearchMarkdownReferences(source: string, state: Pick<ResearchNotebookState, "notes" | "symbols" | "terms">): string {
  const { root, definitions } = parseMarkdownReferences(source);
  const changes: { start: number; end: number; text: string }[] = [];
  const privateUrl = /^(?:mewiki-(?:term|symbol):|webbench-asset:|#research-note\/)/;
  const visit = (node: MarkdownNode, inTable = false) => {
    if (literalNodes.has(node.type)) return;
    const start = node.position?.start.offset, end = node.position?.end.offset;
    const isReference = node.type === "linkReference" || node.type === "imageReference";
    const href = isReference ? definitions.get(node.identifier ?? "") : node.url;
    if (href && privateUrl.test(href) && start !== undefined && end !== undefined) {
      let text = "";
      if (node.type !== "definition") {
        const reference = resolveDictionaryReference(href, state.symbols, state.terms);
        const noteLink = parseResearchNoteLink(href);
        const label = markdownLabel(node);
        if (reference.kind === "symbol" && reference.entry && "notation" in reference.entry) {
          const entry = reference.entry;
          const bindings = { ...Object.fromEntries(entry.slots.map(slot => [slot.key, slot.defaultValue])), ...reference.bindings };
          text = clipboardInlineMath(resolveSymbolEntry(entry, bindings).tex, inTable);
        } else if (reference.kind === "term" && reference.entry && !("notation" in reference.entry)) {
          text = escapeResearchMarkdownLabel(formatTermReference(reference.entry, termReferenceSelection(href)));
        } else if (href.startsWith("mewiki-symbol:") && node.children?.length === 1 && node.children[0].type === "inlineMath") {
          // The saved label escapes backslashes for the link wrapper.
          text = clipboardInlineMath(label.replace(/\\([\\[\]])/g, "$1"), inTable);
        } else {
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

export { referenceEditorSchema, createReferenceDocument, referenceFragmentSource, referenceDocumentSource, referenceClipboardSource, referencePositionAt, referenceSourceOffset, referenceDocumentsEqual } from "./researchRichText.ts";
