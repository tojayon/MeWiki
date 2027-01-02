import type { ResearchNote, ResearchNotebookBlock, ResearchNotebookState } from '../domain/researchNotebook.ts';
import { findResearchBlock, flattenResearchBlocks, mapResearchBlocks } from '../domain/researchBlockTree.ts';
import { blockContentReferences, noteEmbedBlockLabel, noteEmbedSelectionError, orderedNoteEmbedIds, resolveNoteEmbed } from '../domain/researchNoteEmbed.ts';
import { dictionaryReferenceBindings, dictionaryReferenceId, dictionaryReferenceKind, termForSymbol, termReferenceSelection, termSymbolBindings } from '../domain/researchTerms.ts';
import { cleanResearchMarkdownReferences, literalNodes, parseMarkdownReferences, type MarkdownNode } from '../domain/researchMarkdownReferences.ts';
import { formulaPartsToTex } from '../domain/researchDictionary.ts';
import { parseResearchNoteLink } from '../domain/researchNoteLinks.ts';
import { parseLiteratureReference } from '../domain/researchCitation.ts';
import { validResearchLinkId } from '../domain/researchNoteAtoms.ts';
import { assertResearchLibraryNotebook } from '../state/researchLibraryFile.ts';

export type SelectionAddress = { libraryId: string; noteId: string; blockIds: string[] };
export type NativeSelection = SelectionAddress & {
  version: 1; title: string; excerpt: string; content: string; digest: string;
};
export type SelectionResult = { kind: 'link'; address: SelectionAddress } | { kind: 'content'; selection: NativeSelection };

const identifier = (id: unknown): id is string => validResearchLinkId(id) && !!id.trim() && id.length <= 512;
export function selectionAddress(value: unknown, link = false): SelectionAddress {
  const item = value as Partial<SelectionAddress> | null;
  if (!identifier(item?.libraryId) || !identifier(item.noteId) || !Array.isArray(item.blockIds) ||
    (!link && !item.blockIds.length) || item.blockIds.length > 40 || !item.blockIds.every(identifier) ||
    new Set(item.blockIds).size !== item.blockIds.length) throw Error('请选择同一篇笔记中不超过 40 个内容块。');
  return { libraryId: item.libraryId, noteId: item.noteId, blockIds: [...item.blockIds] };
}

const byteLength = (s: string) => new TextEncoder().encode(s).byteLength;
const limit = 128 * 1024;
const missing = '来源或依赖内容已移除，请回到原笔记核对。';
const tooLarge = '引用内容过多，请缩小范围或选择仅链接。';
const unsupported = '选区包含附件、图片或外部内容，请选择仅链接或缩小范围。';
function fields<T extends object, K extends keyof T>(item: T, keys: readonly K[]) {
  return Object.fromEntries(keys.filter(k => Object.hasOwn(item,k)).map(k => [k,item[k]])) as Pick<T,K>;
}
const bibliography = ['id','itemType','title','authors','editors','year','venue','doi','url','volume','issue','pages','articleNumber','publisher','publisherPlace','edition','series','seriesNumber','isbn','issn','abstract','keywords','language','accessedDate','archive','archiveLocation','pmid','arxivId','shortTitle','rights'] as const;

