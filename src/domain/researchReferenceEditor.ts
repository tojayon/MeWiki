import katex from "katex";
import { dictionaryReferenceKind, dictionaryReferenceUrl } from "./researchTerms.ts";
import { researchNoteLinkId } from "./researchNoteLinks.ts";
import { isLocationHref } from "./researchLocation.ts";
import { resolveSymbolEntry, type ResearchSymbolEntry } from "./researchDictionary.ts";
import { createReferenceDocument } from "./researchRichText.ts";
import { literalNodes, markdownLabel, parseMarkdownReferences, type MarkdownNode } from "./researchMarkdownReferences.ts";

export type ResearchReferenceKind = "term" | "symbol" | "note" | "file" | "citation" | "location";
export interface ResearchReferenceToken {
  path?: string;
  start: number; end: number; source: string; href: string; label: string; kind: ResearchReferenceKind;
}
export const referenceAssetPattern = /^webbench-asset:([a-f0-9]{64})(?:#page=([1-9]\d*))?$/;
export const referenceClipboardType = "application/x-mewiki-references+json";

export function writeResearchReferenceClipboard(clipboard: DataTransfer, source: string, readable: string, library: string | undefined, copySource: boolean) {
  clipboard.setData("text/plain", copySource ? source : readable);
  clipboard.setData(referenceClipboardType, JSON.stringify({ library, source, ...(copySource ? { readable } : {}) }));
}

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
  if (isLocationHref(href)) return "location";
  return dictionaryReferenceKind(href) ?? (parseLiteratureReference(href) ? "citation" : researchNoteLinkId(href) ? "note" : referenceAssetPattern.test(href) ? "file" : null);
}

export function standaloneResearchReferenceSource(raw: string, label: string, href: string): string {
  if (!/[\t\r\n]/.test(raw) && researchReferenceTokens(raw).length) return raw;
  const escapedLabel = label.replace(/[\r\n]+/g, " ").replace(/[\\[\]]/g, "\\$&");
  const destination = href.replace(/[\s()<>"\\]/g, char => char === "(" ? "%28" : char === ")" ? "%29" : encodeURIComponent(char));
  return `[${escapedLabel}](${destination})`;
}

/** Only known, sourced links become atoms. Positions always refer to the unmodified Markdown. */
export function researchReferenceTokens(source: string): ResearchReferenceToken[] {
  const { root, definitions } = parseMarkdownReferences(source);
  const result: ResearchReferenceToken[] = [];
  const visit = (node: MarkdownNode) => {
    if (literalNodes.has(node.type) || ["image", "imageReference", "definition"].includes(node.type)) return;
    const href = node.type === "link" ? node.url : node.type === "linkReference" ? definitions.get(node.identifier ?? "") : undefined;
    const kind = href && researchReferenceKind(href), start = node.position?.start.offset, end = node.position?.end.offset;
    if (href && kind && start !== undefined && end !== undefined) {
      const label = markdownLabel(node);
      result.push({ start, end, source: source.slice(start, end), href, kind, label,
        ...(kind === "location" ? { path: node.title || label } : {}) });
      return;
    }
    node.children?.forEach(visit);
  };
  visit(root);
  return result;
}

export { referenceEditorSchema, createReferenceDocument, referenceFragmentSource, referenceDocumentSource, referenceClipboardSource, referencePositionAt, referenceSourceOffset, referenceDocumentsEqual } from "./researchRichText.ts";
import { parseLiteratureReference } from "./researchCitation.ts";
