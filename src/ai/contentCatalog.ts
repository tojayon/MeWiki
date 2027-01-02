import { researchMarkdownKinds, type ResearchMarkdownKind } from '../domain/researchMarkdown.ts';
import type { aiBlockFields } from './nativeSchema.ts';

export const literatureReferenceInstructions = '行内文献引用（角标）先 search_literature 核对文献。用 make_literature_reference 生成一组角标，示例 {"items":[{"id":"文献ID一","page":12},{"id":"文献ID二"}]}。id 取自检索结果或本批新增题录的 entryId，页码可省略。单篇无页码也可直接用 read_literature_entry 的 referenceMarkdown。先 read_block，保留 fields.text 源码及已有链接，在观点后原样插入返回的 referenceMarkdown，用 propose_edit 的 block-update 提交完整 fields.text。新增段落用 block-insert，整篇新笔记用 note-create 的 fields.content。readable 和 read_note.markdown 是阅读预览，不能回填。系统自动编号并生成文末参考文献，勿手写 [1]、上标标签或另加 citation 卡片。新增题录需与正文一起批准或先批准题录。';

export const folderInstructions = '整库授权下可管理笔记目录。先用 list_notes 传 foldersOnly:true 分页查目录，folderId 可筛选直属内容，空字符串表示顶层。用 propose_edit 的 folder-create 传 fields.name、library（默认 research）、parentId（默认顶层）。用回执 folderId 可在同批新建子目录或给笔记设置 fields.folderId。重命名、移动、删除传顶层 folderId。folder-rename 传 fields.name，folder-move 必传 fields.parentId（空字符串移至顶层）。创建和移动可传 fields.beforeFolderId 排到同级目录前，省略放末尾。禁止跨分区、同级重名或形成循环。folder-delete 不传 fields，直属笔记和子目录上提一级，顶层笔记移至未归档。每次目录操作单独暂存，按依赖顺序审阅。用 list_notes 加 draft:true 预览。';

export const noteCreateInstructions = '新建笔记用 propose_edit 的 note-create。只传 fields，title 必填，library 可选 foundation（基础理论）或 research（默认，研究记录），tags 是标签数组，content 是可选 Markdown 正文。归档先用 list_notes 的 foldersOnly:true 查授权目录，将同一分区下的目录 id 或本批 folder-create 返回的 folderId 填入 fields.folderId。整库范围含空目录，局部范围限已授权笔记的目录及祖先。无需先读新笔记，不传 noteId。同一批可用返回的 noteId 继续 block-insert、tab-insert、tab-update，合入同一条待审建议。引用其他笔记内容前先读取原笔记和来源块。每次 note-create 都会生成独立笔记，请勿重复创建。';

export const tabInstructions = '正文标签页是 examples。先 read_block 读取标签组的 tabs，blockId 指组，tabId 取自 tabs[].id。改名单页用 tab-update，新增单页用 tab-insert（可用 beforeTabId 指定位置），页名传顶层 title。block-update 的 fields.title 只改组名，不传 fields.tabs。新建整组用 block-insert examples，返回 blockId 和两个默认页的 tabs，可直接改名或加页。向新页插入内容时，在同一批用 block-insert 传回执的 container: {exampleBlockId, tabId}，与新页一起审阅。引用笔记内容用 noteEmbed，先完整 read_note 读取来源，再 read_block 核对每个来源块。';

export const decorationInstructions = '修饰块用 decoration。空白块传 {"kind":"spacer","height":72}，高度单位为像素。分页符传 {"kind":"pageBreak"}，在笔记顶层目标内容前插入，纸张视图从该内容另起一页。';
export const formulaStructureInstructions = '独立公式用原生 formula 块和 fields.parts。多行推导用 lineBreak 换行，对齐处用 alignmentPoint，禁止把整条等式或 aligned 等多行环境放进一个 latex 项。';
export const visualFormulaInstructions = formulaStructureInstructions +
  '先查词典，用 read_dictionary_entry 核对含义后用 symbol 的 entryId 和 bindings。运算符用 operator，仅未匹配的符号、矩阵、分段函数等局部结构可用 latex。' +
  '修改时先 read_block，保留未改项、source 和布局，提交完整 parts。仅修改说明时省略 parts 和 tex。只传 tex 会尝试拆分，失败时按 get_edit_schema 的 formulaExample 手动拆分后重试，不要改成 Markdown 绕过。';

export const formulaExample = {
  layout: 'aligned',
  parts: [
    { type: 'latex', tex: 'u' }, { type: 'alignmentPoint' }, { type: 'operator', operator: 'equals' }, { type: 'operator', operator: 'one' },
    { type: 'lineBreak' },
    { type: 'latex', tex: 'v' }, { type: 'alignmentPoint' }, { type: 'operator', operator: 'equals' }, { type: 'operator', operator: 'two' },
  ],
};

