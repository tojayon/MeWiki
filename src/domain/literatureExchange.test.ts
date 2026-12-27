import { describe, expect, it } from 'vitest';
import { exportLiterature, mergeLiteratureImports, parseLiteratureImport, planLiteratureImport } from './literatureExchange.ts';

describe('general literature exchange', () => {
  it('skips duplicate rows, rejects empty records, and treats external numeric IDs as local to the source', () => {
    const existing = [{ id: 'local', title: '原文', doi: '10.1234/doi', citationKey: 'source' }];
    const rows = parseLiteratureImport(JSON.stringify([{}, { id: 1, title: '论文一' }, { id: '1', title: '论文二' },
      { DOI: '10.1234/DOI', title: '修改甲' }, { id: 'SOURCE', title: '修改乙' }]));
    expect(rows[0].error).toContain('标题');
    expect(planLiteratureImport(existing, rows).map(row => row.status)).toEqual(['invalid', 'add', 'add', 'update', 'duplicate']);
    const result = mergeLiteratureImports(existing, rows, new Set([0, 1, 2, 3, 4]));
    expect(result).toMatchObject({ added: 2, updated: 1 });
    expect(result.entries[0].title).toBe('修改甲');
    expect(result.entries[1].citationKey).toBeUndefined();
  });

  it('resolves BibTeX string macros and exchanges chapter and archive metadata', () => {
    const [bib] = parseLiteratureImport('% Export\n@string{pub = "Systems"}\n@article{key, title = pub # " Papers"}');
    expect(bib.entry?.title).toBe('Systems Papers');
    const chapter = { id: 'chapter', itemType: 'chapter' as const, title: '控制系统', isbn: '9780000000000', archive: 'Open',
      archiveLocation: 'A-7', arxivId: '2501.00001', articleNumber: '1234', seriesNumber: '4', year: '2025' };
    for (const format of ['csl-json', 'bibtex', 'ris'] as const) {
      expect(parseLiteratureImport(exportLiterature([chapter], format), format)[0].entry).toMatchObject(chapter);
    }
  });

  it('imports CSL-JSON records and preserves common book metadata', () => {
    const rows = parseLiteratureImport(JSON.stringify([{ id: 'source-1', type: 'book', title: 'Systems', author: [{ family: 'Li', given: 'Ming' }], editor: [{ literal: 'Editorial Group' }], publisher: 'Press', 'publisher-place': 'Shanghai', edition: '2', ISBN: '9780000000000', issued: { 'date-parts': [[2024, 5]] }, keyword: 'systems, model' }]), 'csl-json');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sourceId: 'source-1', entry: { itemType: 'book', title: 'Systems', authors: 'Ming Li', editors: 'Editorial Group', year: '2024', publisher: 'Press', publisherPlace: 'Shanghai', edition: '2', isbn: '9780000000000', keywords: ['systems', 'model'] } });
  });

  it('imports nested BibTeX and supports multiple entries and concatenated values', () => {
    const rows = parseLiteratureImport('@article{smith2024, title={A {Nested} result}, author={Smith, John and Doe, Jane}, journal={Journal of Systems}, year=2024, volume={9}, number={2}, pages={10--20}, doi={10.1234/test}}\n@book{book, title="A Book", author={Research Group}, publisher={Example Press}, year={2020}}');
    expect(rows).toHaveLength(2);
    expect(rows[0].entry).toMatchObject({ itemType: 'article-journal', title: 'A Nested result', authors: 'Smith, John; Doe, Jane', venue: 'Journal of Systems', year: '2024', pages: '10--20', doi: '10.1234/test' });
    expect(rows[1].entry).toMatchObject({ itemType: 'book', publisher: 'Example Press' });
  });

  it('imports RIS repeated people and reports an invalid record without losing valid rows', () => {
    const rows = parseLiteratureImport('TY  - JOUR\nID  - ris-1\nAU  - Jane Doe\nAU  - John Smith\nTI  - Good record\nDO  - 10.1234/good\nER  -\n\nTY  - JOUR\nTI  - Bad DOI\nDO  - invalid\nER  -', 'ris');
    expect(rows).toHaveLength(2);
    expect(rows[0].entry).toMatchObject({ itemType: 'article-journal', authors: 'Jane Doe; John Smith', title: 'Good record', doi: '10.1234/good' });
    expect(rows[1]?.error).toContain('DOI');
  });

  it('round-trips library items through the supported CSL-JSON, RIS, and BibTeX formats', () => {
    const entry = { id: 'stable-id', itemType: 'paper-conference' as const, citationKey: 'smith2025', title: 'Conference result',
      authors: 'Alice Smith; Research Group', editors: 'A. Editor', year: '2025', venue: 'Proceedings', pages: '4-8',
      doi: '10.1234/conf', keywords: ['control'], version: '2.1', shortTitle: 'Conference', accessedDate: '2025-09-01', rights: 'CC BY 4.0' };
    const noCitationKey = { id: 'local-record-id', itemType: 'document' as const, title: 'Internal document' };
    for (const format of ['csl-json', 'ris', 'bibtex'] as const) {
      const roundTrip = parseLiteratureImport(exportLiterature([entry, noCitationKey], format), format);
      expect(roundTrip).toHaveLength(2);
      expect(roundTrip[0].entry).toMatchObject({ id: entry.id, itemType: entry.itemType, citationKey: entry.citationKey, title: entry.title,
        authors: entry.authors, editors: entry.editors, year: entry.year, venue: entry.venue, pages: entry.pages, doi: entry.doi,
        version: entry.version, shortTitle: entry.shortTitle, accessedDate: entry.accessedDate, rights: entry.rights });
      expect(roundTrip[1].entry).toMatchObject({ id: noCitationKey.id, itemType: noCitationKey.itemType, title: noCitationKey.title });
      expect(roundTrip[1].entry?.citationKey).toBeUndefined();
    }
  });

  it('parses the CSL access date without treating it as the publication year', () => {
    const [row] = parseLiteratureImport(JSON.stringify({ id: 'accessed-source', type: 'webpage', title: 'Methods',
      accessed: { 'date-parts': [[2025, 9, 1]] } }), 'csl-json');
    expect(row.entry).toMatchObject({ itemType: 'webpage', accessedDate: '2025-09-01' });
    expect(row.entry?.year).toBeUndefined();
  });

  it('updates DOI, citation-key, or same-library identity matches while preserving stable IDs and PDFs', () => {
    const existing = [
      { id: 'doi-record', title: 'Old title', doi: '10.1234/shared', pdf: { type: 'url' as const, url: 'https://example.test/original.pdf' }, pdfName: 'Original PDF' },
      { id: 'key-record', title: 'Old book', citationKey: 'book2020' },
      { id: 'local-record', title: 'Unkeyed export' },
    ];
    const rows = parseLiteratureImport(JSON.stringify([
      { id: 'incoming-doi', type: 'article-journal', title: 'New title', DOI: '10.1234/shared', author: [{ literal: 'A. Writer' }] },
      { id: 'book2020', type: 'book', title: 'Updated book' },
      { 'mewiki-id': 'local-record', 'mewiki-itemType': 'document', title: 'Updated unkeyed export' },
    ]), 'csl-json');
    const merged = mergeLiteratureImports(existing, rows, new Set([0, 1, 2]));
    expect(merged).toMatchObject({ added: 0, updated: 3, entries: [
      { id: 'doi-record', title: 'New title', pdf: { type: 'url', url: 'https://example.test/original.pdf' }, pdfName: 'Original PDF' },
      { id: 'key-record', title: 'Updated book', citationKey: 'book2020' },
      { id: 'local-record', title: 'Updated unkeyed export', itemType: 'document' },
    ] });
  });

  it('rejects an import when DOI and citation key point to separate library entries', () => {
    const existing = [{ id: 'doi-record', title: 'DOI match', doi: '10.1234/shared' }, { id: 'key-record', title: 'Key match', citationKey: 'existing-key' }];
    const rows = parseLiteratureImport(JSON.stringify({ title: 'Conflicting record', DOI: '10.1234/shared', id: 'existing-key' }), 'csl-json');
    expect(() => mergeLiteratureImports(existing, rows, new Set([0]))).toThrow(/分别匹配到不同文献/);
  });
});
