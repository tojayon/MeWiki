import { useLocale } from "../i18n/react.ts";
import { Network, Link2, SeparatorHorizontal, UnfoldVertical } from "lucide-react";
import { t } from "../i18n/locale.ts";
import { useEffect, useId, useImperativeHandle, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { ArrowDown, ArrowUp, AudioLines, BookOpen, BookmarkPlus, ChartNoAxesCombined, Check, CheckSquare2, ClipboardPaste, Code2, Copy, File, FileText, Film, Globe, Heading2, Image, List, ListChecks, ListOrdered, MessageSquare, Minus, MoreVertical, PanelsTopLeft, PencilRuler, Plus, Quote, RefreshCw, Search, Workflow, Sigma, Sparkles, Square, Table2, Trash2, Type, X } from "lucide-react";
import type { ResearchContentType } from "../domain/researchNotebook.ts";
import type { ResearchDecorationKind } from "../domain/researchDecoration.ts";
import { theoryAreaLabels, type TheoryContentArea } from "../domain/researchTheorySections.ts";
import { useFormulaPopover } from "./useFormulaPopover.ts";
import type { ResearchBlockDragHandle } from "./useResearchBlockDrag.ts";
import "./ResearchBlockInsert.css";
import { useIntegration } from '../integrations/IntegrationContext.ts';
import { useLibraryWorkspace } from "../state/LibraryWorkspaceContext.ts";
import { useCalloutFormats, type CalloutFormat } from "../state/calloutFormats.ts";

type BlockType = ResearchContentType;
export type BlockInsertPosition = "above" | "below";
export type BlockInsertOptions = { provider?: string; calloutFormat?: CalloutFormat; decorationKind?: ResearchDecorationKind; diagramMode?: "megraph" };
type InsertItem = { type: BlockType; label: string; description: string; icon: typeof Type; provider?: string; decorationKind?: ResearchDecorationKind; diagramMode?: "megraph" };
export interface ResearchBlockInsertHandle { insertBelow: () => void }
type PickerMode = "actions" | "insert" | "change";

const insertionGroups = () => ([
  { name: "文本", items: [
    { type: "paragraph", label: "段落", description: "正文与行内数学公式", icon: Type },
    { type: "heading", label: "标题", description: "用 # 至 ###### 设置一至六级标题", icon: Heading2 },
    { type: "list", label: "列表", description: "并列要点与核对事项", icon: List },
    { type: "orderedList", label: "有序列表", description: "带编号的步骤与推导", icon: ListOrdered },
    { type: "taskList", label: "待办列表", description: "使用勾选标记管理事项", icon: ListChecks },
    { type: "quote", label: "引用", description: "支持多层引用与行内格式", icon: Quote },
  ] },
  { name: "内容", items: [
    { type: "examples", label: "标签页", description: "可命名、配色的横向分栏内容", icon: PanelsTopLeft },
    { type: "callout", label: "Callout 提示框", description: "嵌入标签并自定义颜色与边框", icon: MessageSquare },
    { type: "code", label: "代码块", description: "保留缩进并按语言高亮", icon: Code2 },
    { type: "table", label: "表格", description: "按列整理数据与对齐方式", icon: Table2 },
  ] },
  { name: "修饰块", items: [
    { type: "decoration", decorationKind: "spacer", label: "空白块", description: "插入可调高度的留白", icon: UnfoldVertical },
    { type: "decoration", decorationKind: "pageBreak", label: "分页符", description: "在纸张视图中另起一页", icon: SeparatorHorizontal },
    { type: "divider", label: "分隔线", description: "分隔笔记内容", icon: Minus },
  ] },
  { name: "媒体", items: [
    { type: "image", label: "图片", description: "上传、粘贴、拖入或引用网络图片", icon: Image },
    { type: "audio", label: "音频", description: "上传或引用音频，支持进度、音量与倍速", icon: AudioLines },
    { type: "video", label: "视频", description: "上传或引用视频，支持封面与全屏播放", icon: Film },
  ] },
  { name: "数学", items: [
    { type: "formula", label: "公式", description: "连接符号词典的可视化公式", icon: Sigma },
  ] },
  { name: "文档与附件", items: [
    { type: "pdf", label: "PDF 文档", description: "阅读、翻页、搜索与引用指定页面", icon: FileText },
    { type: "file", label: "附件", description: "保存文档、表格、压缩包与其他原始文件", icon: File },
  ] },
  { name: "引用", items: [
    { type: 'noteEmbed', label: '引用笔记内容', description: '显示其他笔记的一个或多个内容块，随来源同步更新', icon: RefreshCw },
    { type: "bookmark", label: "网页链接", description: "带标题、摘要与来源的网页卡片", icon: Globe },
    { type: "citation", label: "文献引用", description: "作者、年份、DOI、阅读笔记与关联 PDF", icon: BookOpen },
  ] },
  { name: "数据与绘图", items: [
    { type: "dataset", label: "数据与图表", description: "导入 CSV、Excel 或粘贴数据，绘制折线、散点与柱图", icon: ChartNoAxesCombined },
    { type: "flow", label: "流程块", description: "在正文里分割步骤卡片并连线", icon: Workflow },
    { type: "diagram", diagramMode: "megraph", label: "MeGraph 白板", description: "拖放节点、连接端口，导入和编辑 .megraph 文件", icon: Network },
    { type: "diagram", label: "绘图与流程图", description: "手绘草图、流程图、时序图与结构图", icon: PencilRuler },
  ] },
  { name: "研究证据", items: [
    { type: "evidence", label: "插入回放位置", description: "记录当前实验、时间与数据包", icon: BookmarkPlus },
  ] },
] satisfies { name: string; items: InsertItem[] }[]).map(group => ({ ...group, id: group.name, name: t(group.name), items: group.items.map(item => ({ ...item, label: t(item.label), description: t(item.description) })) }));

function InsertPopover({ trigger, mode, position, currentType, canInsertEvidence, conversionIssue, onModeChange, onInsert, onChangeType, onCopyMarkdown, onCopyLink, onCopyBlock, onPasteBlock, canPasteBlock, onCopied, onPasted, onSendToAi, onClose, contentArea, chapter, onAreaChange }: {
  trigger: HTMLButtonElement;
  mode: PickerMode;
  position?: BlockInsertPosition;
  currentType?: BlockType;
  canInsertEvidence: boolean;
  conversionIssue?: string;
  onModeChange: (mode: PickerMode, position?: BlockInsertPosition) => void;
  onInsert: (type: BlockType, position?: BlockInsertPosition, options?: BlockInsertOptions) => void;
  onChangeType: (type: BlockType) => void;
  onCopyMarkdown?: () => Promise<void>;
  onCopyLink?: () => Promise<void>;
  onCopyBlock?: () => void;
  onPasteBlock?: () => Promise<void>;
  canPasteBlock?: boolean;
  onCopied: (kind: "markdown" | "block" | "link") => void;
  onPasted: () => void;
  onSendToAi?: () => void;
  onClose: (restoreFocus?: boolean) => void;
  contentArea?: TheoryContentArea;
  chapter?: boolean;
  onAreaChange?: (area: TheoryContentArea) => void;
}) {
  useLocale();
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLElement>(trigger);
  const [query, setQuery] = useState("");
  const [copyError, setCopyError] = useState("");
  const [formatError, setFormatError] = useState("");
  const copying = useRef(false);
  const id = useId();
  const matches = query.trim().toLocaleLowerCase();
  const integration = useIntegration();
  const { profile } = useLibraryWorkspace();
  const { formats, remove } = useCalloutFormats(profile.id);
  const collectionName = t("收藏格式");
  const matchingFormats = mode === "insert" ? formats.filter(format =>
    [collectionName, format.name, format.title, format.subtitle?.text].join(" ").toLocaleLowerCase().includes(matches)) : [];
  const allGroups: { id: string; name: string; items: InsertItem[] }[] = [...insertionGroups(),
    ...(mode !== 'change' && integration.insertions.length ? [{ id: 'external', name: t('外部程序'), items: integration.insertions.map(item => ({ type: 'external' as const, ...item, icon: BookmarkPlus })) }] : [])];
  const nested = trigger.closest(".research-callout-body, .research-example-body, .research-theory-drawer-body");
  const groups = allGroups.map(group => ({ ...group, items: group.items.filter(item =>
    (mode !== "change" || (!item.diagramMode && item.type !== "noteEmbed" && item.type !== "decoration")) &&
    (!nested || item.decorationKind !== "pageBreak") &&
    (item.type !== "evidence" || canInsertEvidence) &&
    (group.name + item.label).toLocaleLowerCase().includes(matches),
  ) })).filter(group => group.items.length);
  useFormulaPopover({ ref, triggerRef, getAnchor: () => trigger.getBoundingClientRect(), onCancel: onClose, side: "right" });
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("input, button[data-menu-action]")?.focus({ preventScroll: true });
  }, [mode]);

  const handleKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    if ((event.key === "Home" || event.key === "End") && event.target instanceof HTMLInputElement) return;
    const buttons = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button:is([data-menu-action], [data-insert-type], [data-insert-format]):not(:disabled)") ?? [])];
    if (!buttons.length) return;
    event.preventDefault();
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const position = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
      : current < 0 ? (event.key === "ArrowDown" ? 0 : buttons.length - 1)
      : (current + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
    buttons[position].focus();
  };

  const chooseType = ({ type, provider, decorationKind, diagramMode }: InsertItem) => {
    if (mode === "change") onChangeType(type);
    else onInsert(type, position, diagramMode ? { diagramMode } : provider ? { provider } : decorationKind ? { decorationKind } : undefined);
    onClose();
  };
  const removeFormat = (format: CalloutFormat) => {
    try {
      remove(format.id);
      setFormatError("");
      ref.current?.querySelector("input")?.focus({ preventScroll: true });
    } catch {
      setFormatError(t("无法移除收藏格式，请检查浏览器存储。"));
    }
  };
  const copyText = async (kind: "markdown" | "link") => {
    const copy = kind === "link" ? onCopyLink : onCopyMarkdown;
    if (!copy || copying.current) return;
    copying.current = true;
    setCopyError("");
    try {
      await copy();
      if (ref.current) { onClose(true); onCopied(kind); }
    } catch (error) {
      if (ref.current) setCopyError(error instanceof Error ? error.message : t("复制失败，请允许浏览器访问剪贴板后重试。"));
    } finally { copying.current = false; }
  };
  const copyBlock = () => {
    if (!onCopyBlock) return;
    onCopyBlock();
    onClose(true);
    onCopied("block");
  };
  const pasteBlock = async () => {
    if (!onPasteBlock || !canPasteBlock || copying.current) return;
    copying.current = true;
    setCopyError("");
    try {
      await onPasteBlock();
      if (ref.current) { onClose(true); onPasted(); }
    } catch (error) {
      if (ref.current) setCopyError(error instanceof Error ? error.message : t("粘贴内容块失败，请重试。"));
    } finally { copying.current = false; }
  };
  const dialogLabel = mode === "actions" ? t("内容块操作") : mode === "change" ? t("更改内容类型") : t("插入笔记内容");

  return <div ref={ref} className="research-block-insert-popover" data-mode={mode} popover="manual" role="dialog" aria-label={dialogLabel} onKeyDown={handleKeys}>
    {mode !== "actions" && <header><strong>{mode === "change" ? t("更改内容类型") : t("插入内容")}</strong><button data-ui="icon-action" aria-label={t("关闭内容操作")} onClick={() => onClose(true)} title={t("关闭内容操作")}><X size={14} /></button></header>}
    {mode === "actions" ? <div className="research-block-insert-actions">
      {(onCopyBlock || onPasteBlock) && <div className="research-block-copy-paste-row">
        {onCopyBlock && <button type="button" data-menu-action="copy-block" onClick={copyBlock}><Copy size={15} /><span>{t("复制")}</span></button>}
        {onPasteBlock && <button type="button" data-menu-action="paste-block" disabled={!canPasteBlock} onClick={() => void pasteBlock()}><ClipboardPaste size={15} /><span>{t("粘贴")}</span></button>}
      </div>}
      <button type="button" data-menu-action="above" onClick={() => onModeChange("insert", "above")}><ArrowUp size={15} /><span>{t("上方插入")}</span></button>
      <button type="button" data-menu-action="below" onClick={() => onModeChange("insert", "below")}><ArrowDown size={15} /><span>{t("下方插入")}</span></button>
      <button type="button" data-menu-action="change" disabled={!!conversionIssue} title={conversionIssue} onClick={() => onModeChange("change")}><RefreshCw size={15} /><span>{t("更改类型")}</span></button>
      {onCopyLink && <button type="button" data-menu-action="copy-link" onClick={() => void copyText("link")}><Link2 size={15} /><span>{t("复制内容块链接")}</span></button>}
      {onCopyMarkdown && <button type="button" data-menu-action="copy-markdown" onClick={() => void copyText("markdown")}><Copy size={15} /><span>{t("复制为MD")}</span></button>}
      {copyError && <p className="research-block-copy-error" role="alert">{copyError}</p>}
      {onSendToAi && <button type="button" data-menu-action="ai" onClick={() => { onClose(); onSendToAi(); }}><Sparkles size={15} /><span>{t("发送到 AI")}</span></button>}
      {onAreaChange && <div className="research-block-section-options">
        <strong>{chapter ? t("分区 · 本节及下级内容") : t("内容分区")}</strong>
        {(["given", "conclusion", "derivation"] as const).map((area) => <button type="button" key={area} data-menu-action={`section-${area}`} aria-pressed={(contentArea ?? "derivation") === area}
          onClick={() => { onAreaChange(area); onClose(); }}>
          <span>{area === "derivation" ? t("放回推导过程") : t`设为${t(theoryAreaLabels[area])}`}</span>
        </button>)}
      </div>}
    </div> : <>
      <label className="research-block-insert-search"><Search size={14} /><input data-ui="search-input" aria-label={mode === "change" ? t("搜索内容类型") : t("搜索插入内容")} placeholder={t("搜索内容类型…")} value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      {formatError && <p className="research-block-copy-error" role="alert">{formatError}</p>}
      <div className="research-block-insert-options">
        {!!matchingFormats.length && <div role="group" aria-labelledby={id + "-formats"}>
          <strong id={id + "-formats"} className="research-block-insert-category">{collectionName}</strong>
          {matchingFormats.map(format => <div className="research-block-insert-format" key={format.id}>
            <button type="button" data-insert-format={format.id} onClick={() => { onInsert("callout", position, { calloutFormat: format }); onClose(); }}>
              <span className="research-block-insert-icon" style={{ color: format.appearance.labelBackground }}><MessageSquare size={17} /></span>
              <span><strong>{format.name}</strong></span>
            </button>
            <button type="button" data-ui="icon-action" data-tone="danger" className="research-block-insert-remove-format"
              aria-label={t`移除收藏格式“${format.name}”`} title={t("移除收藏格式")} onClick={() => removeFormat(format)}><Trash2 size={13} /></button>
          </div>)}
        </div>}
        {groups.map((group, index) => <div role="group" aria-labelledby={`${id}-${index}`} key={group.id}>
          <strong id={`${id}-${index}`} className="research-block-insert-category">{group.name}</strong>
          {group.items.map((item) => {
            const unavailable = item.type === "evidence" && !canInsertEvidence;
            const unchanged = mode === "change" && item.type === currentType;
            const disabled = unavailable || unchanged;
            const title = unchanged ? t("当前内容已经是此类型") : unavailable ? t("载入回放后可插入当前回放位置") : item.description;
            return <button key={item.provider ?? item.decorationKind ?? item.diagramMode ?? item.type} type="button" data-insert-type={item.diagramMode ?? item.type} data-decoration-kind={item.decorationKind} data-provider={item.provider} aria-label={item.label} disabled={disabled}
              title={title} onClick={() => chooseType(item)}>
              <span className="research-block-insert-icon"><item.icon size={17} /></span>
              <span><strong>{item.label}</strong><small>{unchanged ? t("当前类型") : unavailable ? t("载入回放后可使用") : item.description}</small></span>
            </button>;
          })}
        </div>)}
        {!groups.length && !matchingFormats.length && <p className="research-block-insert-empty">{t("没有匹配的内容类型")}</p>}
      </div>
    </>}
  </div>;
}

