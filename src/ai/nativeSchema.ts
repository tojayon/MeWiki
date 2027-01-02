import { graphPatchSchema } from 'megraph-commands';
import { compileAiFieldValidator } from './fieldValidation.ts';
import type { ResearchNotebookBlock } from '../domain/researchNotebook.ts';
import { formulaOperators } from '../domain/researchDictionary.ts';
import { flowGroupRegionMinHeight, flowStepExpansionLimit, flowLabelWidth, flowLimits, flowPorts, flowPortMin, flowPortMax, flowSplitMin, flowSplitMax, flowStepMinShare, flowWireAlignmentSides, flowWireAxes, flowWireOffsetLimit, flowWireSegmentLimit } from '../domain/researchFlow.ts';
import { researchMarkdownKinds } from '../domain/researchMarkdown.ts';
import { defaultSpacerHeight, maxSpacerHeight, minSpacerHeight } from '../domain/researchDecoration.ts';
import { literatureItemTypes } from '../domain/researchCitation.ts';
import { calloutSubtitleMaxLength } from '../domain/researchCallout.ts';
import { NOTE_EMBED_MAX_SELECTION } from '../domain/researchNoteEmbed.ts';
import { formulaDerivationInstructions, visualFormulaInstructions } from './contentCatalog.ts';
import { theoryMapCardPresentationFields } from '../domain/theoryMapCardAppearance.ts';
import { theoryMapCardEdgesSchema } from '../domain/theoryMapCardEdges.ts';

export const aiString = { type: 'string', maxLength: 40000 };
const short = { type: 'string', maxLength: 1000 };
const strings = { type: 'array', items: short, maxItems: 250 };
const number = { type: 'number' };
const boolean = { type: 'boolean' };
export const aiObject = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });
const array = (items: unknown, maxItems = 250) => ({ type: 'array', items, maxItems });
const enumeration = (values: readonly string[]) => ({ type: 'string', enum: values });
const bindings = { type: 'object', additionalProperties: short, maxProperties: 100 };
const source = { anyOf: [aiObject({ type: { const: 'asset' }, assetId: short }, ['type', 'assetId']), aiObject({ type: { const: 'url' }, url: short }, ['type', 'url'])] };
const reference = aiObject({ noteId: short, blockId: short }, ['noteId']);
const position = aiObject({ x: number, y: number }, ['x', 'y']);
const layout = aiObject({ positions: { type: 'object', additionalProperties: position }, viewport: aiObject({ x: number, y: number, zoom: number }, ['x', 'y', 'zoom']) }, ['positions']);
const annotation = aiObject({ ref: reference, role: enumeration(['foundation', 'assumption', 'model', 'unclassified']) }, ['ref', 'role']);
const mapCard = { anyOf: [
  aiObject({ id: short, type: { const: 'note' }, noteId: short, ...theoryMapCardPresentationFields }, ['id', 'type', 'noteId']),
  aiObject({ id: short, type: { const: 'line' }, noteId: short, blockId: short, blockIds: { ...array(short, 200), minItems: 1 }, ...theoryMapCardPresentationFields }, ['id', 'type', 'noteId', 'blockId']),
  aiObject({ id: short, type: { const: 'symbol' }, symbolId: short, symbolBindings: aiObject({ x1: short, x2: short, x3: short }), ...theoryMapCardPresentationFields }, ['id', 'type', 'symbolId']),
  aiObject({ id: short, type: { const: 'term' }, termId: short, ...theoryMapCardPresentationFields }, ['id', 'type', 'termId']),
] };
const formulaSource = aiObject({ noteId: short, formulaId: short, outputId: short }, ['noteId', 'formulaId', 'outputId']);
const formulaPart = { anyOf: [
  aiObject({ type: { const: 'symbol' }, entryId: short, bindings, source: formulaSource }, ['type', 'entryId', 'bindings']),
  aiObject({ type: { const: 'operator' }, operator: enumeration(formulaOperators.map(item => item.id)) }, ['type', 'operator']),
  aiObject({ type: { const: 'latex' }, pending: { ...boolean, description: '同形符号暂未确定含义，保留原始 TeX 供用户选择。' }, tex: { ...aiString, description: '单个局部片段，如词典未收录的符号、矩阵或分段函数。换行和对齐用 lineBreak 和 alignmentPoint。' } }, ['type', 'tex']),
  aiObject({ type: enumeration(['lineBreak', 'alignmentPoint']) }, ['type']),
] };
const colors = (keys: string[]) => Object.fromEntries(keys.map(key => [key, { type: 'string', pattern: '^#[a-fA-F0-9]{3}([a-fA-F0-9]{3})?$' }]));
const frameAppearance = {
  ...colors(['backgroundColor', 'borderColor']),
  borderStyle: enumeration(['solid', 'dashed', 'dashdot']),
  borderWidth: { type: 'number', minimum: 0.5, maximum: 6 },
  borderHidden: boolean,
};
const calloutAppearance = aiObject({ ...frameAppearance, ...colors(['labelBackground', 'labelColor']) });
const flowOffset = { type: 'integer', minimum: -flowWireOffsetLimit, maximum: flowWireOffsetLimit };
const flowRouteShift = aiObject({ segment: { type: 'integer', minimum: 0, maximum: flowWireSegmentLimit },
  axis: enumeration(flowWireAxes), offset: flowOffset, alignTo: enumeration(flowWireAlignmentSides) }, ['segment', 'axis', 'offset']);
