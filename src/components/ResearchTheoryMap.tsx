import { termForSymbol } from "../domain/researchTerms.ts";
import { useLocale } from "../i18n/react.ts";
import { useResolvedAppearance } from "../state/appearance.ts";
import { t, localizeError } from "../i18n/locale.ts";
import ExternalContentCard from '../integrations/ExternalContentCard.tsx';
import ResearchSelectionField, { ResearchSelectionPopup } from './ResearchSelectionField.tsx';
import { researchNoteChoice, researchSymbolChoice, researchTermChoice } from './researchChoices.ts';
import { noteEmbedBlockLabel, resolveNoteEmbed } from '../domain/researchNoteEmbed.ts';
import ResearchRichBlock from "./ResearchRichBlock.tsx";
import { isResearchRichBlock } from "../domain/researchRichContent.ts";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useDeleteConfirmation } from "./useDeleteConfirmation.ts";
import { ResearchNoteContentPicker } from "./ResearchNoteEmbedPicker.tsx";
import {
  BaseEdge,
  ConnectionLineType,
  ConnectionMode,
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  NodeResizer,
  NodeToolbar,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
  useNodesState,
  useReactFlow,
  useStore,
  type Connection,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeChange,
  type NodeProps,
} from "@xyflow/react";
import dagre from "@dagrejs/dagre";
import {
  ArrowUpRight,
  BookOpen,
  ClipboardPaste,
  Copy,
  Check,
  ChevronDown,
  ChevronRight,
  FoldVertical,
  FileText,
  GitBranch,
  Save,
  LayoutGrid,
  Link2,
  ListPlus,
  Plus,
  Sigma,
  ListTree,
  Palette,
  Pencil,
  Scan,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Formula } from "./Formula.tsx";
import ResearchMathText from "./ResearchMathText.tsx";
import ResearchMarkdown from "./ResearchMarkdown.tsx";
import UiInfo from './UiInfo.tsx';
import ResearchExamples from "./ResearchExamples.tsx";
import ResearchReadOnlyContent from "./ResearchReadOnlyContent.tsx";
import ResearchDecorationBlock from "./ResearchDecorationBlock.tsx";
import { ResearchNoteLinkContext } from "./ResearchNoteLinkContext.ts";
import { resolveSymbolEntry } from "../domain/researchDictionary.ts";
import {
  FormulaReadSurface,
  FormulaSymbolPopover,
} from "./ResearchFormulaRelations.tsx";
import {
  renderedFormulaTex,
  type ResearchNotebookState,
} from "../domain/researchNotebook.ts";
import { getNoteReviewStatus } from "../domain/researchNoteOrganization.ts";
import { flattenResearchBlocks } from "../domain/researchBlockTree.ts";
import {
  activeTheoryMapDocument,
  addTheoryMapCard,
  buildResearchTheoryGraph,
  getResearchTheoryMap,
  patchTheoryMapView,
  saveNoteViewAsMap,
  removeTheoryRelation,
  removeTheoryMapCard,
  removeTheoryMapCardEdge,
  researchTheoryCatalogue,
  resolveTheoryReference,
  saveTheoryRelation,
  saveTheoryMapCardEdge,
  theoryLayoutKey,
  theoryMapCardBlockIds,
  updateTheoryMapCard,
  theoryReferenceKey,
  theoryRelationError,
  theoryRelationKinds,
  theoryRoles,
  type ResearchTheoryMapState,
  type TheoryGraphEdge,
  type TheoryGraphNode,
  type TheoryMapCard,
  type TheoryReference,
  type TheoryRelation,
} from "../domain/researchTheoryMap.ts";
import { defaultTheoryCardAppearance, theoryCardSizeLimits, type TheoryCardAppearance, type TheoryCardSize } from "../domain/theoryMapCardAppearance.ts";
import TheoryMapCardStyle from "./TheoryMapCardStyle.tsx";
import { theoryMapCardCss } from "./theoryMapCardCss.ts";
import TheoryMapDialog from "./TheoryMapDialog.tsx";
import TheoryMapCardEdge, { TheoryMapCardPorts, type CardFlowEdge } from "./TheoryMapCardEdge.tsx";
import { flowPorts, type ResearchFlowEdge } from "../domain/researchFlow.ts";
import { anyMatchingCardEdge } from "../domain/theoryMapCardEdges.ts";
import { flowWires, type FlowRect } from "./researchFlowWires.ts";
import "@xyflow/react/dist/style.css";
import "./ResearchTheoryMap.css";

type FlowNode = Node<
  {
    content?: TheoryGraphNode;
    card?: TheoryMapCard;
    state?: ResearchNotebookState;
    tex?: string;
    onSelect: () => void;
    onExpand: () => void;
    onRemove?: () => void;
    onStyle?: () => void;
    onCopyStyle?: () => void;
    onPasteStyle?: () => void;
    onResize?: (rect: TheoryCardSize & { x: number; y: number }) => void;
    onOpenContent?: (ref: TheoryReference) => void;
  },
  "theory"
>;
type TheoryFlowEdge = Edge<
  {
    content: TheoryGraphEdge;
    index: number;
    count: number;
    dimmed: boolean;
    onSelect: () => void;
  },
  "theory"
>;
type FlowEdge = TheoryFlowEdge | CardFlowEdge;
const mapCardPrefix = "map-card:";
const mapCardEdgePrefix = "card-edge:";
function cardEndpoints(connection: Connection | FlowEdge) {
  const source = connection.source.startsWith(mapCardPrefix) && connection.source.slice(mapCardPrefix.length);
  const target = connection.target.startsWith(mapCardPrefix) && connection.target.slice(mapCardPrefix.length);
  const sourcePort = flowPorts.find(port => port === connection.sourceHandle);
  const targetPort = flowPorts.find(port => port === connection.targetHandle);
  if (source && target && source !== target && sourcePort && targetPort) return { source, target, sourcePort, targetPort };
}
const colors = {
  derivation: "var(--mewiki-ui-accent)",
  assumption: "var(--mewiki-ui-warning)",
  adaptation: "var(--mewiki-ui-danger)",
};
const relationLabel = (kind: TheoryRelation["kind"]) =>
  t(theoryRelationKinds.find((item) => item.value === kind)!.label);

const cardOptions = {
  note: { label: "整篇笔记卡片", action: "添加整篇笔记卡片", icon: FileText },
  line: { label: "笔记行卡片", action: "添加笔记行卡片", icon: ListPlus },
  symbol: { label: "符号卡片", action: "添加符号卡片", icon: Sigma },
  term: { label: "术语卡片", action: "添加术语卡片", icon: BookOpen },
} as const;
type CardType = TheoryMapCard["type"];
const cardTypes = Object.keys(cardOptions) as CardType[];

