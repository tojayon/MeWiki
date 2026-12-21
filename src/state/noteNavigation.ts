import { findResearchBlock } from "../domain/researchBlockTree.ts";
import { validResearchLinkId } from "../domain/researchNoteAtoms.ts";
import type { ResearchNote } from "../domain/researchNotebook.ts";
import { t } from "../i18n/locale.ts";

export interface NoteDestination {
  libraryId: string;
  noteId: string;
  blockId?: string;
}

export function noteDestinationUrl(origin: string, target: NoteDestination) {
  // Never copy an iframe connection, publication ticket or settings URL.
  const url = new URL("/", origin);
  url.searchParams.set("library", target.libraryId);
  url.searchParams.set("note", target.noteId);
  if (target.blockId !== undefined) url.searchParams.set("block", target.blockId);
  return url.href;
}

export function readNoteDestination(url: URL): NoteDestination | undefined {
  const params = url.searchParams;
  if (!params.has("note") && !params.has("block")) return;
  const libraryId = params.get("library");
  const noteId = params.get("note");
  const blockId = params.get("block");
  if (url.pathname !== "/" || url.hash || [...params.keys()].some(key => !["library", "note", "block"].includes(key)) ||
      params.size !== new Set(params.keys()).size || !validResearchLinkId(libraryId) ||
      !validResearchLinkId(noteId) || (blockId !== null && !validResearchLinkId(blockId))) {
    throw new Error(t("笔记链接不完整或格式错误。请重新复制链接。"));
  }
  return { libraryId, noteId, ...(blockId === null ? {} : { blockId }) };
}

export function checkNoteDestination(target: NoteDestination, libraryId: string, notes: readonly ResearchNote[]) {
  const note = target.libraryId === libraryId && notes.find(item => item.id === target.noteId);
  if (!note) throw new Error(t("指定资料库中没有此笔记。请检查来源或重新复制链接。"));
  if (target.blockId && !findResearchBlock(note.blocks, target.blockId)) {
    throw new Error(t("此笔记中找不到指定内容块。请重新复制链接。"));
  }
}

export async function copyNoteDestination(target: NoteDestination) {
  try {
    await navigator.clipboard.writeText(noteDestinationUrl(location.origin, target));
  } catch {
    throw new Error(t("复制失败，请允许浏览器访问剪贴板后重试。"));
  }
}
