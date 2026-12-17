import { researchMarkdownKinds, type ResearchMarkdownKind } from '../domain/researchMarkdown.ts';
import type { aiBlockFields } from './nativeSchema.ts';

export const formulaDerivationInstructions = '公式左上角的推导依据使用 fields.derivationReferences 数组。每组用 title 显示定理或规则名称，用 sourceNoteId 和 blockIds 引用同一篇笔记中的一个或多个内容块。跨笔记分组。先 read_block 核对已有公式，完整 read_note 读取授权来源，再 read_block 逐个核对所选块。修改时传完整数组，保留其他组，传 [] 清除全部依据。';

const markdownDescriptions = {
  quote: ['引用', '需要保留引文层级时使用 Markdown 引用标记。'],
  code: ['代码块', '代码正文放在带语言标记的围栏中。'],
  orderedList: ['有序列表', '需要编号的步骤、条款或推导。'],
  taskList: ['待办列表', '需要勾选完成状态的事项。'],
  table: ['表格', '用带表头和分隔行的 GFM 表格对照参数或整理少量数据。'],
  image: ['Markdown 图片', '正文中的图片引用。需要对齐、尺寸或附件时使用 media。'],
  divider: ['分隔线', '用 --- 分隔内容。'],
  markdown: ['通用 Markdown', '保留无法归为单一类型的 Markdown 内容。'],
} satisfies Record<ResearchMarkdownKind, [string, string]>;

const descriptions = {
  paragraph: ['段落', '用 text 编写叙述和说明，可包含行内公式与词典引用。'],
  heading: ['标题', '用 text 与 level 表达章节层级。'],
  markdown: ['Markdown 内容块', '根据内容选择 kind，text 使用对应的 Markdown 源码。'],
  list: ['列表', '用 items 字符串数组列出并列要点。'],
  formula: ['公式', '用于独立公式。使用符号词典时，把完整读取的 entryId 写入 parts。caption 是短说明。解释说明 conditions 使用与笔记正文相同的 Markdown，支持行内公式和符号、术语、笔记引用。设置 showExplanation: true 可在公式下方显示。推导依据 derivationReferences 可分组引用定理、公式或证明段落。'],
  callout: ['Callout 提示框', '用 title 和 text 标出假设、注意事项、结论或提醒。'],
  examples: ['标签页', '用于并列案例或方案。已有标签页可通过 container 定位，页内内容块单独插入或编辑。'],
  media: ['媒体与附件', 'kind 区分 image、audio、video、pdf、file，使用授权范围内的已有附件引用或支持的 URL。'],
  bookmark: ['网页链接', '展示网页标题、摘要和 URL。'],
  citation: ['文献引用', '用作者、年份、期刊、DOI 与阅读说明记录来源。'],
  dataset: ['数据与图表', '用 columns、rows 和 chart 表达数据及折线、散点或柱图。'],
  diagram: ['绘图与流程图', '用 Mermaid 源码或绘图笔画表达时序、结构或图示。'],
  flow: ['流程块', '用 steps 和 edges 表达带正文的 Callout 步骤卡片及其连线。编辑已有卡片用 flow-step-update 和 stepId；调整结构才更新列表与布局。'],
  noteEmbed: ['引用笔记内容', '实时展示已读取的来源笔记及其内容块，使用 sourceNoteId 与 blockIds。'],
  external: ['插件来源', '可编辑已有内容的备注 note。'],
  evidence: ['研究证据', '可编辑已有回放证据的备注 note。'],
} satisfies Record<keyof typeof aiBlockFields, [string, string]>;

export const aiContentTypes = (Object.keys(descriptions) as (keyof typeof descriptions)[]).map(type => {
  const [label, description] = descriptions[type];
  const actions = ['block-update', ...(type === 'external' || type === 'evidence' ? [] : ['block-insert']),
    ...(type === 'flow' ? ['flow-step-update'] : [])];
  return { type, label, description, actions, ...(type === 'markdown' ? {
    kinds: researchMarkdownKinds.map(kind => {
      const [label, description] = markdownDescriptions[kind];
      return { kind, label, description };
    }),
  } : {}) };
});
