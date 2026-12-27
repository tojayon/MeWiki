import { describe, expect, it } from "vitest";
import { defaultCalloutAppearance } from "./researchCallout.ts";
import { createResearchContentBlock, type ResearchNotebookBlock } from "./researchNotebook.ts";
import { countMarkdownWords, countNoteWords } from "./researchWordCount.ts";

describe("note body word count", () => {
  it("counts mixed Chinese, words and numbers without punctuation or formatting", () => {
    expect(countMarkdownWords("测𠀀试，MeWiki 3.14 与 AI2！")).toBe(7);
    expect(countMarkdownWords("# 英文 **don't** re<mark>view</mark> ~~again~~")).toBe(5);
    expect(countMarkdownWords("1. 甲\n2. 乙\n\n- [x] 完成")).toBe(4);
    expect(countMarkdownWords("| Name | Value |\n| --- | --- |\n| 实验 | 42 |")).toBe(5);
  });

  it("counts link labels but excludes source targets, math, metadata, and citation markers", () => {
    expect(countMarkdownWords("[笔记](#research-note/long-id) [词][id] [文献](mewiki-cite:ref=abcd)\n\n[id]: mewiki-term:extra")).toBe(3);
    expect(countMarkdownWords("见 https://example.com/123 <https://example.com> [详情](https://example.com)")).toBe(3);
    expect(countMarkdownWords("说明 $x = y$。\n\n```python\nprint(123)\n```\n\n<!-- ignored -->")).toBe(2);
    expect(countNoteWords([
      { id: "f", type: "formula", caption: "公式", conditions: "有效 $x$", tex: "x=y" },
      { id: "n", type: "noteEmbed", sourceNoteId: "other", sourceTitle: "源文", blockIds: ["paragraph"] },
      { id: "r", type: "citation", title: "Bibliography", year: "2026", notes: "备注" },
    ])).toBe(6);
  });

  it("counts inactive tabs and nested blocks once, refreshing edited branches independently", () => {
    const tab: Extract<ResearchNotebookBlock, { type: "examples" }> = {
      id: "tabs", type: "examples", tabs: [
        { id: "a", title: "标签 1", blocks: [{ id: "p", type: "paragraph", text: "两字" }] },
        { id: "b", title: "乙", blocks: [{ id: "c", type: "callout", title: "注", text: "正文",
          appearance: defaultCalloutAppearance, blocks: [{ id: "l", type: "list", items: ["one", "two"] }] }] },
      ],
    };
    expect(countNoteWords([tab])).toBe(8);
    expect(countNoteWords([{ ...tab, tabs: [{ ...tab.tabs[0], blocks: [] }, tab.tabs[1]] }])).toBe(6);
    expect(countNoteWords([tab])).toBe(8);
  });

  it("does not inflate an empty document with editor templates and placeholder text", () => {
    for (const kind of ["paragraph", "callout", "examples", "heading", "table", "code", "flow", "orderedList", "formula"] as const)
      expect(countNoteWords([createResearchContentBlock(kind)!]), kind).toBe(0);
    expect(countNoteWords([{ id: "a", type: "paragraph", text: "点击此处记录研究内容。" }])).toBe(0);
  });
});