const flowPortPosition = { type: 'number', minimum: flowPortMin, maximum: flowPortMax };
const flowStepInset = { type: 'number', minimum: 0, maximum: 1 - flowStepMinShare };
export const aiFlowStepFields = { title: { ...short, maxLength: flowLimits.title },
  number: { type: 'string', maxLength: flowLimits.stepNumber, description: '用户设定的步骤编号，如 2A 或 2.1。' },
  text: { ...aiString, maxLength: flowLimits.text },
  appearance: { ...calloutAppearance, description: '完整步骤外观。修改其中一项时，保留读取到的其他外观字段。' } };
const citedText = { ...aiString, description: '完整 Markdown 源码。行内 @ 引用用 make_note_reference 返回的 referenceMarkdown，多块合引可传 refs 或 noteId 和 blockIds，自定义显示文字用 title。行内文献角标用 make_literature_reference 返回的 referenceMarkdown，保留已有引用。' };
const section = enumeration(['given', 'conclusion']);

/** Exhaustive against the native union: new content types must choose an AI contract. */
export const aiBlockFields = {
  paragraph: { text: citedText, section },
  heading: { text: aiString, level: { type: 'integer', minimum: 1, maximum: 6 }, section },
  markdown: { text: citedText, kind: enumeration(researchMarkdownKinds), section },
  list: { items: array(citedText), section },
  decoration: {
    kind: { ...enumeration(['spacer', 'pageBreak']), description: 'spacer 留出空白，pageBreak 在纸张视图中从下一页继续正文。分页符放在笔记顶层。' },
    height: { type: 'integer', minimum: minSpacerHeight, maximum: maxSpacerHeight, description: '空白块的高度（像素），默认 ' + defaultSpacerHeight + '。分页符请省略此字段。' },
    section,
  },
  formula: {
    tex: { ...aiString, description: '由 parts 自动生成。新增或编辑可视化公式时只提供 tex 会尝试拆分，整式无法拆分时请改传 parts。旧纯源码公式只改 tex 会保留源码模式。' }, caption: aiString,
    conditions: {
      ...aiString,
      description: '公式的解释说明，使用与笔记正文相同的 Markdown，支持段落、加粗、列表及 $...$ 行内公式。' +
        '在正文中插入稳定引用时，符号用 read_dictionary_entry 返回的 entry.resolved.markdown，术语用该工具返回的 entry.referenceMarkdown，附带符号时用 entry.referenceWithSymbolMarkdown，笔记用 read_note 返回的 referenceMarkdown。' +
        '引用多个内容块时用 make_note_reference 传 refs 或 noteId 和 blockIds，可用 title 指定显示文字。文献角标用 make_literature_reference 返回的 referenceMarkdown。把这些 Markdown 链接直接写入 conditions。需要在公式下方显示时，设置 showExplanation: true。',
    },
    showExplanation: { ...boolean, description: '设为 true 时，非空的 conditions 会以笔记正文样式显示在公式下方。' },
    derivationReferences: {
      ...array(aiObject({
        title: { ...short, pattern: '\\S' },
        sourceNoteId: { ...short, minLength: 1 },
        blockIds: { ...array({ ...short, minLength: 1 }, NOTE_EMBED_MAX_SELECTION), minItems: 1 },
      }, ['title', 'sourceNoteId', 'blockIds'])),
      description: formulaDerivationInstructions,
    },
    parts: { ...array(formulaPart), description: visualFormulaInstructions }, outputs: array(aiObject({ id: short, entryId: short, bindings }, ['entryId', 'bindings'])), layout: enumeration(['centered', 'aligned']), section,
  },
  callout: { title: short, text: citedText, subtitle: {
    description: '完整的副标题标签。设置时提供文字、背景色和文字色，省略颜色采用默认配色。设为 null 清除。',
    anyOf: [aiObject({ text: { ...short, maxLength: calloutSubtitleMaxLength }, ...colors(['backgroundColor', 'color']) }, ['text']), { type: 'null' }],
  }, appearance: calloutAppearance, section },
  examples: { title: short, labelPosition: enumeration(['left', 'center', 'right']), appearance: aiObject(colors(['borderColor', 'backgroundColor', 'headerBackground', 'labelBackground', 'labelColor', 'accentColor'])), section },
  media: { kind: enumeration(['image', 'audio', 'video', 'pdf', 'file']), source, illustratorOriginal: aiObject({ type: { const: 'asset' }, assetId: short }, ['type', 'assetId']), caption: aiString, alt: short, display: aiObject({ align: enumeration(['left', 'center', 'right']), widthPercent: { type: 'number', minimum: 25, maximum: 100 } }), poster: source, playback: aiObject({ rate: { type: 'number', minimum: 0.25, maximum: 4 }, loop: boolean }), document: aiObject({ page: { type: 'integer', minimum: 1 } }), section },
  bookmark: { title: short, description: aiString, siteName: short, url: short, section },
  citation: { title: short, authors: short, year: short, venue: short, volume: short, issue: short, pages: short, articleNumber: short, doi: short, url: short, notes: aiString, pdf: source, pdfName: short, pdfPage: { type: 'integer', minimum: 1 }, section },
  dataset: { title: short, columns: strings, rows: array(array(aiString), 2000), source, sourceName: short, sheetName: short, chart: aiObject({ kind: enumeration(['line', 'scatter', 'bar']), x: { type: 'integer', minimum: 0 }, ys: array({ type: 'integer', minimum: 0 }, 10) }, ['kind', 'x', 'ys']), section },
  diagram: { title: short, mode: enumeration(['mermaid', 'drawing', 'megraph']), graphPatch: graphPatchSchema, code: aiString, strokes: array(aiObject({ id: short, kind: enumeration(['pen', 'line', 'arrow', 'rect', 'ellipse', 'text']), points: array(position, 4000), color: short, width: number, text: short }, ['id', 'kind', 'points', 'color', 'width']), 500), section },
  flow: {
    layoutLocked: boolean,
    groupHeight: { type: 'integer', minimum: flowGroupRegionMinHeight, maximum: flowLimits.position },
    appearance: aiObject(frameAppearance),
    layout: array(aiObject({ stepId: short, direction: enumeration(['columns', 'rows']),
      ratio: { type: 'number', minimum: flowSplitMin, maximum: flowSplitMax },
      rowHeight: { type: 'number', minimum: 1, maximum: flowLimits.position },
    }), flowLimits.steps * 2 - 1),
    title: { ...short, maxLength: flowLimits.title },
    steps: array(aiObject({ id: { ...short, maxLength: 160 }, ...aiFlowStepFields, x: number, y: number,
      ports: aiObject(Object.fromEntries(flowPorts.map(port => [port, flowPortPosition]))),
      bounds: aiObject({ left: flowStepInset, right: flowStepInset, top: flowStepInset, bottom: flowStepInset,
        regionHeight: { type: 'number', minimum: 1, maximum: flowLimits.position },
        expansion: aiObject(Object.fromEntries(flowPorts.map(port => [port, { type: 'integer', minimum: 0, maximum: flowStepExpansionLimit }]))),
      }, ['left', 'right', 'top', 'bottom', 'regionHeight']),
    }, ['id', 'title', 'text']), flowLimits.steps),
    edges: array(aiObject({ id: { ...short, maxLength: 160 }, source: { ...short, maxLength: 160 }, target: { ...short, maxLength: 160 },
      sourcePort: enumeration(flowPorts), targetPort: enumeration(flowPorts), label: { ...short, maxLength: flowLimits.label },
      labelWidth: { type: 'integer', minimum: flowLabelWidth.min, maximum: flowLabelWidth.max },
      routeShift: flowRouteShift, routeShifts: array(flowRouteShift, flowWireSegmentLimit),
      labelOffset: aiObject({ x: flowOffset, y: flowOffset }, ['x', 'y']) },
    ['id', 'source', 'target', 'sourcePort', 'targetPort', 'label']), flowLimits.edges),
    section,
  },
  noteEmbed: { sourceNoteId: short, blockIds: strings, sourceTitle: short, section },
  external: { note: aiString },
  evidence: { note: aiString },
} satisfies Record<ResearchNotebookBlock['type'], Record<string, unknown>>;
export const aiNoteFields = {
  folderId: { ...short, description: '用 list_notes 的 foldersOnly:true 查询当前分区目录，传稳定 ID。空字符串移至未归档。省略时保留原目录，新建笔记默认未归档。' },
  title: short, tags: strings, library: enumeration(['foundation', 'research']), researchType: enumeration(['application', 'derivation']),
  basisNoteIds: strings, reviewStatus: enumeration(['pending', 'reviewing', 'reviewed']), createdAt: short, reviewedAt: short,
  frontmatter: { type: 'object', maxProperties: 100 },
};
export const aiNoteCreateFields = {
  title: { type: 'string', minLength: 1, maxLength: 300, description: '新笔记的标题。' },
  library: { ...aiNoteFields.library, description: '研究记录 research（默认）或基础理论 foundation。' },
  tags: aiNoteFields.tags,
  folderId: aiNoteFields.folderId,
  content: { ...aiString, description: '可选 Markdown 正文。文献角标用 make_literature_reference 返回的 referenceMarkdown。独立公式会尝试拆分，复杂推导请用返回的 noteId 在同批通过 block-insert 插入 formula 的 parts。' },
};
export const aiNoteSnapshotFields = { ...aiNoteFields, order: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER }, updatedAt: short };
const folderName = { ...short, minLength: 1, description: '单级目录名称。不可包含斜杠、反斜杠和换行。' };
const parentId = { ...short, description: '同一分区的父目录 ID。空字符串表示顶层。' };
const beforeFolderId = { ...short, minLength: 1, description: '在目标父目录下排在此目录 ID 前，省略时追加到末尾。' };
export const aiFolderFields = {
  'folder-create': { name: folderName, library: aiNoteCreateFields.library, parentId, beforeFolderId },
  'folder-rename': { name: folderName },
  'folder-move': { parentId, beforeFolderId },
  'folder-delete': {},
};
export type AiFolderAction = keyof typeof aiFolderFields;
export function isFolderAction(action: string): action is AiFolderAction {
  return Object.hasOwn(aiFolderFields, action);
}
export const aiSymbolFields = {
  name: short, aliases: strings, notation: aiString, meaning: aiString, category: enumeration(['time', 'index', 'state', 'control', 'communication', 'scheduler', 'evaluation', 'custom']), tags: strings, unit: short, scope: aiString,
  slots: { ...array(aiObject({ key: enumeration(['x1', 'x2', 'x3']), defaultValue: short, description: aiString }, ['key', 'defaultValue']), 3), minItems: 3 },
};
/** Stored entries retain the native editor's fixed labels and legacy positional metadata. */
export const aiSymbolSnapshotFields = { ...aiSymbolFields, slots: array(aiObject({ key: enumeration(['x1', 'x2', 'x3']), label: short, domain: enumeration(['packet', 'adoption', 'scheduler-event', 'loop', 'time', 'generic']), defaultValue: short, description: aiString, examples: strings, optional: boolean, placement: enumeration(['inline', 'parentheses', 'suffix-subscript']) }, ['key', 'label', 'domain', 'defaultValue']), 3) };
export const aiTermFields = {
  name: short, meaning: aiString, englishName: short, englishAbbreviation: short, chineseAbbreviation: short, aliases: strings,
  symbolBindings: { ...aiObject({ x1: short, x2: short, x3: short }), description: '术语附带符号的取值，按对象整体替换，缺省位置沿用词典。x1 右上角标，x2 右下角标，x3 右侧变量。' },
  symbolMatch: { ...array(enumeration(['x1', 'x2', 'x3']), 3), description: '反查术语时匹配的位置，须在 symbolBindings 给出非空值。仅下标区分时使用 ["x2"]，忽略时间。空数组为通用关联。' },
  symbolId: { ...short, description: '关联符号的稳定 ID。先用 read_dictionary_entry 完整读取已有符号，也可使用本批 symbol-save 新建回执的 entryId。省略保留原关联，传空字符串解除关联。概念定义写在术语 meaning 中。' },
  aliasEntries: array(aiObject({ id: short, name: short }, ['name'])), atoms: array(aiObject({ id: short, text: short, meaning: aiString }, ['text', 'meaning'])),
  tags: strings, scope: aiString, status: enumeration(['active', 'deprecated']),
};
export const aiLiteratureFields = {
  itemType: enumeration(literatureItemTypes), citationKey: short, title: short, authors: short, editors: short, year: short, venue: short,
  volume: short, issue: short, pages: short, articleNumber: short, doi: short, url: short,
  publisher: short, publisherPlace: short, edition: short, series: short, seriesNumber: short, version: short, isbn: short, issn: short,
  abstract: aiString, keywords: strings, language: short, accessedDate: short, archive: short, archiveLocation: short,
  pmid: short, arxivId: short, shortTitle: short, rights: short,
};
// Existing library records may exceed the write tool's per-field limits.
export const aiLiteratureSnapshotFields = {
  ...Object.fromEntries(Object.keys(aiLiteratureFields).map(key => [key, { type: 'string', maxLength: 16000 }])),
  itemType: aiLiteratureFields.itemType, keywords: strings, abstract: { type: 'string', maxLength: 160000 },
  pdf: source, pdfName: { type: 'string', maxLength: 16000 },
};
export const aiMapFields = { title: short, noteIds: strings, annotations: array(annotation), cards: array(mapCard), cardEdges: theoryMapCardEdgesSchema, view: aiObject({ expandedNoteIds: strings, showAllBlocks: boolean, selectedNodeId: short, layout }) };
export const aiRelationFields = { source: reference, target: reference, kind: enumeration(['derivation', 'assumption', 'adaptation']), description: aiString };
export const aiNativeActions = ['note-create', 'note-update', 'note-delete', 'folder-create', 'folder-rename', 'folder-move', 'folder-delete', 'block-insert', 'block-update', 'block-delete', 'block-move', 'flow-step-update', 'tab-insert', 'tab-update', 'tab-delete', 'tab-move', 'symbol-save', 'symbol-delete', 'term-save', 'term-delete', 'literature-save', 'literature-delete', 'map-create', 'map-update', 'map-delete', 'relation-save', 'relation-delete'] as const;
export type AiNativeAction = typeof aiNativeActions[number];
export const aiNativeEditSchema = aiObject({
  action: enumeration(aiNativeActions), noteId: short, blockId: short, blockType: enumeration(Object.keys(aiBlockFields)), tabId: short, stepId: short,
  entryId: short, folderId: short, mapId: short, relationId: short, title: short, beforeBlockId: short, beforeTabId: short,
  container: { anyOf: [
    aiObject({ exampleBlockId: short, tabId: short }, ['exampleBlockId', 'tabId']),
    aiObject({ calloutBlockId: short }, ['calloutBlockId']),
  ] },
  fields: { type: 'object', maxProperties: Math.max(30, Object.keys(aiLiteratureFields).length) },
}, ['action']);
const validators = new Map<string, ReturnType<typeof compileAiFieldValidator>>();
export function validateAiFields(value: unknown, properties: Record<string, unknown>, required: string[] = []): asserts value is Record<string, unknown> {
  const schema = aiObject(properties, required), key = JSON.stringify(schema);
  let validate = validators.get(key);
  if (!validate) { validate = compileAiFieldValidator(schema); validators.set(key, validate); }
  const error = validate(value, '');
  if (error) throw new Error(`AI 操作字段无效：${error}。`);
}

