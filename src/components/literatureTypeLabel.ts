import type { LiteratureItemType } from "../domain/researchCitation.ts";
import { t } from "../i18n/locale.ts";

const labels: Record<LiteratureItemType, string> = {
  "article-journal": "期刊论文", "article-magazine": "杂志文章", "article-newspaper": "报纸文章",
  book: "图书", chapter: "书籍章节", "paper-conference": "会议论文", report: "报告", thesis: "学位论文",
  webpage: "网页", dataset: "数据集", patent: "专利", preprint: "预印本", document: "文档", other: "其他",
};

export function literatureTypeLabel(type: string) {
  return t(labels[type as LiteratureItemType] ?? labels.other);
}
