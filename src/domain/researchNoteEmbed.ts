import type { FormulaDerivationReference, ResearchNote, ResearchNotebookBlock } from './researchNotebook.ts';
import { findResearchBlock, flattenResearchBlocks, researchContainerId } from './researchBlockTree.ts';

export interface ResearchNoteEmbedBlock {
  id: string;
  type: 'noteEmbed';
  sourceNoteId: string;
  blockIds: string[];
  sourceTitle?: string;
}
export const NOTE_EMBED_MAX_SELECTION = 200;
export const NOTE_EMBED_MAX_DEPTH = 8;
const MAX_EXPANDED_BLOCKS = 1000;
const identifier = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 1000 && !Array.from(value).some(char => char.codePointAt(0)! < 32 || char.codePointAt(0) === 127);

function validSelection<T extends Partial<ResearchNoteEmbedBlock>>(value: T): value is T & Pick<ResearchNoteEmbedBlock, 'sourceNoteId' | 'blockIds'> {
  return identifier(value.sourceNoteId) && Array.isArray(value.blockIds) &&
    value.blockIds.length > 0 && value.blockIds.length <= NOTE_EMBED_MAX_SELECTION && value.blockIds.every(identifier);
}

export function normalizeFormulaDerivationReferences(value: unknown): FormulaDerivationReference[] {
  if (!Array.isArray(value)) throw new Error('公式推导依据无效，请重新选择来源和内容。');
  return value.map((item: unknown) => {
    const reference = item as Partial<FormulaDerivationReference> | null;
    if (!reference || typeof reference.title !== 'string' || !identifier(reference.title.trim()) || !validSelection(reference))
      throw new Error('公式推导依据无效，请重新选择来源和内容。');
    return { title: reference.title.trim(), sourceNoteId: reference.sourceNoteId, blockIds: [...new Set(reference.blockIds)] };
  });
}

export function normalizeNoteEmbed(value: unknown): ResearchNoteEmbedBlock {
  const block = value as Partial<ResearchNoteEmbedBlock> | null;
  if (!block || block.type !== 'noteEmbed' || !identifier(block.id) || !validSelection(block))
    throw new Error('笔记内容引用无效，请重新选择来源和内容。');
  return { id: block.id, type: 'noteEmbed', sourceNoteId: block.sourceNoteId, blockIds: [...new Set(block.blockIds)], ...(typeof block.sourceTitle === 'string' ? { sourceTitle: block.sourceTitle.slice(0, 1000) } : {}) };
}

/** Ancestors contain their children already; display selected blocks in the source's current order. */
export function orderedNoteEmbedIds(note: ResearchNote, ids: readonly string[]): string[] {
  const selected = new Set(ids);
  return flattenResearchBlocks(note.blocks).filter(block => selected.has(block.id) && !findResearchBlock(note.blocks, block.id)!.path.some(owner => selected.has(researchContainerId(owner)))).map(block => block.id);
}
export function resolveNoteEmbed(notes: readonly ResearchNote[], reference: Pick<ResearchNoteEmbedBlock, 'sourceNoteId' | 'blockIds'>) {
  const note = notes.find(item => item.id === reference.sourceNoteId);
  const currentIds = note ? orderedNoteEmbedIds(note, reference.blockIds) : [];
  const missing = reference.blockIds.filter(id => !note || !findResearchBlock(note.blocks, id));
  return { note, items: [...currentIds, ...missing].map(id => ({ id, block: note ? findResearchBlock(note.blocks, id)?.block : undefined })) };
}

/** Selections hosted by this block, excluding any blocks merely displayed in a preview. */
export function blockContentReferences(block: ResearchNotebookBlock): Pick<ResearchNoteEmbedBlock, 'sourceNoteId' | 'blockIds'>[] {
  if (block.type === 'noteEmbed') return [block];
  return block.type === 'formula' ? block.derivationReferences ?? [] : [];
}

