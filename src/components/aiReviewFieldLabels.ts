import { t } from '../i18n/locale.ts';
import { noteFolderPath } from '../ai/noteFolders.ts';
import type { AiNativeEdit } from '../ai/nativeEdits.ts';
import { normalizeResearchFolders } from '../domain/researchFolders.ts';
import type { ResearchNotebookState } from '../domain/researchNotebook.ts';

/** Resolve historical paths from the reviewed ancestors, including parents created in the same batch. */
export function reviewFolderSnapshot(state: ResearchNotebookState, edit: AiNativeEdit) {
  if (!edit.folderBaseline) return state;
  try {
    const { folders } = JSON.parse(edit.folderBaseline);
    return Array.isArray(folders) ? { ...state, folders: normalizeResearchFolders(folders) } : state;
  } catch { return state; }
}

export function reviewFolderName(state: ResearchNotebookState, value: unknown) {
  if (!value || typeof value !== 'string') return t('未归档');
  return noteFolderPath(new Map(state.folders?.map(folder => [folder.id, folder])), value) || t('目录已移除');
}

export function reviewFolderValue(state: ResearchNotebookState, key: string, value: unknown) {
  if (key === 'folderId') return reviewFolderName(state, value);
  if (key === 'parentId') return value ? reviewFolderName(state, value) : t('顶层');
  if (key === 'beforeFolderId') return value ? reviewFolderName(state, value) : t('同级末尾');
}

export function aiReviewFieldLabel(field: string): string {
  const labels: Record<string, string> = {
    graph: t('MeGraph 白板'), graphPatch: t('MeGraph 白板'),
    tab: t('标签页'), tabs: t('标签页'), folderId: t('所属目录'),
    parentId: t('上级目录'), beforeFolderId: t('排在此目录前'), order: t('排序值'),
    height: t('空白块高度（像素）'), spacer: t('空白块'), pageBreak: t('分页符'),
    title: t('标题'), blocks: t('正文'), content: t('建议正文'), text: t('内容'), name: t('名称'), meaning: t('定义'), englishName: t('英文名称'), englishAbbreviation: t('英文缩写'), chineseAbbreviation: t('中文缩写'),
    aliases: t('别名'), aliasEntries: t('别名'), atoms: t('原子词汇'), tags: t('标签'), scope: t('适用范围'), unit: t('单位'), status: t('状态'), symbolId: t('关联符号'), symbolBindings: t("符号取值"), symbolMatch: t("匹配位置"),
    pdf: 'PDF', pdfName: t('PDF 原文'), pdfPage: t('PDF 页码'), volume: t('卷'), issue: t('期'), pages: t('出版页码'), articleNumber: t('文章号'),
    itemType: t('文献类型'), citationKey: t('引用键'), editors: t('编辑者'), publisher: t('出版社'), publisherPlace: t('出版地'), edition: t('版次'), series: t('丛书'), seriesNumber: t('丛书编号'), version: t('版本'), isbn: 'ISBN', issn: 'ISSN', abstract: t('摘要'), keywords: t('关键词'), language: t('语言'), accessedDate: t('访问日期'), archive: t('存档库'), archiveLocation: t('存档编号'), pmid: 'PMID', arxivId: 'arXiv ID', shortTitle: t('短标题'), rights: t('版权'),
    notation: t('符号模板'), slots: t('索引槽位'), category: t('分类'), library: t('笔记分区'), researchType: t('研究类型'), basisNoteIds: t('依据笔记'), reviewStatus: t('核对状态'),
    createdAt: t('创建时间'), updatedAt: t('修改时间'), reviewedAt: t('核对时间'), frontmatter: t('自定义属性'), noteIds: t('笔记'), annotations: t('角色标记'), relations: t('理论关系'), view: t('地图布局'),
    tex: 'LaTeX', caption: t('说明'), conditions: t('解释说明'), showExplanation: t('在正文中显示说明'), derivationReferences: t('推导依据'), parts: t('内容'), outputs: t('结果'), layout: t('布局'), section: t('理论分区'),
    items: t('内容'), columns: t('列'), rows: t('行'), notes: t('备注'), note: t('备注'), description: t('说明'), url: t('链接'), siteName: t('网站名称'), authors: t('作者'), year: t('年份'), venue: t('来源'), doi: 'DOI',
    source: t('来源'), kind: t('类型'), type: t('类型'), assetId: t('资源标识'), sourceNoteId: t('来源笔记'), blockIds: t('内容块'), sourceTitle: t('来源标题'), alt: t('替代文字'),
    labelPosition: t('名称位置'), appearance: t('面板配色'), borderColor: t('边框颜色'), backgroundColor: t('内容背景色'), headerBackground: t('标签栏背景色'), labelBackground: t('徽标背景色'), labelColor: t('徽标文字色'), accentColor: t('选中标签颜色'),
    key: t('位置'), defaultValue: t('默认值'), borderStyle: t('边框样式'), borderWidth: t('边框宽度'), level: t('标题级别'), number: t('步骤编号'),
    active: t('使用中'), deprecated: t('已停用'), pending: t('待核对'), reviewing: t('核对中'), reviewed: t('已核对'), foundation: t('基础理论'), research: t('研究记录'), derivation: t('推导'), application: t('应用'),
    time: t('时间'), index: t('索引'), state: t('状态'), control: t('控制'), communication: t('通信'), scheduler: t('调度'), evaluation: t('评估'), custom: t('自定义'),
    x1: t('右上角标 x1'), x2: t('右下角标 x2'), x3: t('右侧变量 x3'),
    'article-journal': t('期刊论文'), 'article-magazine': t('杂志文章'), 'article-newspaper': t('报纸文章'), book: t('图书'), chapter: t('书籍章节'), 'paper-conference': t('会议论文'), report: t('报告'), thesis: t('学位论文'), webpage: t('网页'), dataset: t('数据集'), patent: t('专利'), preprint: t('预印本'), document: t('文档'), other: t('其他'),
    left: t('靠左'), center: t('居中'), right: t('靠右'), given: t('前提条件'), conclusion: t('结论'), target: t('目标'), entryId: t('词条'), noteId: t('笔记'), blockId: t('内容块'), bindings: t('变量'),
  };
  return labels[field] ?? field;
}

