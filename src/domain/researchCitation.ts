import { normalizeMediaBlock, normalizeMediaUrl, type ResearchMediaSource } from "./researchMedia.ts";
import { escapeResearchMarkdownLabel, parseMarkdownReferences, literalNodes, type MarkdownNode } from "./researchMarkdownReferences.ts";

export const citationPublicationFields = ["volume", "issue", "pages", "articleNumber"] as const;
type CitationPublicationDetails = Partial<Record<typeof citationPublicationFields[number], string>>;
export const literatureItemTypes = ["article-journal", "article-magazine", "article-newspaper", "book", "chapter", "paper-conference", "report", "thesis", "webpage", "dataset", "patent", "preprint", "document", "other"] as const;
export type LiteratureItemType = typeof literatureItemTypes[number];
export const literatureMetadataFields = ["itemType", "citationKey", "editors", "publisher", "publisherPlace", "edition", "series", "seriesNumber", "version", "isbn", "issn", "abstract", "language", "accessedDate", "archive", "archiveLocation", "pmid", "arxivId", "shortTitle", "rights"] as const;
type LiteratureMetadataDetails = Partial<Record<typeof literatureMetadataFields[number], string>>;

export interface ResearchCitationBlock extends CitationPublicationDetails, LiteratureMetadataDetails {
  id: string;
  type: "citation";
  title?: string;
  authors?: string;
  year?: string;
  venue?: string;
  doi?: string;
  url?: string;
  notes?: string;
  pdf?: ResearchMediaSource;
  pdfName?: string;
  pdfPage?: number;
  keywords?: string[];
}

export interface ResearchCitationMetadata extends CitationPublicationDetails, LiteratureMetadataDetails {
  doi: string;
  title: string;
  authors?: string;
  year?: string;
  venue?: string;
  url?: string;
}

export type ResearchLiteratureEntry = Omit<ResearchCitationBlock, "type" | "notes" | "pdfPage">;
export type ResearchCitationItem = { id: string; page?: number };

export function normalizeLiteratureEntry(value: unknown): ResearchLiteratureEntry {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("文献内容无效。");
  const { type: _type, notes: _notes, pdfPage: _page, ...entry } = normalizeCitationBlock({ ...value, type: "citation" });
  if (entry.id.length > 256 || entry.id.includes(",")) throw new Error("文献内容无效。");
  return entry;
}

export function literatureDoiKey(doi: string | undefined) {
  return doi?.trim().toLowerCase() || "";
}

export function literatureCitationKey(value: string | undefined) {
  return value?.trim().toLocaleLowerCase() || "";
}

export function normalizeLiterature(value: unknown): ResearchLiteratureEntry[] {
  if (!Array.isArray(value)) return [];
  const ids = new Set<string>(), dois = new Set<string>();
  return value.flatMap(item => {
    try {
      const entry = normalizeLiteratureEntry(item), doi = literatureDoiKey(entry.doi);
      if (ids.has(entry.id) || doi && dois.has(doi)) return [];
      ids.add(entry.id);
      if (doi) dois.add(doi);
      return [entry];
    } catch { return []; }
  });
}

export function searchLiterature(entries: readonly ResearchLiteratureEntry[], query: string) {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return entries.slice();
  return entries.filter(entry => {
    const text = [entry.title, entry.shortTitle, entry.authors, entry.editors, entry.citationKey, entry.year, entry.venue,
      entry.doi, entry.url, entry.publisher, entry.publisherPlace, entry.isbn, entry.issn, entry.pmid, entry.arxivId,
      entry.archive, entry.archiveLocation, entry.series, entry.seriesNumber, entry.abstract, entry.keywords].join(" ").toLocaleLowerCase();
    return words.every(word => text.includes(word));
  });
}

/** True when a note contains a structured inline reference to this library entry. */
export function literatureEntryInUse(state: { notes: { blocks: unknown[] }[] }, id: string): boolean {
  const hasReference = (value: unknown): boolean => typeof value === 'string'
    ? literatureReferencesInMarkdown(value).some(reference => reference.items.some(item => item.id === id))
    : Array.isArray(value) ? value.some(hasReference)
      : !!value && typeof value === 'object' && Object.values(value).some(hasReference);
  return state.notes.some(note => hasReference(note.blocks));
}

const literaturePrefix = "mewiki-cite:";
export function parseLiteratureReference(href?: string): ResearchCitationItem[] | null {
  if (!href?.startsWith(literaturePrefix)) return null;
  const items = new URLSearchParams(href.slice(literaturePrefix.length)).getAll("ref");
  if (!items.length || items.length > 100) return null;
  const references = items.map(value => {
    const [id, page, ...extra] = value.split(",");
    if (!id || id.length > 256 || extra.length || page !== undefined && (!/^[1-9]\d*$/.test(page) || !Number.isSafeInteger(Number(page)))) return null;
    return { id, ...(page ? { page: Number(page) } : {}) };
  });
  if (references.some(item => !item) || new Set(references.map(item => item?.id)).size !== references.length) return null;
  return references as ResearchCitationItem[];
}

