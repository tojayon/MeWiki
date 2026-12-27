import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import type { ResearchNote, ResearchNotebookBlock } from "./researchNotebook.ts";
import { flattenResearchBlocks } from "./researchBlockTree.ts";
import { blockContentReferences, NOTE_EMBED_MAX_SELECTION } from "./researchNoteEmbed.ts";
import { readResearchNoteAtomAddress, resolveResearchNoteAtom, validResearchLinkId, type ResearchNoteAtomAddress } from './researchNoteAtoms.ts';
import { t } from '../i18n/locale.ts';

const prefix = "#research-note/";
const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath);
type TextNode = {
  type: string; value?: string; url?: string; identifier?: string;
  position?: { start: { offset?: number }; end: { offset?: number } };
  children?: TextNode[];
};

export interface ResearchNoteLink {
  noteId: string;
  atom?: ResearchNoteAtomAddress;
  blockIds?: string[];
  customLabel?: true;
}
export interface ResearchNoteLinkOptions {
  blockIds?: readonly string[];
  label?: string;
}

function validBlockIds(ids: readonly string[]) {
  return ids.length > 0 && ids.length <= NOTE_EMBED_MAX_SELECTION && new Set(ids).size === ids.length &&
    ids.every(id => validResearchLinkId(id) && id.length <= 1000);
}

export function researchNoteLinkUrl(id: string, atom?: ResearchNoteAtomAddress, options: ResearchNoteLinkOptions = {}) {
  const note = prefix + encodeURIComponent(id).replace(/[()]/g, char => char === '(' ? '%28' : '%29');
  const params = new URLSearchParams();
  if (options.blockIds) {
    if (atom || !validBlockIds(options.blockIds)) throw new Error('笔记内容引用无效，请重新选择来源和内容。');
    for (const blockId of options.blockIds) params.append('blocks', blockId);
  } else if (atom) {
    params.set('atom', atom.kind);
    params.set('block', atom.blockId);
    if (atom.childId !== undefined) params.set('child', atom.childId);
  }
  if (options.label?.trim()) params.set('label', '1');
  return params.size ? `${note}?${params}` : note;
}
export function parseResearchNoteLink(url: string | undefined): ResearchNoteLink | null {
  if (!url?.startsWith(prefix)) return null;
  try {
    const source = url.slice(prefix.length), at = source.indexOf('?');
    const query = at < 0 ? '' : source.slice(at + 1);
    if (!/^(?:atom|blocks|label)=/.test(query)) {
      const noteId = decodeURIComponent(source);
      return validResearchLinkId(noteId) ? { noteId } : null;
    }
    const noteId = decodeURIComponent(source.slice(0, at));
    decodeURIComponent(query); // URLSearchParams otherwise replaces malformed UTF-8.
    const params = new URLSearchParams(query);
    if (!validResearchLinkId(noteId)) return null;
    const result: ResearchNoteLink = { noteId };
    if (params.has('label')) {
      if (params.get('label') !== '1' || params.getAll('label').length !== 1) return null;
      result.customLabel = true;
      params.delete('label');
    }
    if (!params.size) return result;
    if (params.has('blocks')) {
      const blockIds = params.getAll('blocks');
      return blockIds.length === params.size && validBlockIds(blockIds) ? { ...result, blockIds } : null;
    }
    if (new Set(params.keys()).size !== params.size || [...params.keys()].some(key => !['atom', 'block', 'child'].includes(key))) return null;
    const atom = readResearchNoteAtomAddress({ blockId: params.get('block'), kind: params.get('atom'), childId: params.get('child') ?? undefined });
    return atom ? { ...result, atom } : null;
  } catch { return null; }
}
export function researchNoteLinkId(url: string | undefined): string | null {
  return parseResearchNoteLink(url)?.noteId ?? null;
}
function noteLabel(title: string, blockIds?: readonly string[]) {
  const name = title || t('未命名笔记');
  return blockIds ? t`${name} · ${blockIds.length} 项` : name;
}

/** Only explicit labels stay fixed. Old link text remains a fallback for missing sources. */
export function researchNoteLinkTitle(link: ResearchNoteLink, note: ResearchNote | undefined) {
  if (!note) return;
  return link.atom ? resolveResearchNoteAtom(note.blocks, link.atom)?.title : noteLabel(note.title, link.blockIds);
}

