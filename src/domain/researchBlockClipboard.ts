import { diagramText } from "./researchDiagram.ts";
import { externalContentText } from "../integrations/externalContent.ts";
import { serializeBookmarkMarkdown } from "./researchBookmark.ts";
import { serializeDecorationMarkdown } from "./researchDecoration.ts";
import { calloutTitleText } from "./researchCallout.ts";
import { researchTabsTitle } from "./researchExamples.ts";
import { noteEmbedSelectionError, resolveNoteEmbed } from "./researchNoteEmbed.ts";
import { serializeResearchFlowMarkdown } from "./researchFlow.ts";
import { serializeResearchMediaMarkdown } from "./researchMedia.ts";
import { renderedFormulaTex, type ResearchNotebookBlock, type ResearchNotebookState } from "./researchNotebook.ts";
import { cleanResearchMarkdownReferences, escapeResearchMarkdownLabel } from "./researchMarkdownReferences.ts";
import { serializeResearchRichMarkdown } from "./researchRichContent.ts";

const paragraphs = (...parts: (string | undefined)[]) => parts.filter(part => part?.trim()).join("\n\n");
const quote = (text: string) => text.replace(/\r\n?/g, "\n").split("\n").map(line => line ? `> ${line}` : ">").join("\n");

export function researchBlockClipboardMarkdown(state: ResearchNotebookState, noteId: string, block: ResearchNotebookBlock, selectedTab?: (blockId: string) => string | null | undefined): string {
  const clean = (text: string | undefined) => text && cleanResearchMarkdownReferences(text, state);
  const render = (item: ResearchNotebookBlock, ownerId: string): string => {
    switch (item.type) {
      case "decoration": return serializeDecorationMarkdown(item);
      case "paragraph":
      case "markdown": return clean(item.text) ?? "";
      case "heading": return clean(`${"#".repeat(item.level)} ${item.text}`) ?? "";
      case "list": return item.items.map(text => `- ${clean(text) ?? ""}`).join("\n");
      case "callout": {
        const heading = calloutTitleText(item);
        const content = paragraphs(heading && `**${escapeResearchMarkdownLabel(heading)}**`, clean(item.text),
          ...(item.blocks?.map(child => render(child, ownerId)) ?? []));
        return content && quote(content);
      }
      case "formula": {
        const formula = renderedFormulaTex(item, state.symbols);
        const tex = (formula.errors.length && item.tex ? item.tex : formula.tex).trim();
        const references = item.derivationReferences?.map(reference => escapeResearchMarkdownLabel(reference.title)).join("、");
        return paragraphs(references && `推导依据：${references}`, tex && `$$\n${tex}\n$$`, clean(item.caption), clean(item.conditions));
      }
      case "examples": {
        const selectedId = selectedTab?.(item.id);
        const tab = item.tabs.find(tab => tab.id === selectedId) ?? item.tabs[0];
        return paragraphs(`**${escapeResearchMarkdownLabel(researchTabsTitle(item))}**`, tab?.title && `### ${escapeResearchMarkdownLabel(tab.title)}`,
          ...(tab?.blocks.map(child => render(child, ownerId)) ?? []));
      }
      case "noteEmbed": {
        const source = resolveNoteEmbed(state.notes, item);
        const title = escapeResearchMarkdownLabel(source.note?.title || item.sourceTitle || "来源笔记");
        const error = noteEmbedSelectionError(state.notes, { noteId: ownerId, blockId: item.id }, item, false);
        const content = error || (source.note ? paragraphs(...source.items.map(entry => entry.block ? render(entry.block, source.note!.id) : "所引用的内容已删除。")) : "来源笔记已删除或不在当前资料库中。");
        return quote(paragraphs(title, content));
      }
      case "flow": return serializeResearchFlowMarkdown({ ...item, steps: item.steps.map(step => ({ ...step, text: clean(step.text) ?? "" })) });
      case "diagram": return item.mode === "megraph" ? diagramText(item) : item.mode === "mermaid" ? serializeResearchRichMarkdown(item)
        : paragraphs(item.title, ...item.strokes.filter(stroke => stroke.kind === "text").map(stroke => stroke.text));
      case "media": return clean(serializeResearchMediaMarkdown({ ...item, alt: item.alt || (item.kind === "image" ? "图片" : undefined) })) ?? "";
      case "bookmark": return clean(serializeBookmarkMarkdown(item)) ?? "";
      case "citation":
      case "dataset": return clean(serializeResearchRichMarkdown(item)) ?? "";
      case "external": return clean(externalContentText(item)) ?? "";
      case "evidence": return quote(paragraphs([item.runTitle, `t = ${item.time} s`, item.eventLabel].filter(Boolean).join(" · "), clean(item.note)));
    }
  };
  return render(block, noteId);
}