export function literatureReferenceMarkdown(items: readonly ResearchCitationItem[]) {
  const query = new URLSearchParams(items.map(({ id, page }) => ["ref", page ? id + "," + page : id]));
  return "[文献](" + literaturePrefix + query + ")";
}

export function literatureReferencesInMarkdown(source: string) {
  const references: { start: number; end: number; items: ResearchCitationItem[] }[] = [];
  if (!source.includes(literaturePrefix)) return references;
  const { root, definitions } = parseMarkdownReferences(source);
  const visit = (node: MarkdownNode) => {
    if (literalNodes.has(node.type)) return;
    const items = parseLiteratureReference(node.type === "link" ? node.url : node.type === "linkReference" ? definitions.get(node.identifier ?? "") : undefined);
    const start = node.position?.start.offset, end = node.position?.end.offset;
    if (items && start !== undefined && end !== undefined) references.push({ start, end, items });
    else node.children?.forEach(visit);
  };
  visit(root);
  return references;
}

export function registerLiteratureReferences(numbers: Map<string, number>, items: readonly ResearchCitationItem[]) {
  for (const { id } of items) if (!numbers.has(id)) numbers.set(id, numbers.size + 1);
}

export function literatureReferenceLabel(items: readonly ResearchCitationItem[], numbers: ReadonlyMap<string, number>, pageLabel = "p.") {
  const sorted = items.map(item => ({ ...item, number: numbers.get(item.id) })).sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity));
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const { number, page } = sorted[i];
    if (number === undefined) { parts.push("?"); continue; }
    if (page) { parts.push(pageLabel === "页" ? number + " 第 " + page + " 页" : number + " " + pageLabel + " " + page); continue; }
    let end = i;
    while (sorted[end + 1]?.number === number + end - i + 1 && !sorted[end + 1].page) end++;
    if (end - i >= 2) { parts.push(number + "–" + sorted[end].number); i = end; }
    else parts.push(String(number));
  }
  return "[" + parts.join(", ") + "]";
}

export function renderLiteratureMarkdown(source: string, entries: readonly ResearchLiteratureEntry[], heading = "参考文献", includePdf = true) {
  const references = literatureReferencesInMarkdown(source);
  if (!references.length) return source;
  const numbers = new Map<string, number>();
  for (const { items } of references) registerLiteratureReferences(numbers, items);
  let result = source;
  for (const { start, end, items } of references.reverse()) {
    result = result.slice(0, start) + literatureReferenceLabel(items, numbers, "页") + result.slice(end);
  }
  return result + "\n\n" + literatureBibliographyMarkdown(numbers, entries, heading, includePdf);
}

export function literatureBibliographyMarkdown(numbers: ReadonlyMap<string, number>, entries: readonly ResearchLiteratureEntry[], heading = "参考文献", includePdf = true) {
  if (!numbers.size) return "";
  const byId = new Map(entries.map(entry => [entry.id, entry]));
  const bibliography = [...numbers].map(([id, number]) => {
    const entry = byId.get(id);
    return "\\[" + number + "\\] " + (entry ? ieeeLiteratureEntryMarkdown(entry, includePdf) : "文献未收录");
  });
  return "## " + heading + "\n\n" + bibliography.join("\n\n");
}

