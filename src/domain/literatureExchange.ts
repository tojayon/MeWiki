import { literatureCitationKey, literatureDoiKey, literatureItemTypes, normalizeCitationDoi, normalizeLiteratureEntry, type LiteratureItemType, type ResearchLiteratureEntry } from './researchCitation.ts';

export type LiteratureExchangeFormat = 'auto' | 'bibtex' | 'ris' | 'csl-json';
export interface LiteratureImportRow { entry?: ResearchLiteratureEntry; sourceId?: string; error?: string }
export interface LiteratureImportResult { entries: ResearchLiteratureEntry[]; added: number; updated: number }
export const LITERATURE_IMPORT_MAX_CHARS = 5_000_000;

export function literatureImportKeys(entry: ResearchLiteratureEntry): string[] {
  const keys: string[] = [];
  const doi = literatureDoiKey(entry.doi), citationKey = literatureCitationKey(entry.citationKey);
  if (entry.id) keys.push(`id:${entry.id}`);
  if (doi) keys.push(`doi:${doi}`);
  if (citationKey) keys.push(`key:${citationKey}`);
  return keys;
}

/** Preview and apply use the same index. An input row can never silently overwrite another row. */
export function planLiteratureImport(entries: readonly ResearchLiteratureEntry[], rows: readonly LiteratureImportRow[]) {
  const byKey = new Map<string, number | null>();
  entries.forEach((entry, position) => {
    for (const key of literatureImportKeys(entry)) byKey.set(key, byKey.has(key) ? null : position);
  });
  const seen = new Set<string>(), matched = new Set<number>();
  return rows.map(row => {
    if (!row.entry || row.error) return { status: 'invalid' as const };
    const keys = literatureImportKeys(row.entry);
    const matches = new Set(keys.map(key => byKey.get(key)).filter(position => position !== undefined));
    if (matches.size > 1 || matches.has(null)) return { status: 'conflict' as const };
    const position = matches.values().next().value;
    if (keys.some(key => seen.has(key)) || position != null && matched.has(position)) return { status: 'duplicate' as const };
    keys.forEach(key => seen.add(key));
    if (position == null) return { status: 'add' as const };
    matched.add(position);
    return { status: 'update' as const, position };
  });
}

export function mergeLiteratureImports(entries: readonly ResearchLiteratureEntry[], rows: readonly LiteratureImportRow[], selected: ReadonlySet<number>): LiteratureImportResult {
  const next = [...entries], plan = planLiteratureImport(entries, rows);
  let added = 0, updated = 0;
  for (const [index, match] of plan.entries()) {
    if (!selected.has(index)) continue;
    const incoming = rows[index].entry;
    if (match.status === 'conflict') throw new Error('导入条目的 DOI 和引用键分别匹配到不同文献，请先修正题录后重试。');
    if (!incoming || match.status === 'invalid' || match.status === 'duplicate') continue;
    if (match.status === 'update') {
      const existing = next[match.position];
      next[match.position] = normalizeLiteratureEntry({ ...existing, ...incoming, id: existing.id,
        pdf: existing.pdf, pdfName: existing.pdfName });
      updated++;
    } else {
      next.push(incoming);
      added++;
    }
  }
  return { entries: next, added, updated };
}