function TheoryNode({ data, selected }: NodeProps<FlowNode>) {
  useLocale();
  const connecting = useStore(store => store.connection.inProgress || !!store.connectionClickStartHandle);
  const formulaRef = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState({ width: 284, truncated: false });
  useLayoutEffect(() => {
    const formula = formulaRef.current?.querySelector<HTMLElement>(".formula");
    if (!formula) return;
    const measure = () => {
      const width =
        [284, 352, 420, 640].find(
          (width) => formula.offsetWidth + 28 <= width,
        ) ?? 640;
      const truncated =
        formula.offsetWidth > width - 26 || formula.offsetHeight > 82;
      setPreview((previous) =>
        previous.width === width && previous.truncated === truncated
          ? previous
          : { width, truncated },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(formula);
    return () => observer.disconnect();
  }, [data.tex]);
  if (data.card) {
    const card = data.card;
    const state = data.state;
    const note =
      (card.type === "note" || card.type === "line")
        ? state?.notes.find((item) => item.id === card.noteId)
        : undefined;
    const symbol =
      card.type === "symbol"
        ? state?.symbols.find((item) => item.id === card.symbolId)
        : undefined;
    const linked = card.type === "symbol" && symbol && card.symbolBindings
      ? termForSymbol(state?.terms, symbol.id, card.symbolBindings) : undefined;
    const term =
      card.type === "term"
        ? state?.terms?.find((item) => item.id === card.termId)
        : undefined;
    const content = card.type === "line" && state
      ? resolveNoteEmbed(state.notes, { sourceNoteId: card.noteId, blockIds: theoryMapCardBlockIds(card) }).items
      : [];
    const sourceName = note?.title ?? symbol?.name ?? term?.name;
    const openSource = () => {
      if (card.type === "note" || card.type === "line") {
        data.onOpenContent?.({ noteId: card.noteId, blockId: content.find(item => item.block)?.id });
      } else {
        window.dispatchEvent(new CustomEvent("research-dictionary-open", {
          detail: { kind: card.type, id: card.type === "symbol" ? card.symbolId : card.termId },
        }));
      }
    };
    const missing =
      (card.type === "note" || card.type === "line")
        ? !note || content.some((item) => !item.block)
        : card.type === "symbol"
          ? !symbol
          : !term;
    return <>
      <TheoryMapCardPorts editable={!!data.onResize} visible={selected || connecting} />
      {data.onResize && <NodeResizer
        {...theoryCardSizeLimits}
        isVisible={selected}
        color="var(--mewiki-ui-focus)"
        handleClassName="theory-card-resize-handle"
        lineClassName="theory-card-resize-edge"
        onResizeEnd={(_event, rect) => data.onResize?.(rect)}
      />}
      {(sourceName || data.onStyle) && (
        <NodeToolbar isVisible={selected} position={Position.Top} align="end" offset={20}
          className="theory-board-card-actions nodrag nopan" role="toolbar" aria-label={t("卡片操作")}
          onClick={event => event.stopPropagation()}>
          {sourceName && <button type="button" data-ui="icon-action" aria-label={t`打开来源：${sourceName}`}
            title={t`打开来源：${sourceName}`} onClick={openSource}><ArrowUpRight size={15} aria-hidden="true" /></button>}
          {data.onStyle && <>
            <button type="button" data-ui="icon-action" aria-label={t("卡片样式")} title={t("卡片样式")} onClick={data.onStyle}><Palette size={14} /></button>
            <button type="button" data-ui="icon-action" aria-label={t("复制样式")} title={t("复制样式")} onClick={data.onCopyStyle}><Copy size={14} /></button>
            <button type="button" data-ui="icon-action" aria-label={t("粘贴样式")} title={t("粘贴样式")} disabled={!data.onPasteStyle} onClick={data.onPasteStyle}><ClipboardPaste size={14} /></button>
            <button type="button" data-ui="icon-action" aria-label={t("移除画布卡片")} title={t("移除卡片")} onClick={data.onRemove}><Trash2 size={14} /></button>
          </>}
        </NodeToolbar>
      )}
      <article
        className={`theory-board-card is-${card.type}${card.size ? " is-sized" : ""}${missing ? " is-missing" : ""}`}
        aria-label={t(cardOptions[card.type].label)}
        style={{ ...theoryMapCardCss(card.appearance ?? defaultTheoryCardAppearance(card.type === "line")), minHeight: theoryCardSizeLimits.minHeight }}
      >
        {card.type === "note" ? (
          <>
            <strong className="theory-board-card-title">{note?.title ?? t("来源笔记已移除")}</strong>
            {note && state && (
              <ResearchNoteLinkContext.Provider
                value={{
                  notes: state.notes,
                  symbols: state.symbols,
                  terms: state.terms ?? [],
                  state,
                  sourceNoteId: note.id,
                  openNote: (noteId, blockId) =>
                    data.onOpenContent?.({
                      noteId,
                      ...(blockId ? { blockId } : {}),
                    }),
                }}
              >
                <div className="theory-board-card-body nowheel">
                  {note.blocks.map((block) => (
                    <ResearchReadOnlyContent
                      key={block.id}
                      block={block}
                      note={note}
                      state={state}
                      onOpenNote={(noteId, blockId) =>
                        data.onOpenContent?.({
                          noteId,
                          ...(blockId ? { blockId } : {}),
                        })
                      }
                    />
                  ))}
                </div>
              </ResearchNoteLinkContext.Provider>
            )}
          </>
        ) : card.type === "line" ? (
          <div className="theory-board-line-content nowheel">
            {note && content.length > 0 && state ? (
              <ResearchNoteLinkContext.Provider
                value={{
                  notes: state.notes,
                  symbols: state.symbols,
                  terms: state.terms ?? [],
                  state,
                  sourceNoteId: note.id,
                  openNote: (noteId, blockId) =>
                    data.onOpenContent?.({
                      noteId,
                      ...(blockId ? { blockId } : {}),
                    }),
                }}
              >
                {content.map((item) =>
                  item.block ? (
                    <div className="theory-board-line-item" key={item.id}>
                      <ResearchReadOnlyContent
                        block={item.block}
                        note={note}
                        state={state}
                        onOpenNote={(noteId, blockId) =>
                          data.onOpenContent?.({
                            noteId,
                            ...(blockId ? { blockId } : {}),
                          })
                        }
                      />
                    </div>
                  ) : <p key={item.id}>{t("来源内容已移除")}</p>,
                )}
              </ResearchNoteLinkContext.Provider>
            ) : (
              <p>{t("来源内容已移除")}</p>
            )}
          </div>
        ) : card.type === "symbol" ? (
          symbol ? (
            <div className="theory-board-dictionary-content nowheel">
              <strong className="theory-board-card-title">{linked?.name ?? symbol.name}</strong>
              <Formula
                tex={resolveSymbolEntry(
                  symbol,
                  { ...Object.fromEntries(symbol.slots.map(slot => [slot.key, slot.defaultValue])), ...card.symbolBindings },
                ).tex}
                block
              />
              <ResearchMathText text={linked?.meaning ?? symbol.meaning} />
            </div>
          ) : <p className="theory-board-dictionary-content">{t("来源词条已移除")}</p>
        ) : (
          term ? (
            <div className="theory-board-dictionary-content nowheel">
              <strong className="theory-board-card-title">{term.name}</strong>
              {(term.englishName || term.englishAbbreviation) && (
                <small>
                  {[term.englishName, term.englishAbbreviation]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
              )}
              <ResearchMathText text={term.meaning} />
            </div>
          ) : <p className="theory-board-dictionary-content">{t("来源词条已移除")}</p>
        )}
      </article>
    </>;
  }
  const node = data.content!;
  const noteNode = !node.ref.blockId;
  const count =
    flattenResearchBlocks(node.note?.blocks ?? []).filter((block) => block.type === "formula").length;
  return (
    <div
      className={`theory-node role-${node.role}${selected ? " is-selected" : ""}${node.missing ? " is-missing" : ""}`}
      style={{ width: data.tex ? preview.width : 284 }}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <div
        role="button"
        tabIndex={0}
        className="theory-node-main"
        aria-label={t("查看节点 ") + node.title}
        onClick={data.onSelect}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            data.onSelect();
          }
        }}
      >
        <div className="theory-node-kicker">
          <span>
            {t(theoryRoles.find((role) => role.value === node.role)!.label)}
          </span>
          <span
            className="research-note-status-dot"
            data-status={node.note && getNoteReviewStatus(node.note)}
            title={t("笔记核对状态")}
          />
        </div>
        <strong>{node.title}</strong>
        {data.tex ? (
          <>
            <div
              className={`theory-node-formula${preview.truncated ? " is-truncated" : ""}`}
              ref={formulaRef}
            >
              <Formula tex={data.tex} block />
            </div>
            {preview.truncated && (
              <span className="theory-node-formula-hint">
                {t("点击查看完整公式")} <ArrowUpRight size={11} aria-hidden="true" />
              </span>
            )}
          </>
        ) : node.block?.type === "callout" ? (
          <p>{node.block.text.replace(/^[-*]\s*/gm, "").slice(0, 105)}</p>
        ) : noteNode ? (
          <p>
            {count}  {t("个公式 ·")}{" "}
            {flattenResearchBlocks(node.note?.blocks ?? []).filter((block) => block.type === "callout")
              .length}{" "}
            {t("处条件")}</p>
        ) : null}
        {node.ref.blockId && <small>{node.noteTitle}</small>}
      </div>
      {noteNode && !node.missing && (
        <button
          type="button"
          data-ui="icon-action"
          className="theory-expand-note nodrag"
          aria-label={t("展开笔记 ") + node.title}
          title={t("展开关键公式与条件")}
          onClick={data.onExpand}
        >
          <ChevronRight size={15} />
        </button>
      )}
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </div>
  );
}

function TheoryEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  data,
  markerEnd,
  style,
}: EdgeProps<TheoryFlowEdge>) {
  useLocale();
  if (!data) return null;
  const bend = (data.index - (data.count - 1) / 2) * 44;
  const span = Math.max(75, Math.abs(targetX - sourceX) * 0.42);
  const path = `M ${sourceX},${sourceY} C ${sourceX + span},${sourceY + bend} ${targetX - span},${targetY + bend} ${targetX},${targetY}`;
  const labelX = (sourceX + targetX) / 2;
  const labelY = (sourceY + targetY) / 2 + bend * 0.75;
  const opacity = data.dimmed ? 0.2 : 1;
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        style={{ ...style, opacity }}
        interactionWidth={22}
      />
      <EdgeLabelRenderer>
        <button
          type="button"
          className={`theory-edge-label nodrag nopan${data.content.error ? " is-error" : ""}`}
          style={{
            transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
            color: colors[data.content.kind],
            opacity,
          }}
          aria-label={t("查看关系 ") + relationLabel(data.content.kind)}
          title={data.content.description || relationLabel(data.content.kind)}
          onClick={data.onSelect}
        >
          {relationLabel(data.content.kind)}
        </button>
      </EdgeLabelRenderer>
    </>
  );
}
const nodeTypes = { theory: TheoryNode };
const edgeTypes = { theory: TheoryEdge, card: TheoryMapCardEdge };

type TheoryNodeSize = { width: number; height: number };
function arrange(
  graph: ReturnType<typeof buildResearchTheoryGraph>,
  sizes: Record<string, TheoryNodeSize>,
) {
  const layout = new dagre.graphlib.Graph().setDefaultEdgeLabel(() => ({}));
  layout.setGraph({
    rankdir: "LR",
    nodesep: 38,
    ranksep: 95,
    marginx: 45,
    marginy: 40,
  });
  for (const node of graph.nodes)
    layout.setNode(
      node.id,
      sizes[node.id] ?? {
        width: 284,
        height: node.block?.type === "formula" ? 162 : 142,
      },
    );
  for (const edge of graph.edges) layout.setEdge(edge.source, edge.target);
  dagre.layout(layout);
  return Object.fromEntries(
    graph.nodes.map((node) => {
      const point = layout.node(node.id);
      return [
        node.id,
        {
          x: point.x - point.width / 2,
          y: point.y - point.height / 2,
        },
      ];
    }),
  );
}

