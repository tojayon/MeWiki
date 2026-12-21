import { describe, expect, it } from "vitest";
import { isLocationHref, locationMarkdown, locationTrigger } from "./researchLocation.ts";
import { createReferenceDocument, referenceClipboardSource, researchReferenceTokens } from "./researchReferenceEditor.ts";
import { parseResearchTable, serializeResearchTable, setTableCell } from "./researchTable.ts";

const path = "E003 / P013 / V004 / C025 / R007 · rP_ABC";
const href = "http://127.0.0.1:4183/?page=reference#" +
  encodeURIComponent(JSON.stringify({ v: 1, kind: "position", at: { caseId: "C025" } }));

describe("行内实验位置", () => {
  it("支持中英文输入，保留公式、网址、转义和已有链接", () => {
    for (const text of ["&", "如图＆", "配置见&", "设 $a=b$，&"]) expect(locationTrigger(text), text).toBe(true);
    for (const text of ["[a](http://localhost/x?a=1&", "https://example.org/?t=1&", "\\&", "$a&", "&&", "`code&", "正文"]) expect(locationTrigger(text), text).toBe(false);
  });
  it("只识别本机地址中的位置链接，其他外链与快照维持原状", () => {
    expect(isLocationHref(href)).toBe(true);
    for (const value of [href.replace("127.0.0.1", "example.org"), href.replace("position", "parameter-set"),
      href.replace("127.0.0.1", "127.0.0.1@other.host"), "http://localhost/?page=reference#%zz"]) {
      expect(isLocationHref(value)).toBe(false);
    }
  });
  it("默认路径、自定文字和完整提示经过表格与剪贴板往返后仍可定位", () => {
    for (const label of ["", "  ", "状态响应 [t] | C_3 & **测量**", "控制量 <i> $x$"]) {
      const raw = locationMarkdown({ label, path, href });
      const table = parseResearchTable("| 层级 |\n| --- |\n| 内容 |")!;
      const cell = parseResearchTable(serializeResearchTable(setTableCell(table, 1, 0, raw)))!.rows[1][0];
      const para = createReferenceDocument("查看" + cell + "。").firstChild!;
      expect(para.childCount).toBe(3);
      expect(para.child(1).attrs).toMatchObject({ label: label.trim() || path, href, path, kind: "location" });
      const copy = referenceClipboardSource(para.content);
      expect(researchReferenceTokens(copy)).toMatchObject([{ href, path, kind: "location", label: label.trim() || path }]);
    }
  });
});
