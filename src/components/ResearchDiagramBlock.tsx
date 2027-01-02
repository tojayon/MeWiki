import { useLocale } from "../i18n/react.ts";
import { t, localizeError } from "../i18n/locale.ts";
import { lazy, Suspense, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { FileDown, Network, ArrowUpRight, Braces, Check, Circle, Download, Maximize2, Minus, Pencil, Redo2, Settings2, Square, Type, Undo2, Workflow } from "lucide-react";
import { toSVGAsync } from "megraph/svg";
import { createGraphDiagram, DRAWING_HEIGHT, DRAWING_WIDTH, MAX_DIAGRAM_CODE, MAX_DRAWING_STROKES, MAX_STROKE_POINTS, drawingSvg, mermaidSourceError, normalizeDiagramBlock, type ResearchDiagramBlock as DiagramBlock, type ResearchDrawingPoint, type ResearchDrawingStroke, type ResearchDrawingTool } from "../domain/researchDiagram.ts";
import { useResearchContentLibrary } from "../state/ResearchContentLibraryContext.ts";
import { useResolvedAppearance } from '../state/appearance.ts';
import { renderMermaidDiagram } from '../styles/mermaidAppearance.ts';
import { fitDiagramSvgViewport, sanitizeDiagramSvg } from "./researchDiagramSvg.ts";
import ResearchDiagramViewer from "./ResearchDiagramViewer.tsx";
import { useFormulaPopover } from "./useFormulaPopover.ts";
import { useSettingsDraft } from "./useSettingsDraft.ts";
import "./ResearchDiagramBlock.css";

const ResearchGraphDialog = lazy(() => import("./ResearchGraphDialog.tsx"));
const message = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
const filename = (title: string) => (title.trim() || t("绘图")).replace(/[<>:"/\\|?*]/g, "_").replace(/\p{Cc}/gu, "_").slice(0, 100);
function downloadSvg(svg: string, title: string, extension: "svg" | "megraph" = "svg") {
  const url = URL.createObjectURL(new Blob([svg], { type: extension === "svg" ? "image/svg+xml;charset=utf-8" : "application/json" }));
  const link = document.createElement("a"); link.href = url; link.download = `${filename(title)}.${extension}`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function Stroke({ stroke }: { stroke: ResearchDrawingStroke }) {
  useLocale();
  const a = stroke.points[0], b = stroke.points[stroke.points.length - 1];
  const style = { stroke: stroke.color, strokeWidth: stroke.width, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, fill: "none" };
  if (stroke.kind === "text") return <text x={a.x} y={a.y} fill={stroke.color} fontSize={14 + stroke.width * 2} fontFamily="system-ui, sans-serif">{stroke.text?.split(/\r?\n/).map((line, index) => <tspan key={index} x={a.x} dy={index ? "1.3em" : "0"}>{line}</tspan>)}</text>;
  if (stroke.kind === "pen") return stroke.points.length === 1 ? <circle cx={a.x} cy={a.y} r={stroke.width / 2} fill={stroke.color} /> : <polyline points={stroke.points.map(point => `${point.x},${point.y}`).join(" ")} {...style} />;
  const left = Math.min(a.x, b.x), top = Math.min(a.y, b.y), width = Math.abs(b.x - a.x), height = Math.abs(b.y - a.y);
  if (stroke.kind === "rect") return <rect x={left} y={top} width={width} height={height} {...style} />;
  if (stroke.kind === "ellipse") return <ellipse cx={left + width / 2} cy={top + height / 2} rx={width / 2} ry={height / 2} {...style} />;
  const angle = Math.atan2(b.y - a.y, b.x - a.x), length = 9 + stroke.width * 2;
  const triangle = [b, { x: b.x - Math.cos(angle - Math.PI / 6) * length, y: b.y - Math.sin(angle - Math.PI / 6) * length }, { x: b.x - Math.cos(angle + Math.PI / 6) * length, y: b.y - Math.sin(angle + Math.PI / 6) * length }];
  return <><line x1={a.x} y1={a.y} x2={b.x} y2={b.y} {...style} />{stroke.kind === "arrow" && <polygon points={triangle.map(point => `${point.x},${point.y}`).join(" ")} fill={stroke.color} />}</>;
}
const tools = [
  { kind: "pen", label: "自由笔", icon: Pencil }, { kind: "line", label: "直线", icon: Minus }, { kind: "arrow", label: "箭头", icon: ArrowUpRight },
  { kind: "rect", label: "矩形", icon: Square }, { kind: "ellipse", label: "椭圆", icon: Circle }, { kind: "text", label: "文字", icon: Type },
] as const;

const diagramModes = [
  { mode: "mermaid", label: "流程图", icon: Workflow },
  { mode: "drawing", label: "草图", icon: Pencil },
  { mode: "megraph", label: "MeGraph 白板", icon: Network },
] as const;

function DiagramModeMenu({ id, mode, trigger, onClose, onSelect }: {
  id: string;
  mode: DiagramBlock["mode"];
  trigger: HTMLButtonElement;
  onClose: (restoreFocus?: boolean) => void;
  onSelect: (mode: DiagramBlock["mode"]) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef(trigger);
  useFormulaPopover({ ref, triggerRef, getAnchor: () => trigger.getBoundingClientRect(), onCancel: onClose });
  useLayoutEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
  }, []);
  return <div ref={ref} id={id} popover="manual" className="research-diagram-mode-menu" role="menu" aria-label={t("绘图类型")}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget) && event.relatedTarget !== trigger) onClose(); }}
    onKeyDown={event => {
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const items = [...event.currentTarget.querySelectorAll("button")];
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
        : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items[next]?.focus({ preventScroll: true });
    }}>
    {diagramModes.map(item => <button key={item.mode} type="button" role="menuitemradio" tabIndex={-1} aria-checked={item.mode === mode}
      onClick={() => { onClose(true); if (item.mode !== mode) onSelect(item.mode); }}>
      <item.icon size={15} aria-hidden="true" />{t(item.label)}
      {item.mode === mode && <Check className="research-diagram-mode-check" size={14} aria-hidden="true" />}
    </button>)}
  </div>;
}