export default function ResearchBlockInsert({ ref, atEnd = false, currentType, canInsertEvidence, conversionIssue, onInsert, onChangeType, onCopyMarkdown, onCopyLink, onCopyBlock, onPasteBlock, canPasteBlock, onSendToAi, contentArea, onAreaChange, insertionLabel, dragHandle }: {
  ref?: Ref<ResearchBlockInsertHandle>;
  atEnd?: boolean;
  currentType?: BlockType;
  canInsertEvidence: boolean;
  conversionIssue?: string;
  onInsert: (type: BlockType, position?: BlockInsertPosition, options?: BlockInsertOptions) => void;
  onChangeType?: (type: BlockType) => void;
  onCopyMarkdown?: () => Promise<void>;
  onCopyLink?: () => Promise<void>;
  onCopyBlock?: () => void;
  onPasteBlock?: () => Promise<void>;
  canPasteBlock?: boolean;
  onSendToAi?: () => void;
  contentArea?: TheoryContentArea;
  onAreaChange?: (area: TheoryContentArea) => void;
  insertionLabel?: string;
  dragHandle?: ResearchBlockDragHandle;
}) {
  useLocale();
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const [mode, setMode] = useState<PickerMode>(atEnd ? "insert" : "actions");
  const [position, setPosition] = useState<BlockInsertPosition>();
  const [transferStatus, setTransferStatus] = useState("");
  const buttonRef = useRef<HTMLButtonElement>(null);
  useImperativeHandle(ref, () => ({ insertBelow: () => {
    setPosition("below"); setMode("insert"); setTrigger(buttonRef.current);
  } }), []);
  const close = (restoreFocus = false) => { if (restoreFocus) trigger?.focus(); setTrigger(null); setMode(atEnd ? "insert" : "actions"); setPosition(undefined); };
  const chooseMode = (nextMode: PickerMode, nextPosition?: BlockInsertPosition) => { setPosition(nextPosition); setMode(nextMode); };
  return <div className="research-block-insert" data-open={!!trigger} data-at-end={atEnd} data-copied={!!transferStatus || undefined}>
    <button ref={buttonRef} data-ui="icon-action" type="button" className="research-block-insert-trigger" aria-label={atEnd ? insertionLabel ?? t("在笔记末尾插入") : t("内容块操作")}
      title={atEnd ? insertionLabel ?? t("在笔记末尾添加内容") : dragHandle?.selecting ? t("点击选择或取消；按住选中的把手批量拖动；Shift 连选") : dragHandle ? t("点击打开菜单；按住拖动；Shift 连选、Ctrl/Cmd 多选；Alt+↑/↓ 排序") : t("内容块操作")}
      aria-haspopup={dragHandle?.selecting ? undefined : "dialog"} aria-expanded={dragHandle?.selecting ? undefined : !!trigger}
      aria-pressed={dragHandle?.selecting || dragHandle?.selected ? dragHandle.selected : undefined}
      data-research-drag-handle={dragHandle ? true : undefined}
      aria-keyshortcuts={dragHandle ? "Alt+ArrowUp Alt+ArrowDown" : undefined}
      onPointerDown={dragHandle ? (event) => dragHandle.onPointerDown(event, () => close()) : undefined}
      onClickCapture={dragHandle?.onClickCapture}
      onKeyDown={dragHandle?.onKeyDown}
      onBlur={() => setTransferStatus("")}
      onClick={(event) => { setTransferStatus(""); if (trigger) close(); else setTrigger(event.currentTarget); }}>{atEnd ? <Plus size={16} /> : dragHandle?.selected ? <CheckSquare2 size={16} /> : dragHandle?.selecting ? <Square size={16} /> : transferStatus ? <Check size={16} /> : <MoreVertical size={16} />}</button>
    {(onCopyMarkdown || onCopyLink || onCopyBlock || onPasteBlock) && <span className="visually-hidden" role="status">{transferStatus}</span>}
    {trigger && <InsertPopover key={`${trigger.dataset.blockId ?? "tail"}:${mode}`} trigger={trigger} mode={mode} position={position} currentType={currentType}
      canInsertEvidence={canInsertEvidence} conversionIssue={conversionIssue} onModeChange={chooseMode} onInsert={onInsert} onChangeType={onChangeType ?? (() => {})} onClose={close}
      onSendToAi={atEnd ? undefined : onSendToAi}
      onCopyMarkdown={atEnd ? undefined : onCopyMarkdown} onCopyBlock={atEnd ? undefined : onCopyBlock}
      onCopyLink={atEnd ? undefined : onCopyLink}
      onPasteBlock={atEnd ? undefined : onPasteBlock} canPasteBlock={canPasteBlock}
      onCopied={kind => setTransferStatus(kind === "markdown" ? t("已复制 Markdown") : kind === "link" ? t("已复制内容块链接") : t("已复制内容块"))}
      onPasted={() => setTransferStatus(t("已粘贴内容块"))}
      contentArea={contentArea} chapter={currentType === "heading"} onAreaChange={onAreaChange} />}
  </div>;
}