/** Structured dictionary fields are shared by the conflict and version comparisons. */
export function reviewEntryValue(key: string, value: unknown, symbolName?: (id: string) => string | undefined) {
  if (key === 'kind' && (value === 'spacer' || value === 'pageBreak')) return aiReviewFieldLabel(value);
  if (key === 'symbolId' && typeof value === 'string') return value ? symbolName?.(value) || value : t('无关联符号');
  if ((key === 'category' || key === 'status') && typeof value === 'string') return aiReviewFieldLabel(value);
  if (!Array.isArray(value)) return;
  if (['tags', 'aliases', 'keywords'].includes(key) && value.every(item => typeof item === 'string')) return value.join('、') || '—';
  if (!['aliasEntries', 'atoms', 'slots'].includes(key)) return;
  const entries: string[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') return;
    if (key === 'aliasEntries' && typeof item.name === 'string') entries.push(item.name);
    else if (key === 'atoms' && typeof item.text === 'string' && typeof item.meaning === 'string')
      entries.push([item.text, item.meaning].filter(Boolean).join(' · '));
    else if (key === 'slots' && typeof item.key === 'string' && typeof item.defaultValue === 'string')
      entries.push([aiReviewFieldLabel(item.key), item.defaultValue || '—', typeof item.description === 'string' && item.description].filter(Boolean).join(' · '));
    else return;
  }
  return entries.join(key === 'aliasEntries' ? '、' : '\n') || '—';
}
