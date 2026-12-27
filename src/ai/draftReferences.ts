import { findResearchBlock } from '../domain/researchBlockTree.ts';
import { literalNodes, parseMarkdownReferences, type MarkdownNode } from '../domain/researchMarkdownReferences.ts';
import { listResearchNoteAtoms } from '../domain/researchNoteAtoms.ts';
import { NOTE_EMBED_MAX_SELECTION, noteEmbedBlockLabel } from '../domain/researchNoteEmbed.ts';
import { researchNoteLinkMarkdown } from '../domain/researchNoteLinks.ts';
import { aiObject } from './nativeSchema.ts';
import type { AiToolContext } from './tools.ts';

type Fields = Record<string, unknown>;
type Target = { noteId: string; blockId?: string };
const record = (value: unknown): value is Fields => !!value && typeof value === 'object' && !Array.isArray(value);
const aliasPattern = /^[\p{L}\p{N}][\p{L}\p{N}_.:-]{0,79}$/u;
export const draftAliasSchema = {
  type: 'string', pattern: aliasPattern.source, maxLength: 80,
  description: '同批唯一的临时别名，如 thm:mssm。新建笔记和插入块时可指定，引用时使用该名称。',
};

function aliasName(value: unknown) {
  if (typeof value !== 'string' || !aliasPattern.test(value))
    throw new Error('引用别名限 1 至 80 个字符，以字母、汉字或数字开头，也可使用点、下划线、冒号和短横线。');
  return value;
}

function checkNewAlias(ctx: AiToolContext, args: Fields) {
  if (args.action !== 'block-insert' && args.action !== 'note-create') throw new Error('只能给新建的笔记或新插入的内容块设置引用别名。');
  const alias = aliasName(args.alias);
  if (ctx.draftAliases?.has(alias)) throw new Error('本次草稿已使用别名“' + alias + '”。请改用其他名称。');
  return alias;
}

/** Store only identities from successful insertions. Aliases never enter a persisted edit. */
export function registerDraftAlias(ctx: AiToolContext, args: Fields, receipt: { noteId?: string; blockId?: string }) {
  if (args.alias === undefined) return;
  const alias = checkNewAlias(ctx, args);
  const noteId = args.action === 'note-create' ? receipt.noteId : args.noteId;
  if (typeof noteId !== 'string' || !noteId || (args.action === 'block-insert' && !receipt.blockId))
    throw new Error('新建内容尚无稳定编号，无法登记引用别名。');
  (ctx.draftAliases ??= new Map()).set(alias, { noteId, ...(receipt.blockId ? { blockId: receipt.blockId } : {}) });
}

function byAlias(ctx: AiToolContext, value: unknown) {
  const alias = aliasName(value);
  const target = ctx.draftAliases?.get(alias);
  if (!target) throw new Error('当前草稿中找不到引用别名“' + alias + '”。请先创建来源，或用稳定编号引用已保存内容。');
  return target;
}

/** The caller supplies the current draft projection, with its own read grants. */
function source(ctx: AiToolContext, { noteId, blockId }: Target) {
  const note = ctx.state.notes.find(item => item.id === noteId);
  if (!note || !ctx.noteIds.has(noteId)) throw new Error('引用来源笔记不在本次授权范围内。');
  if (!ctx.readFullNoteIds.has(noteId)) throw new Error('请先用 read_note 完整读取来源笔记。');
  if (blockId === undefined) return { note };
  if (!ctx.readBlockIds.has(JSON.stringify([noteId, blockId]))) throw new Error('请先用 read_block 完整读取引用的内容块。');
  const block = findResearchBlock(note.blocks, blockId)?.block;
  if (!block) throw new Error('引用的内容块已不存在，请核对草稿。');
  return { note, block };
}