const typeFromCsl: Record<string, LiteratureItemType> = {
  article: 'article-journal', 'article-journal': 'article-journal', 'article-magazine': 'article-magazine', 'article-newspaper': 'article-newspaper',
  book: 'book', chapter: 'chapter', 'paper-conference': 'paper-conference', report: 'report', thesis: 'thesis', 'webpage': 'webpage',
  dataset: 'dataset', patent: 'patent', manuscript: 'preprint', 'post-weblog': 'webpage', 'entry-encyclopedia': 'chapter', 'entry-dictionary': 'chapter',
};
const cslFromType: Record<LiteratureItemType, string> = {
  'article-journal': 'article-journal', 'article-magazine': 'article-magazine', 'article-newspaper': 'article-newspaper', book: 'book', chapter: 'chapter',
  'paper-conference': 'paper-conference', report: 'report', thesis: 'thesis', webpage: 'webpage', dataset: 'dataset', patent: 'patent',
  preprint: 'manuscript', document: 'article', other: 'article',
};
const first = (...values: unknown[]): unknown => values.find(value => value !== undefined && value !== null && value !== '');
const str = (value: unknown): string | undefined => typeof value === 'string' ? value.trim() || undefined : typeof value === 'number' ? String(value) : undefined;
function cslPeople(value: unknown): string | undefined {
  if (!Array.isArray(value)) return str(value);
  const people = value.map(person => {
    if (typeof person === 'string') return person.trim();
    if (!person || typeof person !== 'object') return '';
    const item = person as Record<string, unknown>;
    return str(item.literal) ?? [str(item.given), str(item.family)].filter(Boolean).join(' ');
  }).filter(Boolean);
  return people.length ? people.join('; ') : undefined;
}
function cslDate(value: unknown): string | undefined {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (!value || typeof value !== 'object') return undefined;
  const parts = (value as Record<string, unknown>)['date-parts'];
  if (Array.isArray(parts) && Array.isArray(parts[0])) return parts[0].map((part, index) => String(part).padStart(index === 0 ? 4 : 2, '0')).join('-');
  return str((value as Record<string, unknown>).raw);
}
function cslDateValue(value?: string) {
  if (!value?.trim()) return undefined;
  const date = value.trim();
  const match = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/.exec(date);
  return match ? { 'date-parts': [[Number(match[1]), ...(match[2] ? [Number(match[2])] : []), ...(match[3] ? [Number(match[3])] : [])]] }
    : { raw: date };
}
function yearOf(value: unknown): string | undefined { return str(value)?.match(/\b(?:1\d{3}|2\d{3})(?:\b|(?=-))/)?.[0]; }
function normalizedEntry(value: Record<string, unknown>, sourceId?: string): ResearchLiteratureEntry {
  const rawDoi = str(first(value.DOI, value.doi));
  const rawUrl = str(first(value.URL, value.url));
  const author = cslPeople(first(value.author, value.authors, value.AU, value.A1));
  const editors = cslPeople(first(value.editor, value.editors, value.ED, value.A2));
  const issued = cslDate(first(value.issued, value.published, value.date, value.year, value.PY, value.Y1, value.DA));
  const pages = str(first(value.page, value.pages));
  const pageRange = pages ?? ([str(first(value['page-first'], value.SP)), str(first(value['page-last'], value.EP))].filter(Boolean).join('-') || undefined);
  const keywords = first(value.keyword, value.keywords, value.KW);
  const title = str(first(value.title, value.TI, value.T1));
  const containerTitle = str(first(value['container-title'], value['journalAbbreviation'], value.venue, value.JF, value.JO, value.T2, value.T3));
  let doi: string | undefined;
  if (rawDoi) doi = normalizeCitationDoi(rawDoi);
  let url: string | undefined;
  if (rawUrl) url = rawUrl;
  if (!title && !doi) throw new Error('请填写文献标题或 DOI。');
  const suppliedItemType = str(first(value['mewiki-itemType'], value.mewiki_item_type, value['MEWIKI-ITEMTYPE']));
  const itemType = suppliedItemType && (literatureItemTypes as readonly string[]).includes(suppliedItemType)
    ? suppliedItemType as LiteratureItemType : typeFromCsl[str(first(value.type, value.TY))?.toLowerCase() ?? ''] ?? 'other';
  const localId = str(first(value['mewiki-id'], value.mewiki_id, value['MEWIKI-ID']));
  const explicitCitationKey = str(first(value['mewiki-citationKey'], value.mewiki_citation_key, value['MEWIKI-CITEKEY']));
  // Preserve a MeWiki record identity across its own exchange formats. For ordinary CSL,
  // BibTeX, and RIS files, the source record ID remains a useful citation key.
  const citationKey = explicitCitationKey ?? str(value['citation-key']) ?? (!localId && sourceId && !/^\d+$/.test(sourceId) ? sourceId : undefined);
  const book = itemType === 'book' || itemType === 'chapter';
  const isbn = str(first(value.ISBN, value.isbn, book ? value.SN : undefined));
  const issn = str(first(value.ISSN, value.issn, book ? undefined : value.SN));
  const data = {
    id: localId ?? crypto.randomUUID(), itemType, ...(citationKey ? { citationKey } : {}), ...(title ? { title } : {}), ...(author ? { authors: author } : {}), ...(editors ? { editors } : {}),
    ...(yearOf(issued) ? { year: yearOf(issued) } : {}), ...(containerTitle ? { venue: containerTitle } : {}),
    ...(str(first(value.volume, value.VL)) ? { volume: str(first(value.volume, value.VL)) } : {}),
    ...(str(first(value.issue, value.number, value.IS)) ? { issue: str(first(value.issue, value.number, value.IS)) } : {}),
    ...(pageRange ? { pages: pageRange } : {}), ...(str(first(value['article-number'], value.articleNumber, value.article_number)) ? { articleNumber: str(first(value['article-number'], value.articleNumber, value.article_number)) } : {}),
    ...(doi ? { doi } : {}), ...(url ? { url } : {}),
    ...(str(first(value.publisher, value.PB)) ? { publisher: str(first(value.publisher, value.PB)) } : {}),
    ...(str(first(value['publisher-place'], value.publisherPlace, value['publisherLocation'], value.CY)) ? { publisherPlace: str(first(value['publisher-place'], value.publisherPlace, value['publisherLocation'], value.CY)) } : {}),
    ...(str(first(value.edition, value.ET)) ? { edition: str(first(value.edition, value.ET)) } : {}),
    ...(str(first(value['collection-title'], value.series, value.T3)) ? { series: str(first(value['collection-title'], value.series, value.T3)) } : {}),
    ...(str(first(value['collection-number'], value.seriesNumber)) ? { seriesNumber: str(first(value['collection-number'], value.seriesNumber)) } : {}),
    ...(str(first(value.version, value.VER)) ? { version: str(first(value.version, value.VER)) } : {}),
    ...(isbn ? { isbn } : {}), ...(issn ? { issn } : {}),
    ...(str(first(value.abstract, value.AB, value.N2)) ? { abstract: str(first(value.abstract, value.AB, value.N2)) } : {}),
    ...(str(first(value.language, value.LA)) ? { language: str(first(value.language, value.LA)) } : {}),
    ...(str(first(value.accessedDate, value.urldate)) ?? cslDate(value.accessed) ?? str(value.Y2) ? { accessedDate: str(first(value.accessedDate, value.urldate)) ?? cslDate(value.accessed) ?? str(value.Y2) } : {}),
    ...(str(value.archive) ? { archive: str(value.archive) } : {}),
    ...(str(first(value['archive-location'], value.archive_location, value.archiveLocation, value.AN)) ? { archiveLocation: str(first(value['archive-location'], value.archive_location, value.archiveLocation, value.AN)) } : {}),
    ...(str(first(value.PMID, value.pmid)) ? { pmid: str(first(value.PMID, value.pmid)) } : {}),
    ...(str(first(value.arXiv, value.arxiv, value.arxivId, value.eprint)) ? { arxivId: str(first(value.arXiv, value.arxiv, value.arxivId, value.eprint)) } : {}),
    ...(str(first(value['short-title'], value.shortTitle)) ? { shortTitle: str(first(value['short-title'], value.shortTitle)) } : {}),
    ...(str(first(value.rights, value.RI)) ? { rights: str(first(value.rights, value.RI)) } : {}),
    ...(Array.isArray(keywords) ? { keywords: keywords.map(str).filter((item): item is string => !!item) } : typeof keywords === 'string' ? { keywords: keywords.split(/[;,；，]/).map(item => item.trim()).filter(Boolean) } : {}),
  };
  return normalizeLiteratureEntry(data);
}