export const formulaDerivationInstructions = '公式左上角的推导依据使用 fields.derivationReferences 数组。每组用 title 显示定理或规则名称，用 sourceNoteId 和 blockIds 引用同一篇笔记中的一个或多个内容块。跨笔记分组。先 read_block 核对已有公式，完整 read_note 读取授权来源，再 read_block 逐个核对所选块。修改时传完整数组，保留其他组，传 [] 清除全部依据。';

export const noteEditInstructions = '修改笔记标题或属性先 read_note，再用 propose_edit 传 {"action":"note-update","noteId":"笔记ID","fields":{"title":"新标题"}}。调整所属目录传 fields.folderId，目录 ID 从 list_notes 的 foldersOnly:true 获取，传空字符串移至未归档。也可填同批 folder-create 返回的 folderId。整篇删除用 note-delete，须完整读完 read_note 的各项分页。修改已有块先 read_block，按实际类型查询 get_edit_schema，再用 block-update 传 noteId、blockId 和 fields。删除整块用 block-delete，只传 noteId、blockId 和 action。删除 Callout、标签组或单页时先 read_block 传 includeDescendants:true 读完子树，一次删除父块或用 tab-delete 删除指定 tabId，无需逐个删除子块。移动用 block-move，传目标 container（省略为笔记顶层）和可选 beforeBlockId，目标容器和定位块须先读取，移动到顶层须完整读笔记。标签页排序用 tab-move 和可选 beforeTabId。省略定位 ID 表示移至末尾。';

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
  paragraph: ['段落', '用 text 编写叙述和说明，可包含行内公式与词典引用。文献角标使用 make_literature_reference 返回的 referenceMarkdown。'],
  heading: ['标题', '用 text 与 level 表达章节层级。'],
  markdown: ['Markdown 内容块', '根据内容选择 kind，text 使用对应的 Markdown 源码。'],
  list: ['列表', '用 items 字符串数组列出并列要点。'],
  decoration: ['修饰块', decorationInstructions],
  formula: ['公式', visualFormulaInstructions + 'caption 是短说明。解释说明 conditions 使用与笔记正文相同的 Markdown，支持行内公式和符号、术语、笔记引用。设置 showExplanation: true 可在公式下方显示。推导依据 derivationReferences 可分组引用定理、公式或证明段落。'],
  callout: ['Callout 提示框', '用 title 和 text 标出假设、注意事项、结论或提醒。'],
  examples: ['标签页', '并列展示案例或方案。' + tabInstructions],
  media: ['媒体与附件', 'kind 区分 image、audio、video、pdf、file，使用授权范围内的已有附件引用或支持的 URL。'],
  bookmark: ['网页链接', '展示网页标题、摘要和 URL。'],
  citation: ['文献引用', '独立文献卡片，可记录阅读说明和 PDF。正文行内角标请使用 make_literature_reference 返回的 referenceMarkdown，写入段落原文。'],
  dataset: ['数据与图表', '用 columns、rows 和 chart 表达数据及折线、散点或柱图。'],
  diagram: ['绘图与流程图', '支持 Mermaid、草图和 MeGraph 白板。新建白板用 mode=megraph，读取可见图用 read_block，增量绘图用 graphPatch，可移动宿主卡片并接线。'],
  flow: ['流程块', '用 steps 和 edges 表达带正文的 Callout 步骤卡片及其连线。编辑已有卡片用 flow-step-update 和 stepId；调整结构才更新列表与布局。'],
  noteEmbed: ['引用笔记内容', '实时展示已读取的来源笔记及其内容块，使用 sourceNoteId 与 blockIds。'],
  external: ['插件来源', '可编辑已有内容的备注 note。'],
  evidence: ['研究证据', '可编辑已有回放证据的备注 note。'],
} satisfies Record<keyof typeof aiBlockFields, [string, string]>;

export const aiContentTypes = (Object.keys(descriptions) as (keyof typeof descriptions)[]).map(type => {
  const [label, description] = descriptions[type];
  const actions = ['block-update', 'block-delete', 'block-move', ...(type === 'external' || type === 'evidence' ? [] : ['block-insert']),
    ...(type === 'flow' ? ['flow-step-update'] : type === 'examples' ? ['tab-insert', 'tab-update', 'tab-delete', 'tab-move'] : [])];
  return { type, label, description, actions, ...(type === 'markdown' ? {
    kinds: researchMarkdownKinds.map(kind => {
      const [label, description] = markdownDescriptions[kind];
      return { kind, label, description };
    }),
  } : {}) };
});
