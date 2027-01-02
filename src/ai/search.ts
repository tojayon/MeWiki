import type { AiToolContext } from './tools.ts';
import { budgetAiRead, nativeBlockLocation } from './nativeTools.ts';
import { readableAiNote } from './readable.ts';
import { flattenResearchBlocks } from '../domain/researchBlockTree.ts';
import { researchNoteLinkUrl } from '../domain/researchNoteLinks.ts';
import type { ResearchNote } from '../domain/researchNotebook.ts';
import { compareFolderOrder } from '../domain/researchFolders.ts';
import { isMeWikiManualNote } from '../domain/meWikiManual.ts';
import { canManageFolders, noteFolderInfo, noteFolderPath, readableNoteFolders } from './noteFolders.ts';

export const aiSearchPageFields = (max: number) => ({ offset: { type: 'integer', minimum: 0, maximum: 1000000 }, limit: { type: 'integer', minimum: 1, maximum: max } });
export const aiNoteLibraryField = { type: 'string', enum: ['foundation', 'research'] };
const noteLibrary = (note: ResearchNote) => note.library ?? 'research';
const matchesLibrary = (note: ResearchNote, library: unknown) => library === undefined || noteLibrary(note) === library;
function page<T>(context: AiToolContext, items: T[], args: Record<string, unknown>, max: number) {
  const offset = typeof args.offset === 'number' ? args.offset : 0, limit = typeof args.limit === 'number' ? args.limit : max;
  return budgetAiRead(context, { items: items.slice(offset, offset + limit), total: items.length, offset, limit, nextOffset: offset + limit < items.length ? offset + limit : null });
}
const lower = (text: string) => text.toLocaleLowerCase();
export function listAiNotes(context: AiToolContext, args: Record<string, unknown>) {
  const query = typeof args.query === 'string' ? lower(args.query.trim()) : '';
  const folders = readableNoteFolders(context);
  const direct = args.folderId !== undefined;
  if (args.foldersOnly) {
    const full = canManageFolders(context);
    const childCounts = new Map<string, number>(), noteCounts = new Map<string, number>();
    if (full) {
      for (const { parentId } of folders.values())
        if (parentId) childCounts.set(parentId, (childCounts.get(parentId) ?? 0) + 1);
      for (const note of context.state.notes)
        if (note.folderId && context.noteIds.has(note.id) && !isMeWikiManualNote(note))
          noteCounts.set(note.folderId, (noteCounts.get(note.folderId) ?? 0) + 1);
    }
    const items = [...folders.values()].filter(folder => (args.library === undefined || folder.library === args.library) &&
        (!direct || (folder.parentId ?? '') === args.folderId))
      .map(({ id, parentId, name, library, order }) => ({ id, parentId, name: name.slice(0, 1000), library,
        path: noteFolderPath(folders, id).slice(0, 1000),
        ...(full ? { order, childFolderCount: childCounts.get(id) ?? 0, noteCount: noteCounts.get(id) ?? 0 } : {}) }))
      .filter(folder => lower(folder.path).includes(query) || lower(folder.name).includes(query))
      .sort((a, b) => direct ? a.library.localeCompare(b.library) || compareFolderOrder(a, b)
        : a.path.localeCompare(b.path) || a.id.localeCompare(b.id));
    const result = page(context, items, args, 50);
    for (const folder of result.items) context.readFolderIds.add(folder.id);
    return result;
  }
  const notes = context.state.notes.filter(note => context.noteIds.has(note.id) && matchesLibrary(note, args.library) &&
    (!direct || (note.folderId ?? '') === args.folderId && !isMeWikiManualNote(note)));
  if (direct) notes.sort(compareFolderOrder);
  const items = notes
    .flatMap(note => {
      const info = noteFolderInfo(folders, note);
      if (!lower([note.title, ...(note.tags ?? []), info.folderPath].join(' ')).includes(query)) return [];
      return [{ id: note.id, title: note.title.slice(0, 1000), library: noteLibrary(note), ...info, tags: note.tags?.slice(0, 50).map(tag => tag.slice(0, 100)), url: researchNoteLinkUrl(note.id) }];
    });
  if (!direct) items.sort((a, b) => a.id.localeCompare(b.id));
  return page(context, items, args, 50);
}
export function searchAiNotes(context: AiToolContext, args: Record<string, unknown>) {
  const query = lower(String(args.query).trim());
  if (!query || query.length > 200) throw new Error('请输入 1～200 字的检索词。');
  const words = query.split(/\s+/).filter(Boolean), matches = (text: string) => words.every(word => lower(text).includes(word));
  const allowed = context.state.notes.filter(note => context.noteIds.has(note.id));
  const folders = readableNoteFolders(context);
  const items = allowed.filter(note => matchesLibrary(note, args.library)).flatMap(note => {
    const blocks = flattenResearchBlocks(note.blocks).flatMap(block => {
      const own = block.type === 'examples' ? { ...block, tabs: block.tabs.map(tab => ({ ...tab, blocks: [] })) }
        : block.type === 'callout' ? { ...block, blocks: undefined } : block;
      const text = readableAiNote({ ...note, title: '', blocks: [own] }, allowed, context.state.symbols);
      if (!matches(text)) return [];
      const index = lower(text).indexOf(words[0]), location = nativeBlockLocation(note, block, false);
      return [{ blockId: block.id, type: block.type, path: location.path, excerpt: text.slice(Math.max(0, index - 80), index + 320) }];
    });
    const titleMatch = matches(note.title), tagMatch = matches(note.tags?.join(' ') ?? '');
    if (!titleMatch && !tagMatch && !blocks.length) return [];
    const score = (lower(note.title) === query ? 120 : titleMatch ? 60 : 0) + (tagMatch ? 30 : 0) + Math.min(20, blocks.length * 2);
    return [{ id: note.id, title: note.title.slice(0, 1000), library: noteLibrary(note), ...noteFolderInfo(folders, note), url: researchNoteLinkUrl(note.id), score, excerpt: blocks[0]?.excerpt ?? note.title.slice(0, 400), matches: blocks.slice(0, 3), matchCount: blocks.length }];
  }).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const result = page(context, items, args, 20);
  result.items.forEach(note => context.sourceIds.add(note.id));
  return result;
}