function inspectText(value: unknown, onLink: (url: string) => void) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) inspectText(child, onLink);
    return;
  }
  if (typeof value !== 'string' || !/(?:mewiki-|#research-note\/|!\[|webbench-asset:)/.test(value)) return;
  const { root, definitions } = parseMarkdownReferences(value);
  function visit(node: MarkdownNode) {
    if (literalNodes.has(node.type)) return;
    if (node.type === 'image' || node.type === 'imageReference') throw Error(unsupported);
    const href = node.type === 'linkReference' ? definitions.get(node.identifier ?? '') : node.type === 'link' ? node.url : undefined;
    if (href?.startsWith('webbench-asset:')) throw Error(unsupported);
    if (href) onLink(href);
    node.children?.forEach(visit);
  }
  visit(root);
}

// A normal note link carries its title only. Only visible embeds and explicit
// derivation selections may bring in additional blocks, never a whole note.
export function projectSelection(state: ResearchNotebookState, input: SelectionAddress): ResearchNotebookState {
  const address = selectionAddress(input);
  const index = new Map(state.notes.map(note => [note.id, note]));
  const included = new Map<string, Set<string>>();
  const titles = new Set<string>();
  const symbols = new Set<string>(), terms = new Set<string>(), papers = new Set<string>();
  const includeSymbol = (id: string, bindings: Record<string, string>) => {
    symbols.add(id);
    const term = termForSymbol(state.terms, id, bindings);
    if (term) terms.add(term.id);
  };
  const inspect = (value: unknown) => inspectText(value, url => {
    const kind = dictionaryReferenceKind(url), id = dictionaryReferenceId(url);
    if (id && kind === 'symbol') {
      const entry = state.symbols.find(item => item.id === id);
      includeSymbol(id, entry ? termSymbolBindings(entry, dictionaryReferenceBindings(url)) : {});
    }
    if (id && kind === 'term') {
      terms.add(id);
      const attached = termReferenceSelection(url);
      if (attached.symbolId) {
        const entry = state.symbols.find(item => item.id === attached.symbolId);
        includeSymbol(attached.symbolId, entry ? termSymbolBindings(entry, attached.symbolBindings) : {});
      }
    }
    const note = parseResearchNoteLink(url);
    if (note) titles.add(note.noteId);
    for (const ref of parseLiteratureReference(url) ?? []) papers.add(ref.id);
  });
  const visiting = new Set<string>(), visited = new Set<string>();
  let count = 0;
  function collect(noteId: string, ids: string[], depth: number) {
    const source = index.get(noteId);
    if (!source) throw Error(missing);
    if (depth > 8) throw Error(tooLarge);
    const group = included.get(noteId) ?? new Set<string>();
    included.set(noteId, group);
    for (const id of ids) {
      const key = JSON.stringify([noteId, id]);
      if (visiting.has(key)) throw Error('选区包含循环引用，请直接选择原始内容。');
      if (visited.has(key)) continue;
      const selected = findResearchBlock(source.blocks, id)?.block;
      if (!selected) throw Error(missing);
      visiting.add(key);
      group.add(id);
      for (const block of flattenResearchBlocks([selected])) {
        if (++count > 1000) throw Error(tooLarge);
        if (block.type === 'external' || block.type === 'media' || block.type === 'evidence') throw Error(unsupported);
        if (block.type === 'formula') {
          for (const part of block.parts ?? []) if (part.type === 'symbol') {
            includeSymbol(part.entryId, part.bindings);
            if (part.source) titles.add(part.source.noteId);
          }
          for (const output of block.outputs ?? []) {
            includeSymbol(output.entryId, output.bindings);
            for (const part of output.recipe?.inputs ?? []) {
              includeSymbol(part.entryId, part.bindings);
              if (part.source) titles.add(part.source.noteId);
            }
          }
        }
        for (const ref of blockContentReferences(block)) collect(ref.sourceNoteId, ref.blockIds, depth + 1);
      }
      visited.add(key);
      visiting.delete(key);
    }
  }
  const issue = noteEmbedSelectionError(state.notes, { noteId: '', blockId: '' }, { sourceNoteId: address.noteId, blockIds: address.blockIds });
  if (issue) throw Error(issue);
  collect(address.noteId, address.blockIds, 1);
  const notes: ResearchNote[] = [];
  for (const [id, ids] of included) {
    const note = index.get(id)!;
    const selected = orderedNoteEmbedIds(note, [...ids]).map(key => findResearchBlock(note.blocks, key)!.block);
    const blocks = mapResearchBlocks(selected, portableBlock);
    if (byteLength(JSON.stringify(blocks)) > limit) throw Error(tooLarge);
    inspect(blocks);
    // Exclude revision dates, frontmatter, tags, reviews and other library metadata.
    notes.push({ id, title: note.title, createdAt: '', updatedAt: '', blocks });
  }
  for (const id of titles) {
    const note = index.get(id);
    if (note && !included.has(id)) notes.push({ id, title: note.title, createdAt: '', updatedAt: '', blocks: [] });
  }
  const entries = new Map(state.terms?.map(term => [term.id, term]));
  for (const id of terms) {
    const ref = entries.get(id);
    if (ref?.symbolId) symbols.add(ref.symbolId);
  }
  const byId = <T extends { id: string }>(list: T[] | undefined, ids: Set<string>) =>
    (list ?? []).filter(item => ids.has(item.id)).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const projected: ResearchNotebookState = {
    version: 8, open: false, view: 'notes', activeNoteId: address.noteId, activeSymbolId: '',
    notes,
    symbols: byId(state.symbols, symbols).map(entry =>
      fields(entry, ['id','name','aliases','notation','meaning','category','unit','scope','slots'])),
    terms: byId(state.terms, terms).map(entry =>
      fields(entry, ['id','name','englishName','englishAbbreviation','chineseAbbreviation','aliases','aliasEntries','meaning','atoms','symbolId','symbolBindings','symbolMatch','scope','status'])),
    literature: byId(state.literature, papers).map(entry => fields(entry, bibliography)),
  };
  if (symbols.size !== projected.symbols.length || terms.size !== projected.terms!.length || papers.size !== projected.literature!.length)
    throw Error(missing);
  return projected;
}

function portableBlock(block: ResearchNotebookBlock): ResearchNotebookBlock {
  // New native types and extension metadata must be reviewed explicitly.
  // In particular, never export a workbook, PDF source, plugin or its data.
  const common = ['id','type','section'] as const;
  switch (block.type) {
    case 'heading': return fields(block,[...common,'level','text']);
    case 'paragraph': return fields(block,[...common,'text']);
    case 'markdown': return fields(block,[...common,'kind','text']);
    case 'list': return fields(block,[...common,'items']);
    case 'noteEmbed': return fields(block,[...common,'sourceNoteId','blockIds','sourceTitle']);
    case 'callout': return fields(block,[...common,'title','subtitle','text','blocks','appearance']);
    case 'examples': return {
      ...fields(block,[...common,'title','labelPosition','appearance']),
      tabs: block.tabs.map(tab => fields(tab,['id','title','blocks'])),
    };
    case 'formula': return fields(block,[...common,'tex','caption','conditions','showExplanation','derivationReferences','outputs','parts','layout']);
    case 'bookmark': return fields(block,[...common,'url','title','description','siteName']);
    case 'decoration': return fields(block,[...common,'kind','height']);
    case 'flow': return fields(block,[...common,'title','steps','layout','groupHeight','layoutLocked','autoLayout','appearance','edges']);
    case 'diagram':
      // v1 has no portable board format. Neither active nor dormant private card data may leave the library.
      if (block.mode === 'megraph') throw Error('选区包含 MeGraph 白板，请选择仅链接或缩小范围。');
      return fields(block,[...common,'title','mode','code','strokes']);
    case 'dataset': return fields(block,[...common,'title','columns','rows','sheetName','chart']);
    case 'citation': return fields(block,[...common,...bibliography,'notes','pdfPage']);
    default: throw Error(unsupported);
  }
}

// Compare exactly the stored subset. This also exposes a changed dictionary
// definition when the visible equation has identical glyphs in both versions.
export function selectionChanges(before: ResearchNotebookState, after: ResearchNotebookState) {
  const changed = <T extends { id: string }>(a: T[] = [], b: T[] = []) => {
    const left = new Map(a.map(item => [item.id, item]));
    const right = new Map(b.map(item => [item.id, item]));
    return Array.from(new Set([...left.keys(), ...right.keys()]))
      .filter(id => JSON.stringify(left.get(id)) !== JSON.stringify(right.get(id)))
      .map(id => ({ id, before: left.get(id), after: right.get(id) }));
  };
  const top = (state: ResearchNotebookState) => state.notes[0].blocks;
  const blocks = (state: ResearchNotebookState) => flattenResearchBlocks(top(state)).map(block => {
    if (block.type === 'callout') return { ...block, blocks: block.blocks?.map(b => b.id) };
    if (block.type === 'examples') return { ...block, tabs: block.tabs.map(tab => ({...tab, blocks:tab.blocks.map(b=>b.id)})) };
    return block;
  });
  return {
    title: before.notes[0].title !== after.notes[0].title,
    blocks: JSON.stringify(top(before)) !== JSON.stringify(top(after)),
    changedTypes: new Set(changed(blocks(before), blocks(after)).map(row => (row.after ?? row.before)!.type)),
    dependencies: changed(before.notes.slice(1), after.notes.slice(1)),
    symbols: changed(before.symbols, after.symbols),
    terms: changed(before.terms, after.terms),
    literature: changed(before.literature, after.literature),
  };
}

async function digest(item: Omit<NativeSelection, 'digest'>) {
  const bytes = new TextEncoder().encode(JSON.stringify([
    'mewiki.selection/v1', item.libraryId, item.noteId, item.blockIds, item.title, item.excerpt, item.content,
  ]));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function freezeSelection(state: ResearchNotebookState, input: SelectionAddress): Promise<NativeSelection> {
  const address = selectionAddress(input);
  const selection = projectSelection(state, address);
  const content = JSON.stringify(selection);
  const source = resolveNoteEmbed(selection.notes, { sourceNoteId: address.noteId, blockIds: address.blockIds });
  const parts = flattenResearchBlocks(source.items.map(item => item.block!)).map(block => {
    if (block.type !== 'formula') return noteEmbedBlockLabel(block);
    const tex = block.parts ? formulaPartsToTex(block.parts, selection.symbols, block.layout, {alignUnmarkedRows:true}).tex : block.tex;
    return [block.caption, tex, block.showExplanation && block.conditions].filter(Boolean).join(' · ');
  });
  // A short plain-text excerpt remains readable when the native service is off.
  const snippet = parts.filter(Boolean).join(' · ').replace(/\s+/g, ' ');
  const text = /(?:mewiki-|#research-note\/)/.test(snippet) ? cleanResearchMarkdownReferences(snippet, selection) : snippet;
  const excerpt = text.length > 240 ? text.slice(0, 239) + '…' : text;
  const item = { version: 1 as const, ...address, title: source.note!.title.slice(0, 512), excerpt, content };
  if (byteLength(JSON.stringify(item)) > limit) throw Error(tooLarge);
  return { ...item, digest: await digest(item) };
}

export async function readSelection(item: NativeSelection): Promise<ResearchNotebookState> {
  const address = selectionAddress(item);
  const invalid = '引用内容与固定版本不一致，已停止展示。';
  if (item.version !== 1 || typeof item.content !== 'string' || byteLength(JSON.stringify(item)) > limit + 100 ||
    item.digest !== await digest(item)) throw Error(invalid);
  const state: unknown = JSON.parse(item.content);
  assertResearchLibraryNotebook(state);
  // A host may only supply the same minimal, file-free subset produced above.
  const rebuilt = await freezeSelection(state, address);
  if (rebuilt.digest !== item.digest) throw Error(invalid);
  return state;
}