export function ieeeLiteratureEntryMarkdown(entry: ResearchLiteratureEntry, includePdf = true): string {
  const authors = (entry.authors ?? "").split(/[;；]/).map(name => name.trim()).filter(Boolean);
  const author = authors.length > 6 ? authors[0] + " et al." : authors.length > 1
    ? authors.slice(0, -1).join(", ") + (authors.length > 2 ? ", and " : " and ") + authors.at(-1) : authors[0];
  const venue = entry.venue?.trim();
  const pages = entry.pages?.trim().replace(/\s*[-–—]+\s*/g, "–");
  const articleNumber = entry.articleNumber?.trim();
  const title = entry.title?.trim().replace(/[,。]$/, "");
  const safe = (value?: string) => value?.trim() ? escapeResearchMarkdownLabel(value.trim()) : undefined;
  const quotedTitle = title && "“" + escapeResearchMarkdownLabel(title) + "”";
  const linkedDoi = entry.doi && "doi: [" + escapeResearchMarkdownLabel(entry.doi) + "](" + escapeUrl(citationDoiUrl(entry.doi)) + ")";
  const year = safe(entry.year);
  const publication = venue && "*" + escapeResearchMarkdownLabel(venue) + "*";
  const pageText = pages && (pages.includes("–") ? "pp. " : "p. ") + escapeResearchMarkdownLabel(pages);
  const editors = entry.editors?.trim() && (!authors.length || entry.itemType === "chapter")
    ? escapeResearchMarkdownLabel(entry.editors.trim()) + ((entry.editors.match(/[;；]/g)?.length ?? 0) ? ", eds." : ", ed.") : undefined;
  const bookPublisher = [safe(entry.publisherPlace), safe(entry.publisher)].filter(Boolean).join(": ");
  let fields: (string | undefined)[];
  switch (entry.itemType) {
    case "book":
      fields = [author && escapeResearchMarkdownLabel(author), editors, title && "*" + escapeResearchMarkdownLabel(title) + "*",
        safe(entry.edition) && safe(entry.edition) + " ed.", bookPublisher, year, safe(entry.series) && "in " + safe(entry.series), linkedDoi];
      break;
    case "chapter":
      fields = [author && escapeResearchMarkdownLabel(author), quotedTitle, venue && "in *" + escapeResearchMarkdownLabel(venue) + "*",
        editors, bookPublisher, year, articleNumber ? undefined : pageText, articleNumber && "Art. no. " + safe(articleNumber), linkedDoi];
      break;
    case "paper-conference":
      fields = [author && escapeResearchMarkdownLabel(author), quotedTitle, venue && "in *" + escapeResearchMarkdownLabel(venue) + "*",
        year, safe(entry.volume) && "vol. " + safe(entry.volume), articleNumber ? undefined : pageText,
        articleNumber && "Art. no. " + safe(articleNumber), linkedDoi];
      break;
    case "report":
      fields = [author && escapeResearchMarkdownLabel(author), quotedTitle, safe(entry.series) && "*" + safe(entry.series) + "*",
        safe(entry.seriesNumber) && "no. " + safe(entry.seriesNumber), bookPublisher, year, linkedDoi];
      break;
    case "thesis":
      fields = [author && escapeResearchMarkdownLabel(author), quotedTitle, venue && "Thesis, " + escapeResearchMarkdownLabel(venue), bookPublisher, year, linkedDoi];
      break;
    case "webpage":
      fields = [author && escapeResearchMarkdownLabel(author), quotedTitle, publication, year,
        entry.accessedDate && "Accessed: " + safe(entry.accessedDate), linkedDoi];
      break;
    case "dataset":
      fields = [author && escapeResearchMarkdownLabel(author), quotedTitle, publication, safe(entry.version), bookPublisher, year, linkedDoi];
      break;
    case "patent":
      fields = [author && escapeResearchMarkdownLabel(author), quotedTitle, safe(entry.archiveLocation) && "Patent no. " + safe(entry.archiveLocation), year, linkedDoi];
      break;
    case "preprint":
      fields = [author && escapeResearchMarkdownLabel(author), quotedTitle, entry.arxivId && "arXiv: " + safe(entry.arxivId), year, linkedDoi];
      break;
    default:
      fields = [author && escapeResearchMarkdownLabel(author), quotedTitle, publication,
        entry.volume?.trim() && "vol. " + safe(entry.volume), entry.issue?.trim() && "no. " + safe(entry.issue),
        articleNumber ? undefined : pageText, year, articleNumber && "Art. no. " + safe(articleNumber), linkedDoi];
  }
  const citation = (fields.filter(Boolean).join(", ").replace(/”, /, ",” ") || "文献待填写").replace(/\.$/, "") + ".";
  const pdf = includePdf && entry.pdf;
  const links = [
    !entry.doi && entry.url && "[Online]. Available: [" + escapeResearchMarkdownLabel(entry.url) + "](" + escapeUrl(entry.url) + ")",
    pdf && "[PDF](" + escapeUrl(pdf.type === "asset" ? "webbench-asset:" + pdf.assetId + "#page=1" : pdf.url) + ")",
  ].filter(Boolean);
  return [citation, ...links].join(" ");
}

