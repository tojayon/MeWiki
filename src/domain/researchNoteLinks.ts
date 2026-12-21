import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import type { ResearchNote, ResearchNotebookBlock } from "./researchNotebook.ts";
import { flattenResearchBlocks } from "./researchBlockTree.ts";
import { blockContentReferences } from "./researchNoteEmbed.ts";
import { readResearchNoteAtomAddress, validResearchLinkId, type ResearchNoteAtomAddress } from './researchNoteAtoms.ts';

const prefix = "#research-note/";
const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath);
type TextNode = {
  type: string; value?: string; url?: string; identifier?: string;
  position?: { start: { offset?: number }; end: { offset?: number } };
  children?: TextNode[];
};

export function researchNoteLinkUrl(id: string, atom?: ResearchNoteAtomAddress) {
  const note = prefix + encodeURIComponent(id).replace(/[()]/g, char => char === '(' ? '%28' : '%29');
  if (!atom) return note;
  const params = new URLSearchParams({ atom: atom.kind, block: atom.blockId });
  if (atom.childId !== undefined) params.set('child', atom.childId);
  return `${note}?${params}`;
}
export function parseResearchNoteLink(url: string | undefined): { noteId: string; atom?: ResearchNoteAtomAddress } | null {
  if (!url?.startsWith(prefix)) return null;
  try {
    const source = url.slice(prefix.length), at = source.indexOf('?');
    const query = at < 0 ? '' : source.slice(at + 1);
    if (!query.startsWith('atom=')) {
      const noteId = decodeURIComponent(source);
      return validResearchLinkId(noteId) ? { noteId } : null;
    }
    const noteId = decodeURIComponent(source.slice(0, at));
    decodeURIComponent(query); // URLSearchParams otherwise replaces malformed UTF-8.
    const params = new URLSearchParams(query);
    if (new Set(params.keys()).size !== params.size || [...params.keys()].some(key => !['atom', 'block', 'child'].includes(key))) return null;
    const atom = readResearchNoteAtomAddress({ blockId: params.get('block'), kind: params.get('atom'), childId: params.get('child') ?? undefined });
    return validResearchLinkId(noteId) && atom ? { noteId, atom } : null;
  } catch { return null; }
}
export function researchNoteLinkId(url: string | undefined): string | null {
  return parseResearchNoteLink(url)?.noteId ?? null;
}
export function researchNoteLinkMarkdown(note: Pick<ResearchNote, "id" | "title">, atom?: ResearchNoteAtomAddress & { title: string }) {
  const title = (atom?.title || note.title || "未命名笔记").replace(/[\r\n]+/g, " ").replace(/[\\[\]*_`~$<>]/g, "\\$&");
  return `[${title}](${researchNoteLinkUrl(note.id, atom)})`;
}

export function researchTextNoteLinks(text: string): string[] {
  const root = parser.parse(text) as TextNode;
  const definitions = new Map<string, string>();
  const result = new Set<string>();
  const visit = (node: TextNode, collect: boolean) => {
    if (["code", "inlineCode", "math", "inlineMath", "html"].includes(node.type)) return;
    if (!collect && node.type === "definition" && node.identifier && node.url) definitions.set(node.identifier, node.url);
    if (collect) {
      const url = node.type === "link" ? node.url : node.type === "linkReference" ? definitions.get(node.identifier ?? "") : undefined;
      const id = researchNoteLinkId(url);
      if (id) result.add(id);
    }
    node.children?.forEach(child => visit(child, collect));
  };
  visit(root, false); visit(root, true);
  return [...result];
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

export function insertResearchNoteMention(text: string, mention: ResearchNoteMention, note: Pick<ResearchNote, "id" | "title">, atom?: ResearchNoteAtomAddress & { title: string }) {
  const link = researchNoteLinkMarkdown(note, atom);
  return { text: text.slice(0, mention.start) + link + text.slice(mention.end), caret: mention.start + link.length };
}

export function remapLocalResearchAtomLinks(text: string, oldId: string, newId: string): string {
  const prefix = `${researchNoteLinkUrl(oldId)}?atom=`;
  if (!text.includes(prefix)) return text;
  const replacements: { start: number; end: number; value: string }[] = [];
  const visit = (node: TextNode) => {
    if (node.type === 'link' || node.type === 'definition') {
      const link = parseResearchNoteLink(node.url);
      const start = node.children?.at(-1)?.position?.end.offset ?? node.position?.start.offset;
      const end = node.position?.end.offset;
      if (link?.noteId === oldId && link.atom && node.url && start !== undefined && end !== undefined) {
        const offset = text.slice(start, end).indexOf(node.url);
        if (offset >= 0) replacements.push({ start: start + offset, end: start + offset + node.url.length, value: researchNoteLinkUrl(newId, link.atom) });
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