function detect(text: string): Exclude<LiteratureExchangeFormat, 'auto'> {
  const value = text.trim();
  if (/^\s*@[\w-]+\s*[{(]/m.test(value)) return 'bibtex';
  if (/^TY\s{1,3}-/m.test(value)) return 'ris';
  return 'csl-json';
}
function splitTopLevel(value: string, separator: string): string[] {
  const result: string[] = []; let start = 0, depth = 0, quote = false, escaped = false;
  for (let index = 0; index < value.length; index++) {
    const char = value[index];
    if (escaped) { escaped = false; continue; }
    if (char === '\\') { escaped = true; continue; }
    if (char === '"' && depth === 0) quote = !quote;
    if (!quote && char === '{') depth++;
    if (!quote && char === '}') depth--;
    if (!quote && depth === 0 && char === separator) { result.push(value.slice(start, index).trim()); start = index + 1; }
  }
  result.push(value.slice(start).trim()); return result.filter(Boolean);
}
function bibtexRecords(source: string): { type: string; key: string; fields: Record<string, unknown> }[] {
  const records: { type: string; key: string; fields: Record<string, unknown> }[] = [], macros: Record<string, string> = {};
  let index = 0;
  while ((index = source.indexOf('@', index)) !== -1) {
    const typeStart = index + 1; let open = typeStart;
    while (open < source.length && /[\w-]/.test(source[open])) open++;
    const type = source.slice(typeStart, open).toLowerCase();
    while (/\s/.test(source[open] ?? '')) open++;
    if (source[open] !== '{' && source[open] !== '(') { index = open + 1; continue; }
    const closing = source[open] === '{' ? '}' : ')'; let cursor = open + 1, depth = 1, quoted = false, escaped = false;
    for (; cursor < source.length; cursor++) {
      const char = source[cursor];
      if (escaped) { escaped = false; continue; }
      if (char === '\\') { escaped = true; continue; }
      if (char === '"') quoted = !quoted;
      if (!quoted && char === source[open]) depth++;
      if (!quoted && char === closing && --depth === 0) break;
    }
    if (cursor >= source.length) throw new Error('BibTeX 条目括号未闭合。');
    const body = source.slice(open + 1, cursor), parts = splitTopLevel(body, ',');
    const key = type === 'string' ? '' : (parts.shift() ?? '').trim(); const fields: Record<string, unknown> = {};
    for (const part of parts) {
      const equals = part.indexOf('='); if (equals < 0) continue;
      const field = part.slice(0, equals).trim().toLowerCase();
      if (!/^[\w-]+$/.test(field)) continue;
      const terms = splitTopLevel(part.slice(equals + 1), '#').map(term => {
        let item = term.trim();
        if ((item.startsWith('{') && item.endsWith('}')) || (item.startsWith('"') && item.endsWith('"'))) item = item.slice(1, -1);
        else if (macros[item.toLowerCase()] !== undefined) item = macros[item.toLowerCase()];
        return item.replace(/\\([%&#_$])/g, '$1').replace(/~+/g, ' ');
      });
      fields[field] = terms.join('');
    }
    if (type === 'string') { for (const [field, value] of Object.entries(fields)) macros[field] = String(value); }
    else if (!['comment', 'preamble'].includes(type)) records.push({ type, key, fields });
    index = cursor + 1;
  }
  return records;
}
const bibTypes: Record<string, string> = { article: 'article-journal', inproceedings: 'paper-conference', conference: 'paper-conference', incollection: 'chapter', inbook: 'chapter', book: 'book', booklet: 'book', manual: 'document', techreport: 'report', report: 'report', mastersthesis: 'thesis', phdthesis: 'thesis', thesis: 'thesis', online: 'webpage', misc: 'other', dataset: 'dataset', patent: 'patent', unpublished: 'preprint' };
function bibtexToRecord(record: { type: string; key: string; fields: Record<string, unknown> }): Record<string, unknown> {
  const item = record.fields;
  const people = (value: unknown) => typeof value === 'string' ? splitBibPeople(value).join('; ') : value;
  return { ...item, type: bibTypes[record.type] ?? 'other', id: undefined, sourceId: record.key,
    title: str(item.title)?.replace(/[{}]/g, ''), author: people(item.author), editor: people(item.editor),
    'container-title': first(item.journal, item.booktitle, item.school, item.institution),
    'publisher-place': item.address, page: item.pages, 'article-number': item.eid,
    DOI: item.doi, URL: item.url, abstract: item.abstract, keyword: item.keywords,
    ISBN: item.isbn, ISSN: item.issn, arxiv: item.eprint, archive: item.archiveprefix, 'archive-location': item.archive_location, seriesNumber: item.seriesnumber,
    'mewiki-id': item.mewiki_id, 'mewiki-citationKey': item.mewiki_citation_key, 'mewiki-itemType': item.mewiki_item_type,
    'short-title': item.shorttitle, accessedDate: item.urldate, rights: item.rights, PMID: item.pmid,
  };
}
function splitBibPeople(value: string) {
  const result: string[] = []; let start = 0, depth = 0;
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '{') depth++;
    else if (value[i] === '}') depth--;
    else if (!depth && /\band\b/i.test(value.slice(i, i + 3)) && (i === 0 || /\s/.test(value[i - 1])) && (i + 3 === value.length || /\s/.test(value[i + 3]))) {
      result.push(value.slice(start, i).replace(/[{}]/g, '').trim()); start = i + 3; i += 2;
    }
  }
  result.push(value.slice(start).replace(/[{}]/g, '').trim()); return result.filter(Boolean);
}
function risRecords(source: string): { type: string; fields: Record<string, unknown> }[] {
  const result: { type: string; fields: Record<string, unknown> }[] = []; let current: { type: string; fields: Record<string, unknown> } | undefined, last = '';
  const assign = (fields: Record<string, unknown>, key: string, value: string) => {
    const repeated = ['AU', 'A1', 'A2', 'ED', 'KW'];
    if (repeated.includes(key)) fields[key] = [...(Array.isArray(fields[key]) ? fields[key] as string[] : []), value]; else fields[key] = value;
  };
  for (const line of source.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const match = /^([A-Z0-9]{2})\s{1,3}-\s?(.*)$/.exec(line);
    if (!match) { if (current && last && line.trim()) current.fields[last] = String(current.fields[last]) + ' ' + line.trim(); continue; }
    const [, key, value] = match;
    if (key === 'TY') { if (current) result.push(current); current = { type: value, fields: {} }; last = ''; }
    else if (key === 'ER') { if (current) result.push(current); current = undefined; last = ''; }
    else if (current) { assign(current.fields, key, value); last = key; }
  }
  if (current) result.push(current); return result;
}
const risTypes: Record<string, string> = { JOUR: 'article-journal', JFULL: 'article-journal', MGZN: 'article-magazine', NEWS: 'article-newspaper', BOOK: 'book', CHAP: 'chapter', CONF: 'paper-conference', CPAPER: 'paper-conference', RPRT: 'report', THES: 'thesis', ELEC: 'webpage', WEB: 'webpage', DATA: 'dataset', PAT: 'patent', UNPB: 'preprint' };
function risToRecord(record: { type: string; fields: Record<string, unknown> }): Record<string, unknown> {
  const f = record.fields;
  return { type: risTypes[record.type.toUpperCase()] ?? 'other', title: first(f.TI, f.T1), author: first(f.AU, f.A1), editor: first(f.ED, f.A2),
    'container-title': first(f.JF, f.JO, f.T2, f.T3), PY: first(f.PY, f.Y1), volume: f.VL, issue: f.IS, SP: f.SP, EP: f.EP, DOI: f.DO, URL: f.UR,
    publisher: f.PB, CY: f.CY, edition: f.ET, version: f.M1, SN: f.SN, abstract: first(f.AB, f.N2), KW: f.KW, language: f.LA, 'archive-location': f.AN,
    arxivId: first(f.AX, f.M3), PMID: f.PM, sourceId: f.ID, accessedDate: f.Y2, archive: f.DB,
    series: f.T3, seriesNumber: f.NV, shortTitle: f.ST,
    'mewiki-id': typeof f.C1 === 'string' && f.C1.startsWith('MEWIKI-ID:') ? f.C1.slice(10) : undefined,
    'mewiki-citationKey': typeof f.C2 === 'string' && f.C2.startsWith('MEWIKI-CITEKEY:') ? f.C2.slice(15) : undefined,
    'mewiki-itemType': typeof f.C3 === 'string' && f.C3.startsWith('MEWIKI-ITEMTYPE:') ? f.C3.slice(16) : undefined,
    articleNumber: typeof f.C4 === 'string' && f.C4.startsWith('MEWIKI-ARTICLE:') ? f.C4.slice(15) : undefined,
    rights: typeof f.N1 === 'string' && f.N1.startsWith('MEWIKI-RIGHTS:') ? f.N1.slice(14) : undefined };
}
function parseCsl(source: string): Record<string, unknown>[] {
  const value: unknown = JSON.parse(source);
  const records = Array.isArray(value) ? value : value && typeof value === 'object' && Array.isArray((value as Record<string, unknown>).items) ? (value as { items: unknown[] }).items : [value];
  if (records.some(item => !item || typeof item !== 'object' || Array.isArray(item))) throw new Error('CSL-JSON 中包含无效记录。');
  return records as Record<string, unknown>[];
}

export function parseLiteratureImport(input: string, requested: LiteratureExchangeFormat = 'auto'): LiteratureImportRow[] {
  const source = input.replace(/^\uFEFF/, '').trim();
  if (!source) return [];
  if (source.length > LITERATURE_IMPORT_MAX_CHARS) throw new Error('导入内容超过 5 MB，请拆分后再导入。');
  const format = requested === 'auto' ? detect(source) : requested;
  let records: Record<string, unknown>[];
  if (format === 'csl-json') records = parseCsl(source);
  else if (format === 'bibtex') records = bibtexRecords(source).map(bibtexToRecord);
  else records = risRecords(source).map(risToRecord);
  if (records.length > 10000) throw new Error('单次最多导入 10000 条文献。');
  if (!records.length) throw new Error(format === 'bibtex' ? '没有找到 BibTeX 文献条目。' : format === 'ris' ? '没有找到 RIS 文献条目。' : '没有找到文献记录。');
  return records.map(record => {
    const sourceId = str(record.sourceId ?? record.id);
    try { return { entry: normalizedEntry(record, sourceId), ...(sourceId ? { sourceId } : {}) }; }
    catch (cause) { return { ...(sourceId ? { sourceId } : {}), error: cause instanceof Error ? cause.message : '文献记录无效。' }; }
  });
}

export function exportLiterature(entries: readonly ResearchLiteratureEntry[], format: Exclude<LiteratureExchangeFormat, 'auto'>): string {
  if (format === 'csl-json') return JSON.stringify(entries.map(entry => ({
    id: entry.citationKey || entry.id, type: cslFromType[(entry.itemType as LiteratureItemType) ?? 'other'],
    'mewiki-id': entry.id, 'mewiki-citationKey': entry.citationKey, 'mewiki-itemType': entry.itemType, title: entry.title,
    author: entry.authors?.split(/[;；]/).map(name => ({ literal: name.trim() })).filter(item => item.literal), editor: entry.editors?.split(/[;；]/).map(name => ({ literal: name.trim() })).filter(item => item.literal),
    issued: cslDateValue(entry.year),
    'container-title': entry.venue, volume: entry.volume, issue: entry.issue, page: entry.pages, 'article-number': entry.articleNumber,
    DOI: entry.doi, URL: entry.url, publisher: entry.publisher, 'publisher-place': entry.publisherPlace, edition: entry.edition,
    'collection-title': entry.series, 'collection-number': entry.seriesNumber, version: entry.version, ISBN: entry.isbn, ISSN: entry.issn,
    abstract: entry.abstract, language: entry.language, accessed: cslDateValue(entry.accessedDate),
    'archive': entry.archive, 'archive_location': entry.archiveLocation, PMID: entry.pmid, 'arXiv': entry.arxivId,
    'short-title': entry.shortTitle, rights: entry.rights, keyword: entry.keywords?.join(', '),
  })), null, 2);
  if (format === 'ris') return entries.map(entry => {
    const lines = [`TY  - ${Object.entries(risTypes).find(([, type]) => type === entry.itemType)?.[0] ?? 'GEN'}`];
    const add = (key: string, value?: string) => { if (value) lines.push(`${key}  - ${value.replace(/[\r\n]+/g, ' ')}`); };
    add('ID', entry.citationKey || entry.id); (entry.authors ?? '').split(/[;；]/).map(item => item.trim()).filter(Boolean).forEach(item => add('AU', item));
    (entry.editors ?? '').split(/[;；]/).map(item => item.trim()).filter(Boolean).forEach(item => add('ED', item));
    add('TI', entry.title); add('T2', entry.venue); add('PY', entry.year); add('VL', entry.volume); add('IS', entry.issue);
    add('SP', entry.pages); add('DO', entry.doi); add('UR', entry.url); add('PB', entry.publisher); add('CY', entry.publisherPlace);
    add('ET', entry.edition); add('M1', entry.version); add('SN', entry.isbn || entry.issn); add('AB', entry.abstract); entry.keywords?.forEach(item => add('KW', item));
    add('LA', entry.language); add('AN', entry.archiveLocation); add('PM', entry.pmid); add('M3', entry.arxivId); add('Y2', entry.accessedDate);
    add('DB', entry.archive); add('T3', entry.series); add('NV', entry.seriesNumber); add('ST', entry.shortTitle);
    add('C1', `MEWIKI-ID:${entry.id}`); add('C2', entry.citationKey ? `MEWIKI-CITEKEY:${entry.citationKey}` : undefined);
    add('C3', entry.itemType ? `MEWIKI-ITEMTYPE:${entry.itemType}` : undefined); add('N1', entry.rights ? `MEWIKI-RIGHTS:${entry.rights}` : undefined);
    add('C4', entry.articleNumber ? `MEWIKI-ARTICLE:${entry.articleNumber}` : undefined);
    lines.push('ER  -'); return lines.join('\n');
  }).join('\n\n');
  return entries.map(entry => {
    const bibType = entry.itemType === 'article-journal' ? 'article' : entry.itemType === 'paper-conference' ? 'inproceedings' : entry.itemType === 'chapter' ? 'incollection'
      : entry.itemType === 'thesis' ? 'phdthesis' : entry.itemType === 'webpage' ? 'online' : entry.itemType === 'dataset' ? 'dataset' : entry.itemType === 'patent' ? 'patent'
        : entry.itemType === 'book' ? 'book' : entry.itemType === 'report' ? 'techreport' : 'misc';
    const fields: [string, string | undefined][] = [
    ['title', entry.title], ['author', entry.authors?.split(/[;；]/).map(item => item.trim()).filter(Boolean).join(' and ')], ['editor', entry.editors?.split(/[;；]/).map(item => item.trim()).filter(Boolean).join(' and ')],
      ['year', entry.year], ['journal', !['paper-conference', 'chapter'].includes(entry.itemType ?? '') ? entry.venue : undefined], ['booktitle', ['paper-conference', 'chapter'].includes(entry.itemType ?? '') ? entry.venue : undefined],
      ['volume', entry.volume], ['number', entry.issue], ['seriesnumber', entry.seriesNumber], ['pages', entry.pages], ['eid', entry.articleNumber], ['doi', entry.doi], ['url', entry.url],
      ['publisher', entry.publisher], ['address', entry.publisherPlace], ['edition', entry.edition], ['series', entry.series], ['version', entry.version], ['isbn', entry.isbn], ['issn', entry.issn],
      ['abstract', entry.abstract], ['language', entry.language], ['keywords', entry.keywords?.join(', ')], ['eprint', entry.arxivId], ['archiveprefix', entry.archive], ['archive_location', entry.archiveLocation], ['pmid', entry.pmid],
      ['shorttitle', entry.shortTitle], ['urldate', entry.accessedDate], ['rights', entry.rights], ['mewiki_id', entry.id],
      ['mewiki_citation_key', entry.citationKey], ['mewiki_item_type', entry.itemType],
    ];
    const key = (entry.citationKey || entry.id).replace(/[^\w:-]/g, '_');
    return `@${bibType}{${key},\n${fields.filter(([, value]) => value).map(([field, value]) => `  ${field} = {${String(value).replace(/[{}]/g, '')}}`).join(',\n')}\n}`;
  }).join('\n\n');
}