/** Bound the actual expanded graph, not just the number of unique nodes. */
export function noteEmbedSelectionError(notes: readonly ResearchNote[], owner: { noteId: string; blockId: string } | undefined, reference: Pick<ResearchNoteEmbedBlock, 'sourceNoteId' | 'blockIds'>, requireExisting = true): string | null {
  const index = new Map(notes.map(note => [note.id, note]));
  const selectedNote = index.get(reference.sourceNoteId);
  if (requireExisting && (!selectedNote || reference.blockIds.some(id => !findResearchBlock(selectedNote.blocks, id)))) return '来源笔记或所选内容已删除，请重新选择。';
  if (!reference.blockIds.length || reference.blockIds.length > NOTE_EMBED_MAX_SELECTION) return `请选择 1 至 ${NOTE_EMBED_MAX_SELECTION} 个内容块。`;
  const stack = new Set(owner ? [JSON.stringify([owner.noteId, owner.blockId])] : []);
  let remaining = MAX_EXPANDED_BLOCKS;
  const visit = (noteId: string, block: ResearchNotebookBlock, depth: number): string | null => {
    if (--remaining < 0) return '引用展开的内容过多，请缩小引用范围。';
    const address = JSON.stringify([noteId, block.id]);
    if (stack.has(address)) return '此选择会形成循环引用，请选择其他内容。';
    if (depth > NOTE_EMBED_MAX_DEPTH) return '引用层数过多，请直接选择原始内容。';
    stack.add(address);
    let error: string | null = null;
    if (block.type === 'noteEmbed' || block.type === 'formula') {
      for (const ref of blockContentReferences(block)) {
        const source = index.get(ref.sourceNoteId);
        if (!source) continue;
        for (const id of orderedNoteEmbedIds(source, ref.blockIds)) {
          error = visit(source.id, findResearchBlock(source.blocks, id)!.block, depth + 1);
          if (error) break;
        }
        if (error) break;
      }
    } else if (block.type === 'examples' || block.type === 'callout') {
      const children = block.type === 'callout' ? block.blocks ?? [] : block.tabs.flatMap(tab => tab.blocks);
      for (const child of children) { error = visit(noteId, child, depth); if (error) break; }
    }
    stack.delete(address);
    return error;
  };
  if (selectedNote) for (const id of orderedNoteEmbedIds(selectedNote, reference.blockIds)) {
    const error = visit(selectedNote.id, findResearchBlock(selectedNote.blocks, id)!.block, 1);
    if (error) return error;
  }
  return null;
}

/** Resource exports follow only visible selections; never include unrelated source attachments. */
export function expandNoteEmbedBlocks(notes: readonly ResearchNote[], blocks: ResearchNotebookBlock[], ownerNoteId: string): ResearchNotebookBlock[] {
  const expand = (items: ResearchNotebookBlock[], noteId: string, path: string[]): ResearchNotebookBlock[] => items.flatMap(block => {
    if (block.type === 'examples') return [{ ...block, tabs: block.tabs.map(tab => ({ ...tab, blocks: expand(tab.blocks, noteId, path) })) }];
    if (block.type === 'callout' && block.blocks?.length) return [{ ...block, blocks: expand(block.blocks, noteId, path) }];
    if (block.type !== 'noteEmbed') return [block];
    const address = JSON.stringify([noteId, block.id]);
    if (path.includes(address) || noteEmbedSelectionError(notes, { noteId, blockId: block.id }, block, false)) return [];
    const { note, items } = resolveNoteEmbed(notes, block);
    return note ? expand(items.flatMap(item => item.block ? [item.block] : []), note.id, [...path, address]) : [];
  });
  return expand(blocks, ownerNoteId, []);
}

export function noteEmbedBlockLabel(block: ResearchNotebookBlock): string {
  if (block.type === 'decoration') return block.kind === 'pageBreak' ? '分页符' : '空白块';
  if (block.type === 'paragraph' || block.type === 'heading' || block.type === 'markdown') return block.text;
  if (block.type === 'list') return block.items.join('\n');
  if (block.type === 'formula') return [block.caption, block.tex].filter(Boolean).join(' · ');
  if (block.type === 'callout') return [block.title, block.subtitle?.text, block.text].filter(Boolean).join(' · ');
  if (block.type === 'media') return [block.alt, block.caption].filter(Boolean).join(' · ') || ({ image: '图片', audio: '音频', video: '视频', pdf: 'PDF 文档', file: '附件' })[block.kind];
  if (block.type === 'noteEmbed') return `引用笔记内容 · ${block.sourceTitle || '来源笔记'}`;
  if (block.type === 'examples') return block.title || '标签页';
  if (block.type === 'bookmark') return block.title || block.url || '网页链接';
  if (block.type === 'citation') return [block.title, block.authors].filter(Boolean).join(' · ') || '文献引用';
  if (block.type === 'dataset') return block.title || '数据与图表';
  if (block.type === 'flow') return block.title || '流程块';
  if (block.type === 'diagram') return block.title || '绘图与流程图';
  if (block.type === 'external') return block.title;
  return block.runTitle;
}
