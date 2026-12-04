import { describe, expect, it } from "vitest";
import { researchBlockClipboardMarkdown } from "./researchBlockClipboard.ts";
import { createNotebookFixture } from "./testUtils/notebook.ts";

describe("copying a research block as Markdown", () => {
  it("resolves current reference labels, preserves formulas and leaves code and web links alone", () => {
    const state = createNotebookFixture();
    state.terms = [{ id: "sampling", name: "采样周期", englishAbbreviation: "SP", meaning: "采样间隔", aliases: [] }];
    const source = [
      "**[旧名称][term]** 与 [$x$](mewiki-symbol:example-vector?x2=i&x3=)、$y^2$、[旧笔记标题](#research-note/fixture-summary)，[公开网页][web]。",
      "已移除词条中的公式：[$\\\\frac{a}{b}$](mewiki-symbol:deleted)。",
      "$$\n\\begin{aligned}a &= b\\\\ c &= d\\end{aligned}\n$$",
      "`[#原样](mewiki-term:sampling)`",
      "```md\n[保留代码示例](mewiki-symbol:example-vector)\n```",
      "[term]: mewiki-term:sampling?display=english-abbreviation\n[web]: https://example.com/reference",
    ].join("\n\n");
    const copied = researchBlockClipboardMarkdown(state, "fixture-definition", { id: "row", type: "markdown", kind: "markdown", text: source });
    expect(copied).toContain("**SP** 与 $\\boldsymbol{x}_{i}$、$y^2$、结果摘要，[公开网页][web]。");
    expect(copied).toContain("已移除词条中的公式：$\\frac{a}{b}$。");
    expect(copied).toContain("$$\n\\begin{aligned}a &= b\\\\ c &= d\\end{aligned}\n$$");
    expect(copied).toContain("`[#原样](mewiki-term:sampling)`");
    expect(copied).toContain("```md\n[保留代码示例](mewiki-symbol:example-vector)\n```");
    expect(copied).toContain("[web]: https://example.com/reference");
    expect(copied).not.toContain("[term]:");
    expect(copied).not.toContain("mewiki-symbol:deleted");
  });

  it("copies the selected tab and renders composed formula parts without internal snapshots", () => {
    const state = createNotebookFixture();
    const copied = researchBlockClipboardMarkdown(state, "fixture-definition", { id: "tabs", type: "examples", title: "推导", tabs: [
      { id: "first", title: "未选中", blocks: [{ id: "text", type: "paragraph", text: "另一页文字" }] },
      { id: "second", title: "当前页", blocks: [{ id: "eq", type: "formula", tex: "旧缓存", parts: [
        { type: "symbol", entryId: "example-vector", bindings: { x1: "2", x2: "i" } },
      ], caption: "向量", conditions: "$i > 0$" }] },
    ] }, () => "second");
    expect(copied).toBe("**推导**\n\n### 当前页\n\n$$\n\\boldsymbol{x}^{2}_{i}\n$$\n\n向量\n\n$i > 0$");
  });

  it("retains Markdown tables, with no inaccessible attachment addresses", () => {
    const state = createNotebookFixture(), asset = "b".repeat(64);
    const source = `| 公式 | 附件 |\n| --- | --- |\n| [$x$](mewiki-symbol:example-vector?x2=i) | [原文](webbench-asset:${asset}#page=2) |\n\n![示意图](webbench-asset:${asset})`;
    expect(researchBlockClipboardMarkdown(state, "fixture-definition", { id: "row", type: "markdown", kind: "table", text: source }))
      .toBe("| 公式 | 附件 |\n| --- | --- |\n| $\\boldsymbol{x}_{i}(t)$ | 原文 |\n\n示意图");
  });

  it("keeps touching formulas separate and protects table cells from formula pipes", () => {
    const state = createNotebookFixture();
    const symbol = state.symbols.find(item => item.id === "example-vector")!;
    symbol.notation = "|x|";
    const source = "已有 $a$[$x$](mewiki-symbol:example-vector)[$x$](mewiki-symbol:example-vector)。\n\n| 公式 |\n| --- |\n| [$x$](mewiki-symbol:example-vector) |";
    expect(researchBlockClipboardMarkdown(state, "fixture-definition", { id: "row", type: "paragraph", text: source }))
      .toBe("已有 $a$ $|x|$ $|x|$。\n\n| 公式 |\n| --- |\n| $\\vert x\\vert $ |");
  });
});