/** Reuse the action boundary when preparing proposals and recovering saved sessions. */
export function validateAiNativeInput(value: unknown): asserts value is Record<string, unknown> {
  validateAiFields(value, aiNativeEditSchema.properties, ['action']);
  const action = value.action as AiNativeAction;
  if (isFolderAction(action)) {
    const create = action === 'folder-create';
    const accepted = create ? ['action', 'fields'] : ['action', 'fields', 'folderId'];
    if (Object.keys(value).some(key => !accepted.includes(key))) throw new Error('AI 操作包含无关字段。');
    if (!create && (typeof value.folderId !== 'string' || !value.folderId.trim())) throw new Error('AI 操作缺少目标或必填字段。');
    const fields = value.fields ?? {};
    validateAiFields(fields, aiFolderFields[action], action === 'folder-delete' ? [] : [action === 'folder-move' ? 'parentId' : 'name']);
    if (typeof fields.name === 'string' && !fields.name.trim()) throw new Error('请输入目录名称。');
    if (typeof fields.name === 'string' && /[\\/\r\n]/.test(fields.name)) throw new Error('目录名称不能包含斜杠、反斜杠或换行。');
    if (fields.beforeFolderId !== undefined && (fields.beforeFolderId === value.folderId || !(fields.beforeFolderId as string).trim()))
      throw new Error('目标位置已改变，请重新选择。');
    return;
  }
  const allowed = action === 'block-insert' ? ['noteId', 'blockType', 'container', 'beforeBlockId']
    : action === 'flow-step-update' ? ['noteId', 'blockId', 'stepId']
    : action === 'block-move' ? ['noteId', 'blockId', 'container', 'beforeBlockId']
    : action.startsWith('block-') ? ['noteId', 'blockId']
    : action === 'tab-insert' ? ['noteId', 'blockId', 'title', 'beforeTabId']
    : action === 'tab-update' ? ['noteId', 'blockId', 'tabId', 'title']
    : action === 'tab-move' ? ['noteId', 'blockId', 'tabId', 'beforeTabId']
    : action === 'tab-delete' ? ['noteId', 'blockId', 'tabId']
    : action.startsWith('symbol-') || action.startsWith('term-') ? ['entryId']
    : action.startsWith('literature-') ? ['entryId']
    : action === 'map-create' || action === 'note-create' ? [] : action.startsWith('map-') ? ['mapId']
    : action.startsWith('relation-') ? ['mapId', 'noteId', 'relationId'] : ['noteId'];
  if (Object.keys(value).some(key => !['action', 'fields', ...allowed].includes(key))) throw new Error('AI 操作包含无关字段。');
  const required = action === 'note-create' ? [] : action.startsWith('note-') ? ['noteId']
    : action === 'flow-step-update' ? ['noteId', 'blockId', 'stepId']
    : action === 'block-insert' ? ['noteId', 'blockType']
    : action.startsWith('block-') ? ['noteId', 'blockId']
    : action.startsWith('tab-') ? ['noteId', 'blockId', ...(action === 'tab-insert' ? [] : ['tabId']), ...(action === 'tab-update' ? ['title'] : [])]
    : action === 'symbol-delete' || action === 'term-delete' || action === 'literature-delete' ? ['entryId']
    : action === 'map-update' || action === 'map-delete' ? ['mapId']
    : action === 'relation-delete' ? ['relationId'] : [];
  if (required.some(key => typeof value[key] !== 'string' || !(value[key] as string).trim())) throw new Error('AI 操作缺少目标或必填字段。');
  if (action.startsWith('relation-') && !!value.noteId === !!value.mapId) throw new Error('请选择一个笔记或理论地图保存关系。');
  if ((!action.endsWith('-save') && !['note-create', 'note-update', 'block-insert', 'block-update', 'flow-step-update', 'map-create', 'map-update'].includes(action)) && Object.keys(value.fields ?? {}).length) throw new Error('此操作不接受内容字段。');
  if (action === 'note-create') {
    validateAiFields(value.fields, aiNoteCreateFields, ['title']);
    if (!(value.fields.title as string).trim()) throw new Error('请填写新笔记的标题。');
  }
  if (action === 'literature-save' && (!value.fields || typeof value.fields !== 'object' || Array.isArray(value.fields))) throw new Error('文献保存需要提供 fields。');
  if (action === 'flow-step-update') validateAiFields(value.fields ?? {}, aiFlowStepFields);
}