export function researchNoteLinkMarkdown(note: Pick<ResearchNote, "id" | "title">, atom?: ResearchNoteAtomAddress & { title: string }, options: ResearchNoteLinkOptions = {}) {
  const title = (options.label?.trim() || atom?.title || noteLabel(note.title, options.blockIds))
    .replace(/[\r\n]+/g, " ").replace(/[\\[\]*_`~$<>|&]/g, "\\$&");
  return `[${title}](${researchNoteLinkUrl(note.id, atom, options)})`;
}

export function researchTextNoteLinks(text: string): string[] {
  return [...new Set(researchTextNoteReferences(text).map(link => link.noteId))];
}

/** Keep the exact atom and multiplicity for review dependencies and rollback. */
export function researchTextNoteReferences(text: string) {
  if (!text.includes(prefix) && !text.includes("&") && !text.includes("\\")) return [];
  const root = parser.parse(text) as TextNode;
  const definitions = new Map<string, string>();
  const result: Omit<ResearchNoteLink, 'customLabel'>[] = [];
  const visit = (node: TextNode, collect: boolean) => {
    if (["code", "inlineCode", "math", "inlineMath", "html"].includes(node.type)) return;
    if (!collect && node.type === "definition" && node.identifier && node.url) definitions.set(node.identifier, node.url);
    if (collect) {
      const url = node.type === "link" ? node.url : node.type === "linkReference" ? definitions.get(node.identifier ?? "") : undefined;
      const link = parseResearchNoteLink(url);
      if (link) {
        const { customLabel: _customLabel, ...target } = link;
        result.push(target);
      }
    }
    node.children?.forEach(child => visit(child, collect));
  };
  visit(root, false); visit(root, true);
  return result;
}

export interface ResearchNoteMention { start: number; end: number; query: string }
export function findResearchNoteMention(text: string, caret: number): ResearchNoteMention | null {
  const before = text.slice(0, caret);
  const match = /@([^\n@#￥]{0,80})$/.exec(before);
  if (!match || /[\]<>$]/.test(match[1])) return null;
  const start = caret - match[1].length - 1;
  const preceding = before.slice(0, start);
  // Chinese prose can touch @ directly; an email local part or escape cannot.
  if (/[A-Za-z0-9._%+\\-]$/.test(preceding)) return null;
  const line = preceding.slice(preceding.lastIndexOf("\n") + 1);
  if (/\]\([^)]*$/.test(line)) return null;
  let fence = "";
  for (const line of preceding.split("\n")) {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (!marker) continue;
    if (!fence) fence = marker;
    else if (marker[0] === fence[0] && marker.length >= fence.length) fence = "";
  }
  if (fence || (line.replace(/\\./g, "").match(/`+/g)?.length ?? 0) % 2 || (preceding.replace(/\\./g, "").match(/\${1,2}/g)?.length ?? 0) % 2) return null;
  const insideLiteral = (node: TextNode): boolean => {
    const a = node.position?.start.offset, b = node.position?.end.offset;
    if (a !== undefined && b !== undefined && start >= a && start < b && ["code", "inlineCode", "math", "inlineMath", "link", "linkReference", "image", "html"].includes(node.type)) return true;
    return node.children?.some(insideLiteral) ?? false;
  };
  return insideLiteral(parser.parse(text) as TextNode) ? null : { start, end: caret, query: match[1] };
}

export function insertResearchNoteMention(text: string, mention: ResearchNoteMention, note: Pick<ResearchNote, "id" | "title">, atom?: ResearchNoteAtomAddress & { title: string }, options?: ResearchNoteLinkOptions) {
  const link = researchNoteLinkMarkdown(note, atom, options);
  return { text: text.slice(0, mention.start) + link + text.slice(mention.end), caret: mention.start + link.length };
}

export function remapLocalResearchAtomLinks(text: string, oldId: string, newId: string): string {
  const prefix = `${researchNoteLinkUrl(oldId)}?`;
  if (!text.includes(prefix)) return text;
  const replacements: { start: number; end: number; value: string }[] = [];
  const visit = (node: TextNode) => {
    if (node.type === 'link' || node.type === 'definition') {
      const link = parseResearchNoteLink(node.url);
      const start = node.children?.at(-1)?.position?.end.offset ?? node.position?.start.offset;
      const end = node.position?.end.offset;
      if (link?.noteId === oldId && node.url?.startsWith(prefix) && start !== undefined && end !== undefined) {
        const offset = text.slice(start, end).indexOf(node.url);
        if (offset >= 0) replacements.push({ start: start + offset, end: start + offset + prefix.length - 1, value: researchNoteLinkUrl(newId) });
      }
      return;
    }
    node.children?.forEach(visit);
  };
  visit(parser.parse(text) as TextNode);
  return replacements.reverse().reduce((source, item) => source.slice(0, item.start) + item.value + source.slice(item.end), text);
}

function blockText(block: ResearchNotebookBlock): string {
  switch (block.type) {
    case "paragraph": case "heading": case "markdown": case "callout": return block.text;
    case "list": return block.items.join("\n");
    case "flow": return block.steps.map(step => step.text).join("\n\n");
    case "formula": return block.showExplanation ? block.conditions ?? "" : "";
    case "evidence": return block.note ?? "";
    case 'noteEmbed': return `引用笔记内容 · ${block.sourceTitle || '来源笔记'}`;
    default: return "";
  }
}
export interface ResearchNoteBacklink { noteId: string; blockId: string; excerpt: string }
/** Same first matching block and Markdown semantics for local and indexed backlinks. */
export function researchNoteTargets(note: ResearchNote) {
  const targets = new Map<string, ResearchNoteBacklink>();
  for (const block of flattenResearchBlocks(note.blocks)) {
    const ids = blockContentReferences(block).map(reference => reference.sourceNoteId);
    if (block.type !== 'noteEmbed') {
      const texts = block.type === "list" ? block.items : block.type === "flow" ? block.steps.map(step => step.text) : [block.type === "heading" ? `${"#".repeat(block.level)} ${block.text}` : blockText(block)];
      for (const text of texts) {
        // Escaped and entity-encoded link destinations still need Markdown parsing.
        if (text.includes("#research-note/") || text.includes("\\") || text.includes("&")) ids.push(...researchTextNoteLinks(text));
      }
    }
    for (const id of ids) {
      if (targets.has(id)) continue;
      const basis = block.type === 'formula' && block.derivationReferences?.find(reference => reference.sourceNoteId === id);
      const excerpt = basis ? `推导依据 · ${basis.title}` : blockText(block).replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
      targets.set(id, { noteId: note.id, blockId: block.id, excerpt: excerpt.replace(/\s+/g, " ").slice(0, 140) });
    }
  }
  return targets;
}

export function buildResearchNoteBacklinks(notes: readonly ResearchNote[], targetId: string): ResearchNoteBacklink[] {
  return notes.flatMap(note => researchNoteTargets(note).get(targetId) ?? []);
}
