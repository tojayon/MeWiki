import type { ResearchNotebookBlock } from "./researchNotebook.ts";
import { parseMarkdownReferences, type MarkdownNode } from "./researchMarkdownReferences.ts";
import { researchCaptionInputValue, researchTextEditorState } from "./researchTextPlaceholders.ts";

// Each Han character counts once, including those outside the BMP. Keep words,
// contractions and decimal numbers together, even directly next to Chinese.
const word = /\p{Script=Han}|(?:(?!\p{Script=Han})[\p{L}\p{N}]\p{M}*(?:(?<=\p{N})[.,](?=\p{N})|['’](?=\p{L}))?)+/gu;
const plainCount = (value?: string) => value?.match(word)?.length ?? 0;

export function countMarkdownWords(source = ""): number {
  if (!/[\x60$<[&*_~\\]|^[ \t>]*\d+[.)]\s|(?:https?:\/\/|www\.)/im.test(source)) return plainCount(source);
  const { root, definitions } = parseMarkdownReferences(source);
  function prose(node: MarkdownNode): string {
    switch (node.type) {
      case "text": case "inlineCode": return node.value ?? "";
      case "image": case "imageReference": return node.alt ?? "";
      case "code": case "math": case "inlineMath": return " ";
      case "link": case "linkReference": {
        const href = node.url ?? definitions.get(node.identifier ?? "");
        if (href?.startsWith("mewiki-cite:")) return " ";
        if (node.type === "link" && href && node.children?.length === 1) {
          const label = node.children[0].value;
          if (label && (label === href || "http://" + label === href)) return " ";
        }
        break;
      }
    }
    const separator = ["root", "list", "listItem", "table", "tableRow", "blockquote"].includes(node.type) ? " " : "";
    return node.children?.map(prose).join(separator) ?? "";
  }
  return plainCount(prose(root));
}

// Blocks are replaced immutably. Unchanged subtrees can reuse their total
// without retaining a note or storing a derived field in the library.
const counts = new WeakMap<ResearchNotebookBlock, number>();

function blockWords(block: ResearchNotebookBlock): number {
  switch (block.type) {
    case "paragraph": case "heading": case "markdown": {
      const kind = block.type === "markdown" ? block.kind : block.type;
      const text = block.type === "heading" ? "#".repeat(block.level) + " " + block.text : block.text;
      const draft = researchTextEditorState(text, kind);
      return draft.empty ? 0 : countMarkdownWords(draft.source);
    }
    case "list": return countMarkdownWords(researchTextEditorState(block.items.join("\n"), "list").source);
    case "callout": return (block.title === "提示" ? 0 : plainCount(block.title)) + plainCount(block.subtitle?.text)
      + countMarkdownWords(researchTextEditorState(block.text, "callout").source) + countNoteWords(block.blocks ?? []);
    case "examples": return (block.title === "标签页" ? 0 : plainCount(block.title)) + block.tabs.reduce((total, tab) =>
      total + (/^标签 \d+$/.test(tab.title) ? 0 : plainCount(tab.title)) + countNoteWords(tab.blocks), 0);
    case "flow": return plainCount(block.title)
      + block.steps.reduce((total, step) => total + plainCount(step.title) + countMarkdownWords(step.text), 0)
      + block.edges.reduce((total, edge) => total + plainCount(edge.label), 0);
    case "formula": return plainCount(researchCaptionInputValue(block.caption)) + countMarkdownWords(block.conditions);
    case "media": return plainCount(block.caption || block.alt);
    case "bookmark": return plainCount(block.title) + plainCount(block.description);
    case "diagram": case "dataset": return plainCount(block.title);
    case "citation": return countMarkdownWords(block.notes);
    case "external": case "evidence": return countMarkdownWords(block.note);
    case "decoration": case "noteEmbed": return 0;
  }
}

export function countNoteWords(blocks: readonly ResearchNotebookBlock[]): number {
  return blocks.reduce((total, block) => {
    let count = counts.get(block);
    if (count === undefined) {
      count = blockWords(block);
      counts.set(block, count);
    }
    return total + count;
  }, 0);
}