function makeReference(ctx: AiToolContext, target: Target, title?: string, childId?: string) {
  const { note, block } = source(ctx, target);
  const atom = block && listResearchNoteAtoms([block]).find(item => item.blockId === block.id && item.childId === childId);
  if (childId !== undefined && !atom) throw new Error('找不到指定的标签页或流程步骤。请核对 blockId 和 childId。');
  const label = title?.trim() || atom?.title || (block && noteEmbedBlockLabel(block).replace(/\s+/g, ' ').trim().slice(0, 180)) || note.title || '未命名笔记';
  const referenceMarkdown = researchNoteLinkMarkdown(note, atom, { label: title, ...(block && !atom ? { blockIds: [block.id] } : {}) });
  // Tabs and steps have their own inline addresses. A block selection would silently widen them.
  const selection = block && !childId ? { sourceNoteId: note.id, blockIds: [block.id] } : undefined;
  return { ...target, ...(childId ? { childId } : {}), referenceMarkdown,
    ...(selection ? { noteEmbed: selection, derivationReference: { ...selection, title: label } } : {}) };
}

const id = { type: 'string', minLength: 1, maxLength: 1000 };
const group = { type: 'array', minItems: 1, maxItems: NOTE_EMBED_MAX_SELECTION };
export const draftReferenceTool = {
  name: 'make_note_reference',
  description: '生成单个行内 @ 引用，可用 title 自定义显示文字。整篇或单块传 alias 或 noteId 加可选 blockId，childId 定位单个标签页或流程步骤。多块合引传同篇的别名数组 refs 或 noteId 和 blockIds，支持普通段落。已有来源须先完整读取笔记与各块。复制 referenceMarkdown 到正文，整块展示用 noteEmbed，公式依据用 derivationReference。',
  parameters: aiObject({ alias: draftAliasSchema, noteId: id, blockId: id, title: { ...id, pattern: '\\S' }, childId: id,
    refs: { ...group, items: draftAliasSchema }, blockIds: { ...group, items: id } }),
  execute(ctx: AiToolContext, args: Fields) {
    const title = args.title as string | undefined;
    if (args.refs !== undefined || args.blockIds !== undefined) {
      if (args.alias !== undefined || args.blockId !== undefined || args.childId !== undefined ||
        (args.refs !== undefined ? args.noteId !== undefined || args.blockIds !== undefined : !args.noteId))
        throw new Error('多块合引请单独传 refs，或传 noteId 和 blockIds，不能混用或指定子项。');
      const { note, selection } = selectBlocks(ctx, args.refs, args.noteId as string, args.blockIds);
      const { blockIds } = selection;
      return { noteId: note.id, blockIds, referenceMarkdown: researchNoteLinkMarkdown(note, undefined, { blockIds, label: title }),
        noteEmbed: selection, derivationReference: { ...selection, title: title?.trim() || note.title || '未命名笔记' } };
    }
    if (args.alias !== undefined ? args.noteId !== undefined || args.blockId !== undefined : !args.noteId)
      throw new Error('请传入 alias 或 noteId 和可选的 blockId，不要混用。');
    const target = args.alias === undefined
      ? { noteId: args.noteId as string, ...(args.blockId ? { blockId: args.blockId as string } : {}) }
      : byAlias(ctx, args.alias);
    return makeReference(ctx, target, title, args.childId as string | undefined);
  },
};

function selectBlocks(ctx: AiToolContext, refs: unknown, noteId?: string, ids?: unknown) {
  const items = refs === undefined ? ids : refs;
  if (!Array.isArray(items) || !items.length || items.length > NOTE_EMBED_MAX_SELECTION)
    throw new Error('请在 refs 或 blockIds 中提供 1 至 ' + NOTE_EMBED_MAX_SELECTION + ' 个内容块。');
  const targets: Target[] = items.map(item => noteId ? { noteId, blockId: item } : byAlias(ctx, item));
  const sourceNoteId = targets[0].noteId;
  const blockIds = targets.map(target => {
    if (!target.blockId) throw new Error('请选择内容块，不能使用整篇笔记的别名。');
    if (target.noteId !== sourceNoteId) throw new Error('每组引用只能来自一篇笔记。请按来源笔记分别创建引用。');
    return target.blockId;
  });
  if (new Set(blockIds).size !== blockIds.length) throw new Error('同一组引用不能重复选择同一内容块。');
  const { note } = source(ctx, targets[0]);
  for (const target of targets.slice(1)) source(ctx, target);
  return { note, selection: { sourceNoteId, blockIds } };
}

