import katex from "katex";
import type { Node as EditorNode } from "prosemirror-model";
import { dictionaryReferenceBindings, dictionaryReferenceId, formatTermReference, resolveTermReferenceSymbol, termForSymbol, termSymbolBindings, termReferenceSelection } from "../domain/researchTerms.ts";
import { resolveSymbolEntry } from "../domain/researchDictionary.ts";
import { parseResearchNoteLink, researchNoteLinkTitle } from "../domain/researchNoteLinks.ts";
import { createNoteReferenceIcon } from './researchNoteReferenceIcons.ts';
import { t } from "../i18n/locale.ts";
import { ResearchNoteLinkContext } from "./ResearchNoteLinkContext.ts";
import type { ContextType } from "react";
import { literatureReferenceLabel, parseLiteratureReference } from "../domain/researchCitation.ts";

export function referencePresentation(node: EditorNode, context: ContextType<typeof ResearchNoteLinkContext>) {
  const { href, kind, label } = node.attrs;
  if (kind === "location") return { text: label, missing: false, title: node.attrs.path || label };
  const citations = kind === "citation" ? parseLiteratureReference(href) : null;
  if (citations) return { text: literatureReferenceLabel(citations, context?.citationNumbers ?? new Map(), t("页")), missing: false, title: t("引用的文献") };
  const id = dictionaryReferenceId(href);
  const term = kind === "term" ? context?.terms.find(item => item.id === id) : undefined;
  const symbol = kind === "symbol" ? context?.symbols.find(item => item.id === id) : undefined;
  const link = kind === 'note' ? parseResearchNoteLink(href) : null;
  const note = link && context?.notes.find(item => item.id === link.noteId);
  const noteTitle = link ? researchNoteLinkTitle(link, note ?? undefined) : undefined;
  const selection = termReferenceSelection(href);
  const attached = term ? resolveTermReferenceSymbol(selection, context?.symbols ?? []) : undefined;
  const text = term ? formatTermReference(term, selection) : symbol ? resolveSymbolEntry(symbol, { ...Object.fromEntries(symbol.slots.map(slot => [slot.key, slot.defaultValue])), ...dictionaryReferenceBindings(href) }).tex : link?.customLabel ? label : noteTitle ?? label;
  const missing = kind !== "file" && !term && !symbol && !noteTitle;
  return { text, tex: symbol ? text : undefined, attached, missing, atomKind: link?.blockIds ? 'blocks' as const : link?.atom?.kind,
    title: term ? term.meaning : symbol ? termForSymbol(context?.terms, symbol.id, termSymbolBindings(symbol, dictionaryReferenceBindings(href)))?.meaning ?? symbol.meaning : link?.atom && noteTitle ? `${note?.title || t('未命名笔记')} · ${noteTitle}` : noteTitle ?? (kind === 'file' ? t('附件引用') : note ? t('引用内容已移除') : t('引用来源已移除')) };
}

export function paintReference(element: HTMLElement, node: EditorNode, context: ContextType<typeof ResearchNoteLinkContext>) {
  const presentation = referencePresentation(node, context);
  element.dataset.referenceKind = node.attrs.kind;
  element.dataset.mewikiReference = node.attrs.source;
  element.dataset.mewikiReferenceLabel = node.attrs.label;
  const dictionaryClass = !presentation.missing && ["term", "symbol"].includes(node.attrs.kind) ? ` research-dictionary-${node.attrs.kind}-reference` : "";
  const linkClass = node.attrs.kind === 'note' ? ' research-note-link' : node.attrs.kind === 'file' ? ' research-file-link' : node.attrs.kind === 'citation' ? ' research-literature-reference' : '';
  element.className = `research-reference-atom${dictionaryClass}${linkClass}${presentation.missing ? " is-missing" : ""}`;
  element.title = presentation.title;
  if (node.attrs.kind === "location") element.classList.add("research-location-link");
  element.setAttribute("aria-label", node.attrs.kind === "note" ? t`查看引用：${presentation.text}` : dictionaryClass ? node.attrs.kind === "term"
    ? t`术语：${presentation.text}` + (presentation.attached ? ` · ${presentation.attached.entry.name}` : "")
    : t`符号：${context?.symbols.find(entry => entry.id === dictionaryReferenceId(node.attrs.href))?.name ?? presentation.title}` : t`编辑引用：${presentation.tex ? presentation.title : presentation.text}`);
  element.replaceChildren();
  if (node.attrs.kind === 'file') {
    element.textContent = presentation.text;
    return;
  }
  if (node.attrs.kind === 'note') element.append(createNoteReferenceIcon(presentation.atomKind));
  if (presentation.attached?.tex) {
    const formula = document.createElement("span");
    formula.className = "formula research-term-attached-symbol";
    formula.innerHTML = katex.renderToString(presentation.attached.tex, { throwOnError: false, output: "htmlAndMathml" });
    element.append(presentation.text, " ", formula);
    return;
  }
  const label = document.createElement("span");
  if (presentation.tex) label.innerHTML = katex.renderToString(presentation.tex, { throwOnError: false, strict: "ignore", trust: false });
  else label.textContent = presentation.text;
  element.append(label);
}
