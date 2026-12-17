import { describe, expect, it } from 'vitest';
import { createResearchLibraryFile, parseResearchLibraryFile } from '../state/researchLibraryFile.ts';
import { createNotebookFixture } from './testUtils/notebook.ts';
import {
  createResearchNote, normalizeResearchNotebook, parseResearchMarkdown, serializeResearchMarkdown,
  type ResearchFormulaBlock, type ResearchNote, updateResearchNote,
} from './researchNotebook.ts';
import { cloneResearchBlock } from './researchBlockCopy.ts';
import { defaultCalloutAppearance } from './researchCallout.ts';
import { researchBlockClipboardMarkdown } from './researchBlockClipboard.ts';
import { moveResearchBlock } from './researchBlockMovement.ts';
import { normalizeFormulaDerivationReferences, noteEmbedSelectionError, resolveNoteEmbed } from './researchNoteEmbed.ts';
import { buildResearchNoteBacklinks } from './researchNoteLinks.ts';
import { defaultResearchNoteFilters, filterResearchNotes } from './researchNoteOrganization.ts';
import { buildPublicationDocument } from './publication.ts';

function fixture() {
  const source: ResearchNote = {
    ...createResearchNote('基础定义'), id: 'source', blocks: [
      { id: 'statement', type: 'paragraph', text: '来源中的定义' },
      { id: 'proof', type: 'paragraph', text: '完整证明' },
    ],
  };
  const formula: ResearchFormulaBlock = {
    id: 'formula', type: 'formula', tex: 'x^2', derivationReferences: [
      { title: '平方恒等式', sourceNoteId: source.id, blockIds: ['proof', 'statement'] },
      { title: '本页约定', sourceNoteId: 'target', blockIds: ['local'] },
    ],
  };
  const target: ResearchNote = {
    ...createResearchNote('应用'), id: 'target', reviewStatus: 'reviewed',
    blocks: [{ id: 'local', type: 'paragraph', text: '变量定义' }, formula],
  };
  const state = { ...createNotebookFixture(), notes: [target, source], activeNoteId: target.id };
  return { formula, state, source, target };
}

describe('formula derivation references', () => {
  it('preserves groups through normalization, structured copying, and library backup without copying source text', async () => {
    const { state, formula } = fixture();
    expect(normalizeResearchNotebook(state).notes[0].blocks[1]).toEqual(formula);
    const copy = cloneResearchBlock(formula);
    expect(copy.id).not.toBe(formula.id);
    expect(copy).toMatchObject({ derivationReferences: formula.derivationReferences });
    const restored = await parseResearchLibraryFile(JSON.stringify(await createResearchLibraryFile(state)));
    expect(restored.notebook.notes[0].blocks[1]).toEqual(formula);
    expect(JSON.stringify(restored.notebook.notes[0])).not.toContain('完整证明');
  });

  it('round trips a plain formula with local and external sources, remapping only the imported note', () => {
    const { state, target, formula } = fixture();
    const markdown = serializeResearchMarkdown(target, state.symbols, state.notes);
    expect(markdown).toContain('推导依据：[平方恒等式](#research-note/source)、[本页约定](#research-note/target)');
    const imported = parseResearchMarkdown(markdown);
    expect(imported.blocks[1]).toMatchObject({ derivationReferences: [
      formula.derivationReferences![0], { ...formula.derivationReferences![1], sourceNoteId: imported.id },
    ] });
  });

  it('projects only titles in clipboard and publication content', async () => {
    const { formula, target, state } = fixture();
    const title = '推导依据：平方恒等式、本页约定';
    expect(researchBlockClipboardMarkdown(state, target.id, formula)).toBe(title + '\n\n$$\nx^2\n$$');
    const document = await buildPublicationDocument(state, target.id, [formula.id], {
      resolveImage: async () => '', renderVisual: async () => '',
    });
    expect(document.blocks.map(block => block.content)).toEqual([title, 'x^2']);
  });

  it('uses current source order, keeps missing addresses, and exposes title and dependencies', () => {
    const { state, source, target, formula } = fixture();
    const group = formula.derivationReferences![0];
    expect(resolveNoteEmbed(state.notes, group).items.map(item => item.id)).toEqual(['statement', 'proof']);
    expect(buildResearchNoteBacklinks(state.notes, source.id)).toEqual([
      { noteId: target.id, blockId: formula.id, excerpt: '推导依据 · 平方恒等式' },
    ]);
    expect(filterResearchNotes(state.notes, { ...defaultResearchNoteFilters, query: group.title })).toEqual([target]);
    const next = updateResearchNote(state, source.id, { blocks: source.blocks.slice(1) });
    expect(next.notes[0].reviewStatus).toBe('pending');
    expect(next.notes[0].blocks[1]).toEqual(formula);
    expect(resolveNoteEmbed(next.notes, group).items[1]).toEqual({ id: 'statement', block: undefined });
    expect(normalizeResearchNotebook({ ...state, notes: [target] }).notes[0].blocks[1]).toEqual(formula);
  });

  it('rejects selecting the owning formula or moving it inside a referenced parent', () => {
    const { state, target, formula } = fixture();
    const owner = { noteId: target.id, blockId: formula.id };
    expect(noteEmbedSelectionError(state.notes, owner, { sourceNoteId: target.id, blockIds: [formula.id] })).toContain('循环');
    target.blocks[0] = { id: 'local', type: 'callout', title: '定义', appearance: defaultCalloutAppearance, text: '条件' };
    expect(moveResearchBlock(state, target.id, formula.id, { container: { calloutBlockId: 'local' } })).toBe(state);
  });

  it('allows clearing, normalizes repeated ids, and rejects malformed groups on save', async () => {
    const { state, formula } = fixture();
    const group = formula.derivationReferences![0];
    expect(normalizeFormulaDerivationReferences([])).toEqual([]);
    expect(normalizeFormulaDerivationReferences([{ ...group, title: ' 定理 ', blockIds: ['a', 'a'] }]))
      .toEqual([{ title: '定理', sourceNoteId: group.sourceNoteId, blockIds: ['a'] }]);
    for (const invalid of [{ title: ' ' }, { sourceNoteId: '' }, { blockIds: [] }, { blockIds: ['bad\nid'] }]) {
      formula.derivationReferences = [{ ...group, ...invalid }];
      await expect(createResearchLibraryFile(state)).rejects.toThrow();
    }
  });
});