function resolveSelection(ctx: AiToolContext, group: Fields) {
  const { refs, ...rest } = group;
  if ('sourceNoteId' in rest || 'blockIds' in rest) throw new Error('请用 refs 或 sourceNoteId 和 blockIds 指定同一组引用，不要混用。');
  return { ...rest, ...selectBlocks(ctx, refs).selection };
}

/** Substitute only Markdown prose. Keep escapes, code, math, links and original formatting verbatim. */
function inlineReferences(ctx: AiToolContext, value: unknown) {
  if (typeof value !== 'string' || !value.includes('@{')) return value;
  const links = new Map<string, string>();
  let result = '', cursor = 0;
  const visit = (node: MarkdownNode) => {
    if (literalNodes.has(node.type) || node.type === 'link' || node.type === 'linkReference') return;
    if (node.type === 'text') {
      const start = node.position!.start.offset!;
      const text = value.slice(start, node.position!.end.offset);
      for (const match of text.matchAll(/@\{([^{}\r\n]*)\}/gu)) {
        const index = start + match.index;
        let back = index;
        while (value[back - 1] === '\\') back--;
        if ((index - back) % 2) continue;
        const alias = match[1];
        const link = links.get(alias) ?? makeReference(ctx, byAlias(ctx, alias)).referenceMarkdown;
        links.set(alias, link);
        result += value.slice(cursor, index) + link;
        cursor = index + match[0].length;
      }
    }
    node.children?.forEach(visit);
  };
  visit(parseMarkdownReferences(value).root);
  return result + value.slice(cursor);
}

/** Resolve before the original action, field and selection validators run. */
export function resolveDraftReferences(ctx: AiToolContext, args: Fields): Fields {
  if (args.alias !== undefined) checkNewAlias(ctx, args);
  const input = { ...args };
  delete input.alias;
  if (!record(input.fields)) return input;
  const fields = { ...input.fields };
  const inline = (value: unknown) => inlineReferences(ctx, value);
  if (input.action === 'note-create' && 'content' in fields) fields.content = inline(fields.content);
  if (input.action === 'flow-step-update' && 'text' in fields) fields.text = inline(fields.text);
  if (input.action === 'block-insert' || input.action === 'block-update') {
    const note = input.action === 'block-update' && ctx.noteIds.has(input.noteId as string)
      ? ctx.state.notes.find(item => item.id === input.noteId) : undefined;
    const block = note && findResearchBlock(note.blocks, input.blockId as string)?.block;
    const type = block?.type ?? input.blockType;
    if (type === 'noteEmbed' && 'refs' in fields) return { ...input, fields: resolveSelection(ctx, fields) };
    if (type === 'formula') {
      if ('conditions' in fields) fields.conditions = inline(fields.conditions);
      if (Array.isArray(fields.derivationReferences))
        fields.derivationReferences = fields.derivationReferences.map(group => record(group) && 'refs' in group ? resolveSelection(ctx, group) : group);
    }
    if (type === 'list' && Array.isArray(fields.items)) fields.items = fields.items.map(inline);
    if (type === 'flow' && Array.isArray(fields.steps))
      fields.steps = fields.steps.map(step => record(step) && 'text' in step ? { ...step, text: inline(step.text) } : step);
    const kind = fields.kind ?? (block?.type === 'markdown' ? block.kind : undefined);
    if (['heading', 'callout', 'paragraph', 'markdown'].includes(String(type)) && kind !== 'code' && 'text' in fields)
      fields.text = inline(fields.text);
  }
  return { ...input, fields };
}