export default function ResearchDiagramBlock({ block: savedBlock, readOnly = false, staticView = false, onPatch }: { block: DiagramBlock; readOnly?: boolean; staticView?: boolean; onPatch: (patch: Partial<DiagramBlock>) => void }) {
  useLocale();
  const [block, edit] = useSettingsDraft(savedBlock, onPatch, savedBlock.id);
  const appearance = useResolvedAppearance();
  const library = useResearchContentLibrary();
  const graph = block.mode === "megraph" ? block.graph : undefined;
  const [session, setSession] = useState<"edit" | "viewer">();
  const canEdit = !staticView && !readOnly && !library.busy && library.status !== "loading";
  const [settings, setSettings] = useState(false);
  const [modeTrigger, setModeTrigger] = useState<HTMLButtonElement | null>(null);
  const modeMenuId = useId();
  const [sourceOpen, setSourceOpen] = useState(true);
  const [preview, setPreview] = useState<{ key: string; svg?: string; error?: string }>();
  const [tool, setTool] = useState<ResearchDrawingTool>("pen");
  const [color, setColor] = useState("#01357c");
  const [width, setWidth] = useState(3);
  const [draft, setDraft] = useState<ResearchDrawingStroke>();
  const [textEntry, setTextEntry] = useState<{ at: ResearchDrawingPoint; value: string; source: string }>();
  const [drawingError, setDrawingError] = useState("");
  const [history, setHistory] = useState<{ key: string; redo: ResearchDrawingStroke[] }>({ key: "", redo: [] });
  const [expanded, setExpanded] = useState<string>();
  const svgRef = useRef<SVGSVGElement>(null);
  const previewRef = useRef<HTMLButtonElement>(null);
  const drawing = useRef<{ pointer: number; stroke: ResearchDrawingStroke; source: string } | undefined>(undefined);
  const latest = useRef({ block, canEdit, onPatch });
  const operation = useRef(0);
  const componentId = useId().replace(/[^a-z0-9]/gi, "");
  const previewKey = useMemo(() => JSON.stringify([block.id, block.code, appearance, graph]), [block.id, block.code, appearance, graph]);
  const visiblePreview = preview?.key === previewKey ? preview : undefined;
  const sourceError = useMemo(() => graph ? "" : mermaidSourceError(block.code), [block.code, graph]);
  const historyKey = useMemo(() => JSON.stringify(block.strokes), [block.strokes]);
  const savedStrokes = useMemo(() => block.mode === "drawing" && block.strokes.map(stroke => <Stroke key={stroke.id} stroke={stroke} />), [block.mode, block.strokes]);
  const previewContextKey = useMemo(() => JSON.stringify([block.id, block.mode, library.directory, block.mode === "mermaid" ? block.code : historyKey]),
    [block.id, block.mode, library.directory, block.code, historyKey]);
  const [observedPreviewContext, setObservedPreviewContext] = useState(previewContextKey);
  if (observedPreviewContext !== previewContextKey) { setObservedPreviewContext(previewContextKey); setExpanded(undefined); }
  const contextKey = JSON.stringify([block.id, block.mode, canEdit, library.directory]);
  const [observedContext, setObservedContext] = useState(contextKey);
  if (observedContext !== contextKey) { setObservedContext(contextKey); setDraft(undefined); setTextEntry(undefined); setModeTrigger(null); }
  const redo = history.key === historyKey ? history.redo : [];
  useLayoutEffect(() => { latest.current = { block, canEdit, onPatch }; }, [block, canEdit, onPatch]);
  useLayoutEffect(() => {
    const container = previewRef.current;
    const svg = container?.querySelector("svg");
    if (!container || !svg || block.mode === "megraph") return;
    const fit = () => fitDiagramSvgViewport(svg);
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(container);
    return () => observer.disconnect();
  }, [visiblePreview?.svg, block.mode, sourceError]);
  useEffect(() => {
    const token = ++operation.current;
    if (graph) {
      let active = true;
      void toSVGAsync(graph).then(svg => {
        if (active) setPreview({ key: previewKey, svg: sanitizeDiagramSvg(svg) });
      }).catch(cause => { if (active) setPreview({ key: previewKey, error: message(cause) }); });
      return () => { active = false; };
    }
    if (block.mode !== "mermaid" || sourceError || !block.code.trim()) return;
    let cancelled = false;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void (async () => {
        try {
          if (cancelled || token !== operation.current) return;
          const result = await renderMermaidDiagram(`research-diagram-${componentId}-${token}`, block.code, appearance, controller.signal);
          if (!cancelled && token === operation.current) setPreview({ key: previewKey, svg: sanitizeDiagramSvg(result.svg) });
        } catch (cause) {
          if (!cancelled && token === operation.current) {
            const detail = message(cause).replace(/<[^>]*>/g, "").slice(0, 650);
            setPreview({ key: previewKey, error: `流程图语法有误，请检查标注位置：\n${detail}` });
          }
        }
      })();
    }, 300);
    return () => { cancelled = true; controller.abort(); clearTimeout(timer); };
  }, [appearance, block.mode, block.code, block.id, componentId, previewKey, sourceError, graph]);
  useEffect(() => () => { drawing.current = undefined; }, [block.id, block.mode, canEdit, library.directory]);

  const commit = (stroke: ResearchDrawingStroke) => {
    const current = latest.current;
    if (!current.canEdit || current.block.mode !== "drawing") return;
    try {
      const strokes = [...current.block.strokes, stroke];
      normalizeDiagramBlock({ ...current.block, strokes });
      setHistory({ key: JSON.stringify(strokes), redo: [] });
      current.onPatch({ strokes }); setDrawingError("");
    } catch (cause) { setDrawingError(message(cause)); }
  };
  const point = (event: PointerEvent<SVGSVGElement>): ResearchDrawingPoint => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return { x: Math.round(Math.max(0, Math.min(DRAWING_WIDTH, (event.clientX - bounds.left) * DRAWING_WIDTH / bounds.width)) * 100) / 100, y: Math.round(Math.max(0, Math.min(DRAWING_HEIGHT, (event.clientY - bounds.top) * DRAWING_HEIGHT / bounds.height)) * 100) / 100 };
  };
  const begin = (event: PointerEvent<SVGSVGElement>) => {
    if (!canEdit || event.button !== 0 || drawing.current) return;
    event.preventDefault(); event.stopPropagation(); event.currentTarget.focus({ preventScroll: true });
    const at = point(event);
    if (tool === "text") { setTextEntry({ at, value: "", source: historyKey }); return; }
    if (block.strokes.length >= MAX_DRAWING_STROKES) { setDrawingError("草图最多保存 500 笔，请分成多张绘图。"); return; }
    const stroke: ResearchDrawingStroke = { id: crypto.randomUUID(), kind: tool, points: tool === "pen" ? [at] : [at, at], color, width };
    drawing.current = { pointer: event.pointerId, stroke, source: historyKey }; setDraft(stroke);
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent<SVGSVGElement>) => {
    const session = drawing.current;
    if (!session || session.pointer !== event.pointerId || !canEdit) return;
    event.preventDefault();
    const at = point(event), previous = session.stroke.points[session.stroke.points.length - 1];
    if (Math.hypot(previous.x - at.x, previous.y - at.y) < 1.2) return;
    if (session.stroke.kind === "pen") {
      if (session.stroke.points.length >= MAX_STROKE_POINTS) { setDrawingError("单笔点数已达上限，请抬起后继续绘制。"); return; }
      session.stroke = { ...session.stroke, points: [...session.stroke.points, at] };
    } else session.stroke = { ...session.stroke, points: [session.stroke.points[0], at] };
    setDraft(session.stroke);
  };
  const finish = (event: PointerEvent<SVGSVGElement>, cancelled = false) => {
    const session = drawing.current;
    if (!session || session.pointer !== event.pointerId) return;
    drawing.current = undefined; setDraft(undefined);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (!cancelled && session.source === JSON.stringify(latest.current.block.strokes)) commit(session.stroke);
  };
  const undo = () => {
    if (!canEdit || !block.strokes.length || drawing.current) return;
    const strokes = block.strokes.slice(0, -1);
    setHistory({ key: JSON.stringify(strokes), redo: [block.strokes[block.strokes.length - 1], ...redo] }); onPatch({ strokes });
  };
  const restore = () => {
    if (!canEdit || !redo.length || drawing.current) return;
    const strokes = [...block.strokes, redo[0]];
    setHistory({ key: JSON.stringify(strokes), redo: redo.slice(1) }); onPatch({ strokes });
  };
  const exportSvg = () => {
    if (graph && visiblePreview?.svg) downloadSvg(visiblePreview.svg, block.title || graph.title);
    else if (block.mode === "drawing") downloadSvg(drawingSvg(block.strokes, block.title), block.title || t("草图"));
    else if (visiblePreview?.svg && !sourceError) {
      const svg = previewRef.current?.querySelector("svg");
      if (svg) downloadSvg(svg.outerHTML, block.title || t("流程图"));
    }
  };
  const canPreview = block.mode === "drawing" || Boolean(visiblePreview?.svg && !sourceError);
  const previewTitle = block.mode === "drawing" ? t("草图预览") : t("流程图预览");
  const openPreview = () => {
    if (graph) { setSession("viewer"); return; }
    if (!canPreview) return;
    const svg = block.mode === "drawing" ? drawingSvg(block.strokes, block.title || t("草图")) : previewRef.current?.querySelector("svg")?.outerHTML;
    if (svg) setExpanded(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
  };
  const changeMode = (mode: DiagramBlock["mode"]) => { drawing.current = undefined; setDraft(undefined); setTextEntry(undefined); onPatch(mode === "megraph" && !block.graph ? { mode, graph: createGraphDiagram(block.id).graph } : { mode }); };
  const closeModeMenu = (restoreFocus = false) => {
    if (restoreFocus) modeTrigger?.focus({ preventScroll: true });
    setModeTrigger(null);
  };
  const currentMode = diagramModes.find(item => item.mode === block.mode) ?? diagramModes[0];
  return <div className="research-diagram-block" data-diagram-mode={block.mode} onKeyDown={event => { if (expanded && event.key === "Escape") event.stopPropagation(); }}>
    {(!staticView || !graph) && <div className="research-diagram-toolbar" role="toolbar" aria-label={t("绘图工具")}>
      {(!canEdit || graph) && <strong>{block.title || graph?.title || t(currentMode.label)}</strong>}
      <span className="research-diagram-toolbar-space" />
      {canEdit && <>
        <button type="button" data-ui="icon-action" aria-label={t("绘图类型")} title={`${t("绘图类型")} · ${t(currentMode.label)}`}
          aria-haspopup="menu" aria-expanded={!!modeTrigger} aria-controls={modeTrigger ? modeMenuId : undefined}
          onClick={event => modeTrigger ? closeModeMenu() : setModeTrigger(event.currentTarget)}
          onKeyDown={event => { if (event.key === "ArrowDown") { event.preventDefault(); setModeTrigger(event.currentTarget); } }}>
          <currentMode.icon size={15} aria-hidden="true" />
        </button>
        {modeTrigger && <DiagramModeMenu id={modeMenuId} mode={block.mode} trigger={modeTrigger} onClose={closeModeMenu} onSelect={changeMode} />}
      </>}
      {canEdit && block.mode === "mermaid" && <button type="button" data-ui="icon-action" aria-label={sourceOpen ? t("收起流程图源码") : t("编辑流程图源码")} title={t("显示或收起源码")} aria-expanded={sourceOpen} onClick={() => setSourceOpen(value => !value)}><Braces size={15} /></button>}
      {graph && <>
        {canEdit && <button type="button" data-ui="icon-action" aria-label={t("编辑白板")} title={t("编辑白板")} onClick={() => setSession("edit")}><Pencil size={15} /></button>}
        <button type="button" data-ui="icon-action" aria-label={t("下载 .megraph")} title={t("下载 .megraph")} onClick={() => downloadSvg(JSON.stringify(graph), block.title || graph.title, "megraph")}><FileDown size={15} /></button>
      </>}
      <button type="button" data-ui="icon-action" aria-label={graph ? t("交互阅读白板") : block.mode === "drawing" ? t("放大草图") : t("放大流程图")} title={t("放大预览")} aria-haspopup="dialog" disabled={!canPreview} onClick={openPreview}><Maximize2 size={15} /></button>
      <button type="button" data-ui="icon-action" aria-label={t("导出绘图 SVG")} title={t("导出可缩放的矢量图")} disabled={!canPreview} onClick={exportSvg}><Download size={15} /></button>
      {canEdit && <button type="button" data-ui="icon-action" aria-label={t("绘图设置")} title={t("编辑图名")} aria-expanded={settings} onClick={() => setSettings(value => !value)}><Settings2 size={15} /></button>}
    </div>}
    {settings && canEdit && <label className="research-diagram-title">{t("图名")}<input aria-label={t("绘图名称")} maxLength={500} value={block.title ?? ""} onChange={event => edit({ title: event.target.value })} /></label>}
    {graph ? <>
      {visiblePreview?.error ? <p className="research-diagram-error" role="alert">{visiblePreview.error}</p> :
        !graph.nodes.length ? canEdit ? <button type="button" className="research-graph-empty" onClick={() => setSession("edit")}><Network size={18} />{t("绘制或导入白板")}</button> : <p>{t("空白白板")}</p> :
        !visiblePreview?.svg ? <div className="research-diagram-placeholder" role="status">{t("正在生成图形…")}</div> :
        staticView ? <div className="research-diagram-preview" dangerouslySetInnerHTML={{ __html: visiblePreview.svg }} /> :
        <button type="button" data-ui="diagram-preview" className="research-diagram-preview" aria-label={t("查看白板预览")} aria-haspopup="dialog" onClick={openPreview} dangerouslySetInnerHTML={{ __html: visiblePreview.svg }} />}
      {session && !staticView && <Suspense fallback={<span role="status">{t("正在打开内容…")}</span>}>
        <ResearchGraphDialog key={JSON.stringify([library.directory, block.id, session])} graph={graph} editing={session === "edit"} canEdit={canEdit}
          onSave={next => onPatch({ graph: next })} onClose={() => setSession(undefined)} />
      </Suspense>}
    </> : block.mode === "mermaid" ? <>
      {canEdit && sourceOpen && <div className="research-diagram-source">
        <textarea aria-label={t("流程图源码")} spellCheck={false} maxLength={MAX_DIAGRAM_CODE} rows={6} value={block.code} placeholder={t("flowchart LR&#10;  A[开始] --> B[完成]")} onChange={event => edit({ code: event.target.value })} />
      </div>}
      {(sourceError || visiblePreview?.error) ? <pre className="research-diagram-error" role="alert">{sourceError || visiblePreview?.error}</pre> : visiblePreview?.svg ? <button ref={previewRef} type="button" data-ui="diagram-preview" className="research-diagram-preview" aria-label={t("查看流程图预览")} title={t("放大预览")} aria-haspopup="dialog" onClick={openPreview} dangerouslySetInnerHTML={{ __html: visiblePreview.svg }} /> : <div className="research-diagram-placeholder" role="status">{block.code.trim() ? t("正在生成图形…") : t("输入 Mermaid 源码")}</div>}
    </> : <>
      {canEdit && <div className="research-drawing-tools" role="toolbar" aria-label={t("草图工具")}>
        {tools.map(item => <button type="button" key={item.kind} data-ui="icon-action" aria-label={t`草图${item.label}`} title={t(item.label)} aria-pressed={tool === item.kind} onClick={() => { setTool(item.kind); setTextEntry(undefined); }}><item.icon size={15} /></button>)}
        <input type="color" aria-label={t("草图颜色")} title={t("笔画颜色")} value={color} onChange={event => setColor(event.target.value)} />
        <select aria-label={t("草图线宽")} title={t("线宽")} value={width} onChange={event => setWidth(Number(event.target.value))}>{[1, 2, 3, 5, 8, 12, 16].map(value => <option key={value} value={value}>{value} px</option>)}</select>
        <span className="research-diagram-toolbar-space" />
        <button type="button" data-ui="icon-action" aria-label={t("撤销绘图")} title={t("撤销 · Ctrl/Cmd+Z")} disabled={!block.strokes.length} onClick={undo}><Undo2 size={15} /></button>
        <button type="button" data-ui="icon-action" aria-label={t("重做绘图")} title={t("重做 · Ctrl/Cmd+Shift+Z")} disabled={!redo.length} onClick={restore}><Redo2 size={15} /></button>
      </div>}
      <svg ref={svgRef} className="research-drawing-surface" data-editable={canEdit} viewBox={`0 0 ${DRAWING_WIDTH} ${DRAWING_HEIGHT}`} role="img" aria-label={block.title || t("草图画布")} tabIndex={canEdit ? 0 : undefined} onPointerDown={begin} onPointerMove={move} onPointerUp={event => finish(event)} onPointerCancel={event => finish(event, true)} onLostPointerCapture={event => finish(event, true)} onKeyDown={event => { if (!canEdit || !(event.ctrlKey || event.metaKey)) return; if (event.key.toLowerCase() === "z") { event.preventDefault(); event.stopPropagation(); if (event.shiftKey) restore(); else undo(); } else if (event.key.toLowerCase() === "y") { event.preventDefault(); event.stopPropagation(); restore(); } }}>
        <title>{block.title || t("草图")}</title><rect width={DRAWING_WIDTH} height={DRAWING_HEIGHT} fill="#fff" />
        {savedStrokes}{draft && canEdit && <Stroke stroke={draft} />}
      </svg>
      {canEdit && textEntry?.source === historyKey && <form className="research-drawing-text-entry" onSubmit={event => { event.preventDefault(); if (!textEntry.value.trim()) return; commit({ id: crypto.randomUUID(), kind: "text", points: [textEntry.at], color, width, text: textEntry.value }); setTextEntry(undefined); }}><input autoFocus aria-label={t("草图文字内容")} maxLength={2000} placeholder={t("输入文字…")} value={textEntry.value} onChange={event => setTextEntry({ ...textEntry, value: event.target.value })} /><button type="submit" disabled={!textEntry.value.trim()}>{t("添加文字")}</button><button type="button" onClick={() => setTextEntry(undefined)}>{t("取消")}</button></form>}
      {drawingError && <p className="research-diagram-error" role="alert">{localizeError(drawingError)}</p>}
    </>}
    <ResearchDiagramViewer source={expanded} title={previewTitle} imageLabel={block.title || previewTitle} testId={`research-diagram-preview-${componentId}`} onClose={() => setExpanded(undefined)} />
  </div>;
}