export function normalizeCitationDoi(value: string): string {
  let doi = value.trim().replace(/^doi:\s*/i, "");
  if (/^https?:\/\/(?:dx\.)?doi\.org\//i.test(doi)) {
    const url = new URL(doi);
    try { doi = decodeURIComponent(url.pathname.slice(1)); }
    catch { throw new Error("DOI 编码无效，请填写完整的 DOI。"); }
  }
  if (!/^10\.\d{4,9}\/[^\s<>"\\]+$/i.test(doi) || doi.length > 2048) throw new Error("请填写完整的 DOI，例如 10.1234/example，也可粘贴 doi.org 链接。");
  return doi;
}

export function normalizeCitationBlock(value: unknown): ResearchCitationBlock {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("文献内容无效。");
  const block = value as Record<string, unknown>;
  if (typeof block.id !== "string" || !block.id || block.type !== "citation") throw new Error("文献内容类型无效。");
  const result: ResearchCitationBlock = { id: block.id, type: "citation" };
  for (const field of ["title", "authors", "year", "venue", ...citationPublicationFields, ...literatureMetadataFields, "notes", "pdfName"] as const) {
    if (block[field] === undefined) continue;
    if (typeof block[field] !== "string" || block[field].length > (["notes", "abstract"].includes(field) ? 160_000 : 16_000)) throw new Error("文献字段内容无效或过长。");
    result[field] = block[field];
  }
  if (typeof result.citationKey === "string") {
    result.citationKey = result.citationKey.trim();
    if (!result.citationKey) delete result.citationKey;
  }
  if (result.itemType && !(literatureItemTypes as readonly string[]).includes(result.itemType)) throw new Error("文献类型无效。");
  if (block.keywords !== undefined) {
    if (!Array.isArray(block.keywords) || block.keywords.length > 250 || block.keywords.some(item => typeof item !== "string" || item.length > 1000)) throw new Error("文献关键词无效或过长。");
    result.keywords = [...new Set(block.keywords.map(item => item.trim()).filter(Boolean))];
  }
  if (block.doi !== undefined) {
    if (typeof block.doi !== "string") throw new Error("DOI 内容无效。");
    if (block.doi.trim()) result.doi = normalizeCitationDoi(block.doi);
  }
  if (block.url !== undefined) {
    if (typeof block.url !== "string") throw new Error("文献网址无效。");
    if (block.url.trim()) result.url = normalizeMediaUrl(block.url);
  }
  if (block.pdf !== undefined) result.pdf = normalizeMediaBlock({ id: block.id, type: "media", kind: "pdf", source: block.pdf }).source;
  if (block.pdfPage !== undefined) {
    if (!Number.isSafeInteger(block.pdfPage) || (block.pdfPage as number) < 1) throw new Error("PDF 页码必须为正整数。");
    result.pdfPage = block.pdfPage as number;
  }
  return result;
}

export function citationDoiUrl(doi: string): string {
  return `https://doi.org/${encodeURI(normalizeCitationDoi(doi)).replaceAll("#", "%23").replaceAll("?", "%3F")}`;
}

export function formatCitation(block: ResearchCitationBlock): string {
  const author = block.authors?.trim() ?? "";
  const year = block.year?.trim();
  const leading = [author, year ? `(${year})` : ""].filter(Boolean).join(" ");
  return [leading, block.title?.trim(), block.venue?.trim(), block.doi ? citationDoiUrl(block.doi) : block.url].filter(Boolean).join(". ") || "文献待填写";
}

export function citationText(block: ResearchCitationBlock): string {
  return [block.title, block.authors, block.editors, block.year, block.venue, ...citationPublicationFields.map(field => block[field]), ...literatureMetadataFields.map(field => block[field]), ...(block.keywords ?? []), block.doi, block.url, block.notes, block.pdfName, block.pdf?.type === "asset" ? `webbench-asset:${block.pdf.assetId}` : block.pdf?.url].filter(Boolean).join("\n");
}

const escapeLabel = (value: string) => value.replace(/[\\[\]]/g, "\\$&").replace(/\r?\n/g, " ");
const escapeUrl = (value: string) => value.replaceAll("(", "%28").replaceAll(")", "%29");
export function serializeCitationMarkdown(block: ResearchCitationBlock): string {
  const fields = [[block.authors?.trim(), block.year?.trim() ? `(${block.year.trim()})` : ""].filter(Boolean).join(" "), block.title?.trim(), block.venue?.trim()].filter((value): value is string => Boolean(value));
  const reference = fields.length ? fields.map(escapeLabel).join(". ") : "文献待填写";
  const links: string[] = [];
  if (block.doi) links.push(`[DOI: ${escapeLabel(block.doi)}](${escapeUrl(citationDoiUrl(block.doi))})`);
  if (block.url) links.push(`[来源网页](${escapeUrl(block.url)})`);
  if (block.pdf) {
    const source = block.pdf.type === "asset" ? `webbench-asset:${block.pdf.assetId}` : block.pdf.url;
    const url = block.pdfPage ? source.split("#")[0] + `#page=${block.pdfPage}` : source;
    const label = `${block.pdfName || "PDF 原文"}${block.pdfPage ? ` · 第 ${block.pdfPage} 页` : ""}`;
    links.push(`[${escapeLabel(label)}](${escapeUrl(url)})`);
  }
  return [reference, links.join(" · "), block.notes].filter(Boolean).join("\n\n");
}