function TheoryRelationEditor({
  state,
  draft,
  onSave,
  onClose,
}: {
  state: ResearchNotebookState;
  draft: TheoryRelation;
  onSave: (relation: TheoryRelation) => void;
  onClose: () => void;
}) {
  useLocale();
  const [value, setValue] = useState(draft);
  const [error, setError] = useState("");
  const fullCatalogue = researchTheoryCatalogue(state);
  const members = getResearchTheoryMap(state).topics.find(
    (topic) => topic.id === getResearchTheoryMap(state).topicId,
  )?.noteIds;
  const catalogue =
    state.view === "maps" && getResearchTheoryMap(state).scope === "topic"
      ? fullCatalogue.filter((node) => members?.includes(node.ref.noteId))
      : fullCatalogue;
  const select = (key: "source" | "target", label: string) => (
    <label>
      {label}
      <ResearchSelectionField
        storageKey={`mewiki:selection-folds:关系${key === "source" ? "起点" : "终点"}`} label={label} value={theoryReferenceKey(value[key])} emptyLabel={t("来源内容已移除，请重新选择")}
        choices={catalogue.flatMap(node => {
          const note = state.notes.find(note => note.id === node.ref.noteId);
          return note ? [researchNoteChoice(note, { id: node.id, label: `${note.title} · ${node.ref.blockId ? node.title : t('整篇笔记')}` })] : [];
        })}
        onChange={(id) => {
          const ref = catalogue.find(
            (node) => node.id === id,
          )?.ref;
          if (ref) {
            setValue({ ...value, [key]: ref });
            setError("");
          }
        }}
      />
    </label>
  );
  return (
    <form
      className="theory-editor-form"
      onSubmit={(event) => {
        event.preventDefault();
        const error = theoryRelationError(state, value);
        setError(error ?? "");
        if (!error) onSave(value);
      }}
    >
      <header>
        <strong>
          {getResearchTheoryMap(state).relations.some(
            (relation) => relation.id === draft.id,
          )
            ? t("编辑理论关系")
            : t("新增理论关系")}
        </strong>
        <button
          type="button"
          data-ui="icon-action"
          aria-label={t("取消关系编辑")}
          title={t("取消")}
          onClick={onClose}
        >
          <X size={15} />
        </button>
      </header>
      {select("source", t("关系起点"))}
      {select("target", t("关系终点"))}
      <label>
        {t("关系类型")}<select
          aria-label={t("关系类型")}
          value={value.kind}
          onChange={(event) =>
            setValue({
              ...value,
              kind: event.target.value as TheoryRelation["kind"],
            })
          }
        >
          {theoryRelationKinds.map((kind) => (
            <option key={kind.value} value={kind.value}>
              {t(kind.label)}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t("关系说明")}<textarea
          aria-label={t("关系说明")}
          value={value.description}
          rows={5}
          placeholder={t("说明引用了什么结果、引入了哪些条件或改变了什么实现方式。")}
          onChange={(event) =>
            setValue({ ...value, description: event.target.value })
          }
        />
      </label>
      <p>{t("起点提供理论或条件，终点是使用它的模型。关系不会自动改写公式。")}</p>
      {error && (
        <p className="theory-error" role="alert">
          {localizeError(error)}
        </p>
      )}
      <button
        type="submit"
        data-ui="icon-action"
        aria-label={t("保存理论关系")}
        title={t("保存理论关系")}
      >
        <Check size={17} />
      </button>
    </form>
  );
}

function TheoryNodeDetail({
  node,
  state,
  readOnly,
  onRole,
  onOpenContent,
  onToggleNote,
  onSelectNode,
  onClose,
}: {
  node: TheoryGraphNode;
  state: ResearchNotebookState;
  readOnly: boolean;
  onRole: (role: TheoryGraphNode["role"]) => void;
  onOpenContent: (ref: TheoryReference) => void;
  onToggleNote: (id: string) => void;
  onSelectNode: (id: string) => void;
  onClose: () => void;
}) {
  useLocale();
  const [inspect, setInspect] = useState<{
    index: number;
    target: HTMLElement;
  } | null>(null);
  const block = node.block;
  const inspectedPart =
    inspect && block?.type === "formula"
      ? block.parts?.[inspect.index]
      : undefined;
  const map = getResearchTheoryMap(state);
  // Use fully expanded scope so detail includes the exact endpoints even when neighboring notes are collapsed.
  const expanded = buildResearchTheoryGraph(state, {
    scope: "global",
    expandedNoteIds: state.notes.map((note) => note.id),
    showAllBlocks: true,
  });
  const relations = expanded.edges.filter(
    (edge) => edge.source === node.id || edge.target === node.id,
  );
  return (
    <>
      <header className="theory-detail-header">
        <strong>{node.title}</strong>
        <button
          data-ui="icon-action"
          aria-label={t("关闭地图详情")}
          title={t("关闭详情")}
          onClick={onClose}
        >
          <X size={15} />
        </button>
      </header>
      <div className="theory-detail-body">
        <div className="theory-detail-origin">
          <span>{node.noteTitle}</span>
          <button
            data-ui="icon-action"
            disabled={node.missing}
            aria-label={t("定位到笔记正文")}
            title={t("定位到笔记正文")}
            onClick={() => onOpenContent(node.ref)}
          >
            <ArrowUpRight size={16} />
          </button>
        </div>
        {node.missing ? (
          <p className="theory-error">
            {t("来源内容已移除。关系仍然保留，可在关系详情中重新选择起点或终点。")}</p>
        ) : block?.type === "formula" ? (
          <div className="theory-detail-formula">
            {block.parts ? (
              <FormulaReadSurface
                parts={block.parts}
                symbols={state.symbols}
                layout={block.layout}
                onInspect={(index, target) => setInspect({ index, target })}
              />
            ) : (
              <Formula tex={block.tex} block />
            )}
            {block.conditions && (
              <div className="theory-detail-conditions">
                <strong>{t("解释说明")}</strong>
                <ResearchMathText text={block.conditions} />
              </div>
            )}
          </div>
        ) : block?.type === "examples" ? (
          <ResearchExamples block={block} readOnly symbols={state.symbols} />
        ) : block?.type === "callout" && block.blocks?.length && node.note ? (
          <ResearchReadOnlyContent block={block} note={node.note} state={state} onOpenNote={(noteId, blockId) => onOpenContent({ noteId, blockId })} />
        ) : block?.type === "callout" || block?.type === "markdown" ? (
          <ResearchMarkdown text={block.text} />
        ) : block?.type === "list" ? (
          <ul>
            {block.items.map((item, index) => (
              <li key={index}>
                <ResearchMathText text={item} />
              </li>
            ))}
          </ul>
        ) : block?.type === "evidence" ? (
          <p>
            {block.runTitle} · t = {block.time} s
          </p>
        ) : block?.type === "media" ? (
          <ResearchMathText text={[block.caption, block.alt, block.source?.type === "url" ? block.source.url : ""].filter(Boolean).join(" ") || t("图片")} />
        ) : block?.type === "decoration" ? (
          <ResearchDecorationBlock block={block} readOnly />
        ) : block?.type === "bookmark" ? (
          <ResearchMarkdown text={[block.title, block.description, block.url].filter(Boolean).join("\n\n")} />
        ) : block && isResearchRichBlock(block) ? (
          <ResearchRichBlock block={block} readOnly onPatch={() => {}} />
        ) : block?.type === 'noteEmbed' ? <ResearchMathText text={noteEmbedBlockLabel(block)} /> : block?.type === 'external' ? <ExternalContentCard block={block} /> : block ? (
          <ResearchMathText text={block.text} />
        ) : (
          <>
            <ResearchMathText
              text={
                flattenResearchBlocks(node.note?.blocks ?? []).find((block) => block.type === "paragraph")
                  ?.text ?? t("展开这篇笔记，查看其中的公式与条件。")
              }
            />
            <button
              type="button"
              className="theory-text-action"
              onClick={() => onToggleNote(node.ref.noteId)}
            >
              <ChevronDown size={14} />
              {map.expandedNoteIds.includes(node.ref.noteId)
                ? t("收起笔记内容")
                : t("展开公式与条件")}
            </button>
          </>
        )}
        {!readOnly && !node.missing && (
          <label className="theory-role-select">
            {t("节点角色")}<select
              aria-label={t("节点角色")}
              value={node.role}
              onChange={(event) =>
                onRole(event.target.value as TheoryGraphNode["role"])
              }
            >
              {theoryRoles.map((role) => (
                <option key={role.value} value={role.value}>
                  {t(role.label)}
                </option>
              ))}
            </select>
          </label>
        )}
        {node.note && node.ref.blockId && (
          <button
            type="button"
            className="theory-text-action"
            onClick={() => onToggleNote(node.ref.noteId)}
          >
            <ListTree size={14} />
            {map.expandedNoteIds.includes(node.ref.noteId)
              ? t("收起所属笔记")
              : t("展开所属笔记")}
          </button>
        )}
        <h3>{t("关联路径")}</h3>
        {relations.length === 0 && (
          <p className="theory-hint">
            {t("尚未关联其他内容。编辑模式下可新增理论关系。")}</p>
        )}
        {relations.map((edge) => {
          const upstream = edge.target === node.id;
          const other = expanded.nodes.find(
            (value) => value.id === (upstream ? edge.source : edge.target),
          );
          return (
            <div className="theory-relation-summary" key={edge.id}>
              <span
                className="theory-relation-kind"
                style={{ color: colors[edge.kind] }}
              >
                {upstream ? t("依据") : t("用于")} · {relationLabel(edge.kind)}
                {edge.origin === "formula" ? t(" · 公式引用") : ""}
              </span>
              {other && (
                <button
                  className="theory-text-action"
                  onClick={() => onSelectNode(other.id)}
                >
                  {other.title}
                  <ArrowUpRight size={12} />
                </button>
              )}
              {edge.description && (
                <p>
                  <ResearchMathText text={edge.description} />
                </p>
              )}
              {edge.error && <p className="theory-error">{localizeError(edge.error)}</p>}
            </div>
          );
        })}
      </div>
      {inspect &&
        block?.type === "formula" &&
        inspectedPart?.type === "symbol" && (
          <FormulaSymbolPopover
            key={`${node.id}:${inspect.index}`}
            state={state}
            owner={{ noteId: node.ref.noteId, formulaId: block.id }}
            part={inspectedPart}
            target={inspect.target}
            onCancel={() => setInspect(null)}
            onOpenFormula={(address) =>
              onOpenContent({
                noteId: address.noteId,
                blockId: address.formulaId,
              })
            }
          />
        )}
    </>
  );
}

function TheoryMapCanvas({
  state,
  onChange,
  readOnly,
  onOpenContent,
  toolbarContainer,
  copiedCardStyle,
  onCopyCardStyle,
}: {
  state: ResearchNotebookState;
  onChange: (state: ResearchNotebookState) => void;
  readOnly: boolean;
  onOpenContent: (ref: TheoryReference) => void;
  toolbarContainer?: HTMLElement | null;
  copiedCardStyle?: TheoryCardAppearance;
  onCopyCardStyle?: (appearance: TheoryCardAppearance) => void;
}) {
  useLocale();
  const appearance = useResolvedAppearance();
  const stateRef = useRef(state);
  const confirmDelete = useDeleteConfirmation();
  useLayoutEffect(() => {
    stateRef.current = state;
  }, [state]);
  const publish = useCallback(
    (next: ResearchNotebookState) => {
      stateRef.current = next;
      onChange(next);
    },
    [onChange],
  );
  const patch = useCallback(
    (value: Partial<ResearchTheoryMapState>) => {
      const latest = stateRef.current;
      publish(patchTheoryMapView(latest, value));
    },
    [publish],
  );
  const map = useMemo(() => getResearchTheoryMap(state), [state]);
  const graph = useMemo(() => buildResearchTheoryGraph(state), [state]);
  const mapCards = useMemo(
    () =>
      state.view === "maps"
        ? activeTheoryMapDocument(state).cards ?? []
        : [],
    [state],
  );
  const savedCardEdges = useMemo(() => state.view === "maps" ? activeTheoryMapDocument(state).cardEdges ?? [] : [], [state]);
  const key = theoryLayoutKey(map, state.activeNoteId);
  const flow = useReactFlow<FlowNode, FlowEdge>();
  const canvasRef = useRef<HTMLDivElement>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const focusTarget = useRef<string | null>(null);
  const [nodes, setNodes, applyNodesChange] = useNodesState<FlowNode>([]);
  const [nodeSizes, setNodeSizes] = useState<Record<string, TheoryNodeSize>>(
    {},
  );
  const nodesInitialized = useNodesInitialized();
  const positions = useMemo(
    () => arrange(graph, nodeSizes),
    [graph, nodeSizes],
  );
  const onNodesChange = useCallback(
    (changes: NodeChange<FlowNode>[]) => {
      applyNodesChange(changes);
      if (!changes.some((change) => change.type === "dimensions" && !change.id.startsWith("map-card:"))) return;
      setNodeSizes((previous) => {
        let next = previous;
        for (const change of changes) {
          if (change.type !== "dimensions" || !change.dimensions || change.id.startsWith("map-card:")) continue;
          const { width, height } = change.dimensions;
          if (
            previous[change.id]?.width === width &&
            previous[change.id]?.height === height
          )
            continue;
          if (next === previous) next = { ...previous };
          next[change.id] = { width, height };
        }
        return next;
      });
    },
    [applyNodesChange],
  );
  const [editor, setEditor] = useState<TheoryRelation | null>(null);
  const [edgeId, setEdgeId] = useState<string | null>(null);
  const [activeCardEdge, setActiveCardEdge] = useState<string>();
  const [editingCardEdge, setEditingCardEdge] = useState<string>();
  const [message, setMessage] = useState("");
  const [showLegend, setShowLegend] = useState(false);
  const [insertPanelOpen, setInsertPanelOpen] = useState(false);
  const insertToolbarRef = useRef<HTMLDivElement>(null);
  const [insertButton, setInsertButton] = useState<HTMLButtonElement | null>(null);
  const [saveAsTitle, setSaveAsTitle] = useState<string | null>(null);
  const [addCardType, setAddCardType] = useState<CardType | null>(null);
  const [styleCardId, setStyleCardId] = useState<string>();
  const styleCard = mapCards.find(card => card.id === styleCardId);
  const cardPickerId = useId();
  useEffect(() => {
    if (!insertPanelOpen) return;
    const closeOutside = (event: PointerEvent) => {
      if (
        insertToolbarRef.current &&
        !event.composedPath().includes(insertToolbarRef.current)
      )
        setInsertPanelOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setInsertPanelOpen(false);
      insertButton?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [insertButton, insertPanelOpen]);
  const selectNode = useCallback(
    (id: string) => {
      focusTarget.current = null;
      setEditor(null);
      setEdgeId(null);
      setActiveCardEdge(undefined);
      setEditingCardEdge(undefined);
      patch({ selectedNodeId: id });
    },
    [patch],
  );
  const toggleNote = useCallback(
    (id: string) => {
      const latest = getResearchTheoryMap(stateRef.current);
      patch({
        expandedNoteIds: latest.expandedNoteIds.includes(id)
          ? latest.expandedNoteIds.filter((value) => value !== id)
          : [...latest.expandedNoteIds, id],
      });
    },
    [patch],
  );
  const selectExactNode = (id: string) => {
    const [noteId] = JSON.parse(id) as [string];
    const nextMap = {
      expandedNoteIds: [...new Set([...map.expandedNoteIds, noteId])],
      selectedNodeId: id,
    };
    if (!graph.nodes.some((node) => node.ref.noteId === noteId)) {
      onOpenContent({ noteId });
      return;
    }
    focusTarget.current = id;
    patch(nextMap);
    setEdgeId(null);
    setEditor(null);
  };
  const addCard = (card: TheoryMapCard) => {
    const latest = stateRef.current;
    const next = addTheoryMapCard(latest, card);
    const bounds = canvasRef.current?.getBoundingClientRect();
    const center = bounds
      ? flow.screenToFlowPosition({
          x: bounds.left + bounds.width / 2,
          y: bounds.top + bounds.height / 2,
        })
      : { x: 80, y: 80 };
    const currentMap = getResearchTheoryMap(next);
    const layout = currentMap.layouts[key] ?? { positions: {} };
    const cardNodeId = `map-card:${card.id}`;
    const footprint = card.size ?? { width: card.type === "note" ? 420 : card.type === "line" ? 300 : 264, height: 360 };
    const gap = 48;
    const obstacles = flow.getNodes().filter(node => node.data.card).sort((a, b) => a.position.y - b.position.y);
    const position = { ...center };
    for (const node of obstacles) {
      const width = node.width ?? node.measured?.width ?? 420;
      const height = node.height ?? node.measured?.height ?? 360;
      if (position.x < node.position.x + width + gap && position.x + footprint.width > node.position.x - gap &&
        position.y < node.position.y + height + gap && position.y + footprint.height > node.position.y - gap) {
        position.y = node.position.y + height + gap;
      }
    }
    const positioned = patchTheoryMapView(next, {
      layouts: {
        [key]: {
          ...layout,
          positions: {
            ...layout.positions,
            [cardNodeId]: position,
          },
        },
      },
    });
    publish(positioned);
    setAddCardType(null);
  };
  const removeCard = useCallback((id: string) => {
    const latest = stateRef.current;
    const next = removeTheoryMapCard(latest, id);
    const currentMap = getResearchTheoryMap(next);
    const layout = currentMap.layouts[key] ?? { positions: {} };
    const { [`map-card:${id}`]: _removed, ...remainingPositions } =
      layout.positions;
    publish(
      patchTheoryMapView(next, {
        layouts: { [key]: { ...layout, positions: remainingPositions } },
      }),
    );
  }, [key, publish]);
  const applyCardStyle = useCallback((id: string, appearance: TheoryCardAppearance | undefined) => {
    publish(updateTheoryMapCard(stateRef.current, id, { appearance }));
  }, [publish]);
  const resizeCard = useCallback((id: string, { x, y, width, height }: TheoryCardSize & { x: number; y: number }) => {
    publish(updateTheoryMapCard(stateRef.current, id, { size: { width, height } }, { x, y }));
  }, [publish]);
  const editCardEdge = (id: string) => {
    setActiveCardEdge(id);
    if (!readOnly) setEditingCardEdge(id);
    setEdgeId(null);
    setEditor(null);
    const latest = stateRef.current;
    if (getResearchTheoryMap(latest).selectedNodeId) patch({ selectedNodeId: undefined });
    setNodes(current => current.some(node => node.selected && node.data.card)
      ? current.map(node => node.selected && node.data.card ? { ...node, selected: false } : node)
      : current);
  };
  const connectCards = (connection: Connection, previous?: ResearchFlowEdge) => {
    const endpoints = cardEndpoints(connection);
    if (readOnly || !endpoints) return;
    const edge = previous
      ? { ...previous, ...endpoints, routeShift: undefined, routeShifts: undefined }
      : { id: crypto.randomUUID(), ...endpoints, label: "" };
    const latest = stateRef.current;
    const next = saveTheoryMapCardEdge(latest, edge);
    if (next === latest) return;
    publish(next);
    editCardEdge(edge.id);
  };
  const patchCardEdge = (id: string, change: Partial<ResearchFlowEdge>) => {
    const latest = stateRef.current;
    const connection = activeTheoryMapDocument(latest).cardEdges?.find(edge => edge.id === id);
    if (connection) publish(saveTheoryMapCardEdge(latest, { ...connection, ...change }));
  };
  useEffect(() => {
    setNodes((previous) => {
      const measured = new Map(previous.map((node) => [node.id, node]));
      const graphRight = Math.max(
        80,
        ...Object.values(positions).map((point) => point.x + 380),
      );
      const graphNodes = graph.nodes.map((content) => ({
          ...measured.get(content.id),
          id: content.id,
          type: "theory" as const,
          position:
            map.layouts[key]?.positions[content.id] ?? positions[content.id],
          selected: map.selectedNodeId === content.id,
          data: {
            content,
            tex:
              content.block?.type === "formula"
                ? renderedFormulaTex(content.block, state.symbols).tex
                : undefined,
            onSelect: () => selectNode(content.id),
            onExpand: () => toggleNote(content.ref.noteId),
          },
          ariaLabel: content.title,
        }));
      const cards = mapCards.map((card, index) => {
        const id = `map-card:${card.id}`;
        const saved = map.layouts[key]?.positions[id];
        const previous = measured.get(id);
        const size = previous?.resizing ? previous : card.size;
        return {
          ...previous,
          id,
          type: "theory" as const,
          className: `theory-board-node is-${card.type}`,
          position: previous?.resizing ? previous.position : saved ?? { x: graphRight + 100, y: 80 + index * 48 },
          width: size?.width,
          height: size?.height,
          draggable: !readOnly,
          connectable: !readOnly,
          data: {
            card,
            state,
            onSelect: () => {},
            onExpand: () => {},
            onRemove: readOnly ? undefined : () => removeCard(card.id),
            onStyle: readOnly ? undefined : () => setStyleCardId(card.id),
            onCopyStyle: readOnly ? undefined : () => {
              onCopyCardStyle?.(card.appearance ?? defaultTheoryCardAppearance(card.type === "line"));
              setMessage(t("已复制卡片样式"));
            },
            onPasteStyle: readOnly || !copiedCardStyle ? undefined : () => {
              applyCardStyle(card.id, copiedCardStyle);
              setMessage(t("已粘贴卡片样式"));
            },
            onResize: readOnly ? undefined : (rect: TheoryCardSize & { x: number; y: number }) => resizeCard(card.id, rect),
            onOpenContent,
          },
          ariaLabel: t(cardOptions[card.type].label),
        };
      });
      return [...graphNodes, ...cards];
    });
  }, [
    graph,
    mapCards,
    positions,
    map.layouts,
    key,
    map.selectedNodeId,
    state.symbols,
    state.notes,
    state,
    onOpenContent,
    removeCard,
    readOnly,
    applyCardStyle,
    resizeCard,
    copiedCardStyle,
    onCopyCardStyle,
    selectNode,
    toggleNote,
    setNodes,
  ]);
  const selected = graph.nodes.find((node) => node.id === map.selectedNodeId);
  const theoryEdges: TheoryFlowEdge[] = graph.edges.map((content) => {
    const parallel = graph.edges.filter(
      (edge) =>
        edge.source === content.source && edge.target === content.target,
    );
    return {
      id: content.id,
      source: content.source,
      target: content.target,
      type: "theory",
      reconnectable: false,
      focusable: false,
      data: {
        content,
        index: parallel.findIndex((edge) => edge.id === content.id),
        count: parallel.length,
        dimmed:
          !selected ||
          (content.source !== selected.id && content.target !== selected.id),
        onSelect: () => {
          setEdgeId(content.id);
          setEditor(null);
          setActiveCardEdge(undefined);
          setEditingCardEdge(undefined);
          patch({ selectedNodeId: undefined });
        },
      },
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color: content.error ? "var(--mewiki-ui-danger)" : colors[content.kind],
        width: 16,
        height: 16,
      },
      style: {
        stroke: content.error ? "var(--mewiki-ui-danger)" : colors[content.kind],
        strokeWidth: 1.8,
        ...(content.kind === "assumption" ? { strokeDasharray: "6 4" } : {}),
      },
    };
  });
  const cardWires = useMemo(() => {
    if (!savedCardEdges.length) return new Map<string, ReturnType<typeof flowWires>[number]>();
    const rectangles = new Map<string, FlowRect>();
    for (const { data, position, measured, width, height } of nodes) {
      const w = width ?? measured?.width, h = height ?? measured?.height;
      if (data.card && w && h) rectangles.set(data.card.id, {
        left: position.x, top: position.y, right: position.x + w, bottom: position.y + h,
      });
    }
    return new Map(flowWires(savedCardEdges, rectangles).map(wire => [wire.edge.id, wire]));
  }, [nodes, savedCardEdges]);
  const cardNames = new Map(mapCards.map(card => [
    card.id,
    (card.type === "symbol" ? state.symbols.find(item => item.id === card.symbolId)?.name
      : card.type === "term" ? state.terms?.find(item => item.id === card.termId)?.name
        : state.notes.find(item => item.id === card.noteId)?.title) ?? t(cardOptions[card.type].label),
  ]));
  const cardEdges: CardFlowEdge[] = savedCardEdges.map(connection => ({
    id: mapCardEdgePrefix + connection.id,
    source: mapCardPrefix + connection.source,
    target: mapCardPrefix + connection.target,
    sourceHandle: connection.sourcePort,
    targetHandle: connection.targetPort,
    type: "card",
    selected: activeCardEdge === connection.id,
    reconnectable: !readOnly && activeCardEdge === connection.id,
    markerEnd: { type: MarkerType.ArrowClosed, color: "var(--mewiki-ui-accent)", width: 15, height: 15 },
    data: {
      connection,
      wire: cardWires.get(connection.id),
      relation: `${cardNames.get(connection.source) ?? ""} → ${cardNames.get(connection.target) ?? ""}`,
      readOnly,
      editing: editingCardEdge === connection.id && !readOnly,
      onEdit: () => editCardEdge(connection.id),
      onClose: () => setEditingCardEdge(undefined),
      onPatch: change => patchCardEdge(connection.id, change),
      onRemove: () => {
        publish(removeTheoryMapCardEdge(stateRef.current, connection.id));
        setActiveCardEdge(undefined);
        setEditingCardEdge(undefined);
      },
    },
  }));
  const selectedEdge = graph.edges.find((edge) => edge.id === edgeId);
  const detailsOpen = !!editor || !!selected || !!selectedEdge;
  const saveLayout = (
    change: Partial<NonNullable<ResearchTheoryMapState["layouts"][string]>>,
  ) => {
    const latest = getResearchTheoryMap(stateRef.current);
    patch({
      layouts: {
        ...latest.layouts,
        [key]: {
          ...latest.layouts[key],
          positions: latest.layouts[key]?.positions ?? {},
          ...change,
        },
      },
    });
  };
  const previousGraph = useRef("");
  useEffect(() => {
    // Detail panels resize the canvas, but must not reset the reader's view.
    const workspace = workspaceRef.current;
    if (!workspace) return;
    let width = workspace.clientWidth;
    let height = workspace.clientHeight;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      const nextWidth = workspace.clientWidth;
      const nextHeight = workspace.clientHeight;
      if (
        width > 0 &&
        height > 0 &&
        (Math.abs(nextWidth - width) > 4 || Math.abs(nextHeight - height) > 4)
      ) {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          void flow.fitView({ padding: 0.16, minZoom: 0.1, maxZoom: 1 });
        });
      }
      width = nextWidth;
      height = nextHeight;
    });
    observer.observe(workspace);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [flow]);
  const graphSignature = JSON.stringify([
    key,
    graph.nodes.map((node) => node.id),
  ]);
  useEffect(() => {
    if (graph.nodes.length > 0 && !nodesInitialized) return;
    if (previousGraph.current === graphSignature) return;
    const initial = previousGraph.current === "";
    const frame = requestAnimationFrame(() => {
      previousGraph.current = graphSignature;
      const saved = map.layouts[key]?.viewport;
      if (initial && saved) void flow.setViewport(saved);
      else void flow.fitView({ padding: 0.16, minZoom: 0.15, maxZoom: 1 });
    });
    return () => cancelAnimationFrame(frame);
  }, [
    graphSignature,
    graph.nodes.length,
    flow,
    key,
    map.layouts,
    nodesInitialized,
    positions,
  ]);
  useEffect(() => {
    // Recenter only for an explicit jump through a relationship endpoint.
    if (!selected || focusTarget.current !== selected.id) return;
    const point =
      map.layouts[key]?.positions[selected.id] ?? positions[selected.id];
    const size = nodeSizes[selected.id] ?? { width: 284, height: 162 };
    const frame = requestAnimationFrame(() => {
      focusTarget.current = null;
      if (window.matchMedia("(max-width: 600px)").matches) return;
      const canvas = canvasRef.current?.getBoundingClientRect();
      const zoom = Math.max(0.8, Math.min(1.4, flow.getZoom()));
      if (canvas)
        void flow.setViewport({
          x: canvas.width / 2 - (point.x + size.width / 2) * zoom,
          y: canvas.height / 2 - (point.y + size.height / 2) * zoom,
          zoom,
        });
    });
    return () => cancelAnimationFrame(frame);
  }, [selected, map.layouts, key, positions, nodeSizes, flow]);
  const addRelation = () => {
    const source = selected?.ref ?? { noteId: state.activeNoteId };
    const target =
      researchTheoryCatalogue(state).find(
        (node) => node.id !== theoryReferenceKey(source),
      )?.ref ?? source;
    setEdgeId(null);
    setEditor({
      id: crypto.randomUUID(),
      source,
      target,
      kind: selected?.role === "assumption" ? "assumption" : "derivation",
      description: "",
    });
    setMessage("");
  };
  const toolbar = (
      <div
        className="theory-map-toolbar"
        role="toolbar"
        aria-label={t("理论地图工具")}
      >
        {state.view !== "maps" && (
          <>
            <span className="theory-local-title">
              <GitBranch size={15} />
              {t("本篇推导图")}</span>
            <select
              aria-label={t("局部关系层数")}
              value={map.depth}
              onChange={(event) => patch({ depth: Number(event.target.value) })}
            >
              <option value="1">{t("仅本篇及引用来源")}</option>
              <option value="2">{t("展开下游 · 2 层")}</option>
              <option value="3">{t("展开下游 · 3 层")}</option>
            </select>
          </>
        )}
        <label className="theory-all-blocks">
          <input
            type="checkbox"
            aria-label={t("展示全部公式与条件")}
            checked={map.showAllBlocks}
            onChange={(event) => patch({ showAllBlocks: event.target.checked })}
          />
          {t("全部公式")}</label>
        <div className="theory-map-actions">
          <button
            type="button"
            data-ui="icon-action"
            aria-label={t("收起所有笔记")}
            title={t("收起所有笔记")}
            onClick={() =>
              patch({ expandedNoteIds: [], selectedNodeId: undefined })
            }
          >
            <FoldVertical size={15} />
          </button>
          <button
            type="button"
            data-ui="icon-action"
            aria-label={t("自动整理理论地图")}
            title={t("自动整理布局")}
            onClick={() => {
              const positions = Object.fromEntries(
                mapCards.flatMap((card) => {
                  const id = `map-card:${card.id}`;
                  const point = map.layouts[key]?.positions[id];
                  return point ? [[id, point]] : [];
                }),
              );
              saveLayout({ positions });
              requestAnimationFrame(() => {
                void flow.fitView({ padding: 0.16, minZoom: 0.15, maxZoom: 1 });
              });
            }}
          >
            <LayoutGrid size={15} />
          </button>
          {!readOnly && (
            <>
              <button
                type="button"
                data-ui="icon-action"
                aria-label={t("新增理论关系")}
                title={t("新增理论关系")}
                onClick={addRelation}
              >
                <Link2 size={15} />
              </button>
            </>
          )}
          {state.view !== "maps" && (
            <button
              type="button"
              data-ui="icon-action"
              aria-label={t("另存为地图")}
              title={t("另存为独立地图文档")}
              onClick={() =>
                setSaveAsTitle(
                  (state.notes.find((note) => note.id === state.activeNoteId)
                    ?.title ?? t("本篇")) + t("推导图"),
                )
              }
            >
              <Save size={15} />
            </button>
          )}
          <button
            type="button"
            data-ui="icon-action"
            aria-label={t("理论地图图例")}
            title={t("角色与关系图例")}
            aria-expanded={showLegend}
            onClick={() => setShowLegend(!showLegend)}
          >
            <ListTree size={15} />
          </button>
        </div>
      </div>
  );
  return (
    <div
      className={`research-theory-map${detailsOpen ? " has-detail" : ""}`}
      data-testid="research-theory-map"
    >
      {toolbarContainer ? createPortal(toolbar, toolbarContainer) : toolbar}
      <div className="theory-map-workspace" ref={workspaceRef}>
        <div className="theory-map-canvas" ref={canvasRef}>
          {!readOnly && state.view === "maps" && (
            <div
              className="theory-map-floating-toolbar nodrag nopan"
              ref={insertToolbarRef}
              role="toolbar"
              aria-label={t("画布工具")}
              data-popover-no-drag=""
            >
              <button
                ref={setInsertButton}
                type="button"
                className="theory-map-insert-trigger nodrag nopan"
                aria-label={t("插入到画布")}
                title={t("插入到画布")}
                aria-expanded={insertPanelOpen || addCardType !== null}
                aria-controls={insertPanelOpen ? "theory-map-insert-panel" : addCardType && addCardType !== "line" ? cardPickerId : undefined}
                onClick={() => {
                  setAddCardType(null);
                  setInsertPanelOpen((open) => !open);
                }}
              >
                <Plus size={17} />
              </button>
              {insertPanelOpen && (
                <div
                  id="theory-map-insert-panel"
                  className="theory-map-insert-panel nodrag nopan"
                  role="group"
                  aria-label={t("插入画布内容")}
                >
                  {cardTypes.map(type => {
                    const { label, action, icon: Icon } = cardOptions[type];
                    return <button
                      key={type}
                      type="button"
                      className="theory-map-insert-option nodrag nopan"
                      aria-label={t(action)}
                      onClick={() => {
                        setInsertPanelOpen(false);
                        setAddCardType(type);
                      }}
                    >
                      <Icon size={16} aria-hidden="true" />
                      <span>{t(label)}</span>
                    </button>;
                  })}
                </div>
              )}
              {addCardType && addCardType !== "line" && insertButton && (
                <ResearchSelectionPopup
                  id={cardPickerId}
                  anchor={insertButton}
                  label={t(cardOptions[addCardType].action)}
                  searchLabel={addCardType === "note" ? t("搜索笔记") : addCardType === "symbol" ? t("搜索符号") : t("搜索术语")}
                  placeholder={addCardType === "note" ? t("搜索标题、标签或所属库") : addCardType === "symbol" ? t("搜索名称、LaTeX、含义或标签") : t("搜索术语、英文、缩写、别名或标签")}
                  storageKey={`mewiki:mention-${addCardType}-folds`}
                  choices={addCardType === "note" ? state.notes.map(note => researchNoteChoice(note)) : addCardType === "symbol" ? state.symbols.map(researchSymbolChoice) : (state.terms ?? []).map(researchTermChoice)}
                  onClose={() => setAddCardType(null)}
                  onSelect={({ id }) => {
                    const cardId = crypto.randomUUID();
                    if (addCardType === "note") addCard({ id: cardId, type: "note", noteId: id });
                    else if (addCardType === "symbol") addCard({ id: cardId, type: "symbol", symbolId: id });
                    else addCard({ id: cardId, type: "term", termId: id });
                  }}
                />
              )}
            </div>
          )}
          <ReactFlow<FlowNode, FlowEdge>
            key={key}
            colorMode={appearance}
            nodes={nodes}
            edges={[...theoryEdges, ...cardEdges]}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            onEdgeClick={(_event, edge) => {
              if (edge.type === "card" && edge.data) {
                editCardEdge(edge.data.connection.id);
                return;
              }
              setActiveCardEdge(undefined);
              setEditingCardEdge(undefined);
              setEdgeId(edge.id);
              setEditor(null);
              patch({ selectedNodeId: undefined });
            }}
            onNodeClick={(event, node) => {
              if (!node.data.card || (event.target instanceof Element && event.target.closest(".react-flow__handle"))) return;
              setActiveCardEdge(undefined);
              setEditingCardEdge(undefined);
              if (edgeId) setEdgeId(null);
              if (map.selectedNodeId) patch({ selectedNodeId: undefined });
            }}
            onNodeDragStop={(_event, node) =>
              saveLayout({
                positions: {
                  ...getResearchTheoryMap(stateRef.current).layouts[key]
                    ?.positions,
                  [node.id]: node.position,
                },
              })
            }
            onMoveEnd={(_event, viewport) => saveLayout({ viewport })}
            defaultViewport={map.layouts[key]?.viewport}
            minZoom={0.1}
            maxZoom={3}
            nodesConnectable={!readOnly && state.view === "maps"}
            connectionMode={ConnectionMode.Loose}
            connectionLineType={ConnectionLineType.SmoothStep}
            connectionLineStyle={{ stroke: "var(--mewiki-ui-accent)", strokeWidth: 2 }}
            reconnectRadius={6}
            isValidConnection={connection => {
              const endpoints = cardEndpoints(connection);
              return !!endpoints && !anyMatchingCardEdge(savedCardEdges, { id: "", ...endpoints, label: "" });
            }}
            onConnect={connection => connectCards(connection)}
            onReconnect={(edge, connection) => {
              if (edge.type === "card" && edge.data) connectCards(connection, edge.data.connection);
            }}
            deleteKeyCode={null}
            onPaneClick={() => {
              if (!editor) {
                setEdgeId(null);
                setActiveCardEdge(undefined);
                setEditingCardEdge(undefined);
                patch({ selectedNodeId: undefined });
              }
            }}
            proOptions={{ hideAttribution: true }}
            aria-label={t("理论关系画布")}
          />
          {graph.nodes.length === 0 && mapCards.length === 0 && (
            <p className="theory-map-empty">
              {map.scope === "topic"
                ? t("此主题暂无笔记，可在编辑模式下添加成员。")
                : t("暂无可显示的模型。")}
            </p>
          )}
          <div className="theory-map-zoom" role="group" aria-label={t("地图缩放")}>
            <button
              data-ui="icon-action"
              aria-label={t("缩小理论地图")}
              title={t("缩小")}
              onClick={() => void flow.zoomOut()}
            >
              <ZoomOut size={16} />
            </button>
            <button
              data-ui="icon-action"
              aria-label={t("适应理论地图画布")}
              title={t("适应画布")}
              onClick={() =>
                void flow.fitView({ padding: 0.16, minZoom: 0.1, maxZoom: 1 })
              }
            >
              <Scan size={16} />
            </button>
            <button
              data-ui="icon-action"
              aria-label={t("放大理论地图")}
              title={t("放大")}
              onClick={() => void flow.zoomIn()}
            >
              <ZoomIn size={16} />
            </button>
          </div>
          {showLegend && (
            <div className="theory-map-legend">
              <div className="theory-map-legend-heading"><strong>{t("内容角色")}</strong><UiInfo label={t('地图说明')}><p>{t("公式引用自动生成；条件与适配由用户关联。")}</p></UiInfo></div>
              <div>
                {theoryRoles.map((role) => (
                  <span key={role.value} className={`role-${role.value}`}>
                    {t(role.label)}
                  </span>
                ))}
              </div>
              <strong>{t("关联含义")}</strong>
              {theoryRelationKinds.map((kind) => (
                <p key={kind.value}>
                  <i
                    style={{
                      borderColor: colors[kind.value],
                      borderStyle:
                        kind.value === "assumption" ? "dashed" : "solid",
                    }}
                  />
                  {t(kind.label)}
                </p>
              ))}
            </div>
          )}
        </div>
        {detailsOpen && (
          <aside className="theory-map-detail" aria-label={t("理论地图详情")}>
            {editor ? (
              <TheoryRelationEditor
                key={editor.id}
                state={state}
                draft={editor}
                onClose={() => setEditor(null)}
                onSave={(relation) => {
                  publish(saveTheoryRelation(stateRef.current, relation));
                  setEditor(null);
                  setMessage("关系已保存");
                }}
              />
            ) : selectedEdge ? (
              <>
                <header className="theory-detail-header">
                  <strong>{relationLabel(selectedEdge.kind)}</strong>
                  <button
                    data-ui="icon-action"
                    aria-label={t("关闭地图详情")}
                    title={t("关闭")}
                    onClick={() => setEdgeId(null)}
                  >
                    <X size={15} />
                  </button>
                </header>
                <div className="theory-detail-body">
                  <p className="theory-hint">
                    {selectedEdge.origin === "formula"
                      ? t("从正文公式的推导来源自动生成；请在原公式中修改引用。")
                      : selectedEdge.origin === "note"
                        ? t("来自笔记的模型依据；请在本篇推导图中修改。")
                        : t("仅属于当前地图的讲解连线")}
                  </p>
                  {selectedEdge.origin === "formula" && (
                    <>
                      <ResearchMathText text={selectedEdge.description} />
                      <button
                        className="theory-text-action"
                        onClick={() =>
                          onOpenContent(
                            graph.nodes.find(
                              (node) => node.id === selectedEdge.target,
                            )!.ref,
                          )
                        }
                      >
                        {t("打开引用方笔记")}<ArrowUpRight size={13} />
                      </button>
                    </>
                  )}
                  {selectedEdge.relations.map((relation) => (
                    <div className="theory-relation-summary" key={relation.id}>
                      <button
                        className="theory-text-action"
                        onClick={() =>
                          selectExactNode(theoryReferenceKey(relation.source))
                        }
                      >
                        {resolveTheoryReference(state, relation.source).title}
                        <ArrowUpRight size={12} />
                      </button>
                      <span className="theory-hint">
                        ↓ {relationLabel(relation.kind)}
                      </span>
                      <button
                        className="theory-text-action"
                        onClick={() =>
                          selectExactNode(theoryReferenceKey(relation.target))
                        }
                      >
                        {resolveTheoryReference(state, relation.target).title}
                        <ArrowUpRight size={12} />
                      </button>
                      <p>
                        <ResearchMathText
                          text={relation.description || t("尚未填写关系说明。")}
                        />
                      </p>
                      {!readOnly &&
                        (state.view !== "maps" ||
                          selectedEdge.origin === "manual") && (
                          <div className="theory-form-actions">
                            <button
                              data-ui="icon-action"
                              aria-label={t("编辑理论关系")}
                              title={t("编辑关系")}
                              onClick={() => setEditor(relation)}
                            >
                              <Pencil size={15} />
                            </button>
                            <button
                              data-ui="icon-action"
                              data-tone="danger"
                              aria-label={t("删除理论关系")}
                              title={t("移除关系，保留正文")}
                              onClick={() => confirmDelete({ title: t("删除理论关系"), description: t`确定删除“${resolveTheoryReference(state, relation.source).title}”与“${resolveTheoryReference(state, relation.target).title}”之间的理论关系吗？正文会保留。` }, () => {
                                publish(
                                  removeTheoryRelation(
                                    stateRef.current,
                                    relation.id,
                                  ),
                                );
                                setEdgeId(null);
                                setMessage("关系已移除，正文已保留");
                              })}
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        )}
                    </div>
                  ))}
                  {selectedEdge.error && (
                    <p className="theory-error">{localizeError(selectedEdge.error)}</p>
                  )}
                </div>
              </>
            ) : (
              selected && (
                <TheoryNodeDetail
                  key={selected.id}
                  node={selected}
                  state={state}
                  readOnly={readOnly}
                  onClose={() => patch({ selectedNodeId: undefined })}
                  onToggleNote={toggleNote}
                  onSelectNode={selectExactNode}
                  onOpenContent={onOpenContent}
                  onRole={(role) =>
                    patch({
                      annotations: [
                        ...map.annotations.filter(
                          (item) =>
                            theoryReferenceKey(item.ref) !== selected.id,
                        ),
                        { ref: selected.ref, role },
                      ],
                    })
                  }
                />
              )
            )}
          </aside>
        )}
      </div>
      {styleCard && !readOnly && (
        <TheoryMapCardStyle
          key={styleCard.id}
          initial={styleCard.appearance}
          lineCard={styleCard.type === "line"}
          onClose={() => setStyleCardId(undefined)}
          onSave={appearance => {
            applyCardStyle(styleCard.id, appearance);
            setStyleCardId(undefined);
          }}
        />
      )}
      {addCardType === "line" && !readOnly && state.view === "maps" && (
        <ResearchNoteContentPicker
          state={state}
          title={t("选择笔记内容")}
          actionLabel={t("添加到画布")}
          testId="theory-map-note-content-picker"
          onSelect={({ sourceNoteId, blockIds: [blockId, ...rest] }) => {
            if (blockId) addCard({
              id: crypto.randomUUID(), type: "line", noteId: sourceNoteId, blockId,
              ...(rest.length ? { blockIds: [blockId, ...rest] } : {}),
            });
          }}
          onClose={() => {
            setAddCardType(null);
            requestAnimationFrame(() => insertButton?.focus({ preventScroll: true }));
          }}
        />
      )}
      {saveAsTitle !== null && (
        <TheoryMapDialog
          title={t("另存为地图")}
          onClose={() => setSaveAsTitle(null)}
        >
          <form
            className="theory-document-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (saveAsTitle.trim())
                publish(saveNoteViewAsMap(stateRef.current, saveAsTitle));
            }}
          >
            <label>
              {t("新地图名称")}<input
                aria-label={t("新地图名称")}
                required
                value={saveAsTitle}
                onChange={(event) => setSaveAsTitle(event.target.value)}
              />
            </label>
            <p>{t("保留引用与当前布局，创建独立的地图文档。")}</p>
            <div className="theory-document-form-actions">
              <button
                type="submit"
                data-ui="icon-action"
                aria-label={t("创建地图文档")}
                title={t("创建地图文档")}
              >
                <Check size={18} />
              </button>
            </div>
          </form>
        </TheoryMapDialog>
      )}
      <div className="theory-map-status">
        <span>
          {graph.nodes.length}  {t("个节点 ·")} {graph.edges.length}  {t("条关联")}</span>
        <span role="status">{localizeError(message)}</span>
      </div>
    </div>
  );
}

export default function ResearchTheoryMap(
  props: Parameters<typeof TheoryMapCanvas>[0],
) {
  useLocale();
  const key = theoryLayoutKey(
    getResearchTheoryMap(props.state),
    props.state.activeNoteId,
  );
  return (
    <ReactFlowProvider key={`${key}:${props.readOnly}`}>
      <TheoryMapCanvas {...props} />
    </ReactFlowProvider>
  );
}
