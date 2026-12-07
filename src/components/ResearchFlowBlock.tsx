import { ArrowLeftRight, Columns2, Expand, Lock, LockOpen, Minimize2, Pencil, Plus, RotateCcw, Rows2, Settings2, Trash2, X } from "lucide-react";
import { useContext, useId, useLayoutEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { defaultCalloutAppearance, normalizeCalloutAppearance, type FrameAppearance } from "../domain/researchCallout.ts";
import {
  clampFlowPort, clampFlowSplitRatio, defaultFlowAppearance, fitFlowGroup, flowEdgeWithEndpoint, flowExpansionLayout, flowGroupChildSizes, flowGroupDefaultHeight, flowGroupHasColumns, flowGroupMinimumHeight, flowGroupRegionMinHeight, flowGroupRowShare, flowGroupStackWidth, flowLabelWidth, flowLayout, flowLimits, flowPorts, flowRouteShifts, flowSplitMin, flowSplitMax, flowStepExpansionLimit, flowStepMinShare, flowWireOffsetLimit, flowWireSegmentLimit,
  flowStepName, numberedFlowStepName, removeFlowStep, resizeFlowSplit, splitFlowStep, swapFlowSteps,
  type FlowDirection, type FlowEdgeEnd, type FlowEndpoint, type FlowLayout, type FlowPort, type FlowRegionSize, type FlowPortPositions, type FlowSplitPath, type FlowStepBounds, type ResearchFlowBlock as FlowBlock, type ResearchFlowEdge, type ResearchFlowStep,
} from "../domain/researchFlow.ts";
import { t } from "../i18n/locale.ts";
import { useLocale } from "../i18n/react.ts";
import { ResearchContentLibraryContext } from "../state/ResearchContentLibraryContext.ts";
import { AppearanceBorder, CalloutLabelColors, FrameAppearanceSettings, ResearchCalloutFrame } from "./ResearchCallout.tsx";
import ResearchTextBlock from "./ResearchTextBlock.tsx";
import ResearchStaticFlow from "./ResearchStaticFlow.tsx";
import { flowAnchor, flowWires, planFlowWireDrag, positionFlowWire, straightenFlowWire, type FlowPoint, type FlowRect } from "./researchFlowWires.ts";
import { cardAlignmentTargets, crossFlowAxis, flowAxisSpan, flowPortAlignment, flowPortAxis, flowPortTicks,
  nearestFlowSnap, type FlowAlignmentAxis, type FlowAlignmentGuide, type FlowSnapTarget } from "./researchFlowAlignment.ts";
import { useFormulaPopover } from "./useFormulaPopover.ts";
import "./ResearchFlowBlock.css";

type FlowPatch = Partial<Pick<FlowBlock, "title" | "layout" | "steps" | "edges" | "appearance" | "groupHeight" | "autoLayout" | "layoutLocked">>;
type PortGesture = { source: FlowEndpoint; x: number; y: number; pointerId: number; frame: Element; alongEdge?: boolean };
type PortPlacement = FlowEndpoint & ReturnType<typeof flowPortAlignment>;
type ChangeFlow = (edit: (current: FlowBlock) => FlowPatch | undefined) => void;
type ReconnectEnd = { edgeId: string; end: FlowEdgeEnd };
type ReconnectPreview = { moving: FlowPoint; target: FlowEndpoint | undefined };
type WirePosition = Pick<ResearchFlowEdge, "routeShift" | "routeShifts" | "labelOffset">;
type WireDrag = {
  node: Element;
  pointerId: number;
  start: FlowPoint;
  edgeId: string;
  update: (dx: number, dy: number) => WirePosition | undefined;
  patch?: WirePosition;
  moved: boolean;
};
const wireOffset = (value: number) => Math.max(-flowWireOffsetLimit, Math.min(flowWireOffsetLimit, Math.round(value)));
const wireSegmentLength = ({ start, end }: { start: FlowPoint; end: FlowPoint }) => Math.abs(end.x - start.x) + Math.abs(end.y - start.y);
const labelMovement: Partial<Record<string, [number, number]>> = {
  ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8],
};
const sides = { top: "上方连接点", right: "右侧连接点", bottom: "下方连接点", left: "左侧连接点" } as const;
const resizeLabels = { top: "调整上边框", right: "调整右边框", bottom: "调整下边框", left: "调整左边框" } as const;
const oppositeSide: Record<FlowPort, FlowPort> = { top: "bottom", right: "left", bottom: "top", left: "right" };
type FlowExpansions = ReturnType<typeof flowExpansionLayout>;
const cardMinimum = { width: 72, height: 52 };
const stepName = (step: ResearchFlowStep, index: number) => flowStepName(step, index, t("步骤"));

function FlowIcon({ label, children, onClick, disabled, pressed }: {
  label: string;
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
}) {
  return <button type="button" data-ui="icon-action" aria-label={label} title={label} disabled={disabled} aria-pressed={pressed} onClick={onClick}>{children}</button>;
}

function FlowWireLabel({ wire, readOnly, editing, relation, toggle, close, rename, resize, drag, move, straighten, reset, remove }: {
  wire: ReturnType<typeof flowWires>[number];
  readOnly: boolean;
  editing: boolean;
  relation: string;
  toggle: (byKeyboard: boolean) => void;
  close: () => void;
  rename: (label: string) => void;
  resize?: (width?: number) => void;
  drag?: ButtonHTMLAttributes<HTMLButtonElement>["onPointerDown"];
  move?: (dx: number, dy: number) => void;
  straighten?: () => void;
  reset?: () => void;
  remove?: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const { x, y } = wire.label;
  const { label, labelWidth } = wire.edge;
  const getAnchor = () => {
    const rect = trigger.current?.getBoundingClientRect();
    const left = rect ? rect.left + rect.width / 2 : x;
    return { left, right: rect?.right ?? left, top: rect ? rect.top : y, bottom: rect ? rect.bottom : y };
  };
  const dismiss = (restore?: boolean) => {
    close();
    if (restore) trigger.current?.focus({ preventScroll: true });
  };
  const style = { "--flow-label-x": x + "px", top: y, width: label ? labelWidth : undefined } as CSSProperties;
  if (readOnly) return label ? <span className="research-flow-edge-label" style={style} title={label}>{label}</span> : null;
  return <>
    <button ref={trigger} type="button" className="research-flow-edge-label" style={style} aria-haspopup="dialog"
      aria-label={t("编辑连线") + " · " + relation} title={t(drag ? "拖动调整标签位置" : "编辑连线")} aria-expanded={editing} data-draggable={!!drag || undefined}
      onPointerDown={drag} onClick={event => toggle(event.detail === 0)} onKeyDown={event => {
        const delta = labelMovement[event.key];
        if (!move || !delta) return;
        event.preventDefault();
        event.stopPropagation();
        move(...delta);
      }}>{label || <Pencil size={12} aria-hidden="true" />}</button>
    {editing && <FlowLinkEditor panel={panel} trigger={trigger} getAnchor={getAnchor}
      label={label} labelWidth={labelWidth} rename={rename} resize={resize} straighten={straighten} reset={reset} remove={remove} dismiss={dismiss}
      side={wire.points[0].x === wire.points.at(-1)?.x ? "right" : "bottom"} />}
  </>;
}

function FlowLinkEditor({ panel, trigger, getAnchor, label, labelWidth, rename, resize, straighten, reset, remove, dismiss, side }: {
  panel: React.RefObject<HTMLDivElement | null>;
  trigger: React.RefObject<HTMLButtonElement | null>;
  getAnchor: () => { left: number; right: number; top: number; bottom: number };
  label: string;
  labelWidth?: number;
  rename: (label: string) => void;
  resize?: (width?: number) => void;
  straighten?: () => void;
  reset?: () => void;
  remove?: () => void;
  dismiss: (restore?: boolean) => void;
  side: "right" | "bottom";
}) {
  const widthInput = useRef<HTMLInputElement>(null);
  const [widthDraft, setWidthDraft] = useState<string>();
  const commitWidth = () => {
    const input = widthInput.current;
    if (!input || widthDraft === undefined) return;
    if (!input.validity.badInput) {
      const width = input.value === "" ? undefined
        : Math.min(flowLabelWidth.max, Math.max(flowLabelWidth.min, Math.round(input.valueAsNumber)));
      resize?.(width);
    }
    setWidthDraft(undefined);
  };
  const finish = (restore?: boolean) => {
    commitWidth();
    dismiss(restore);
  };
  useFormulaPopover({ ref: panel, triggerRef: trigger, getAnchor, onCancel: finish, side });
  const finishOnEnter = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    finish(true);
  };
  return <div ref={panel} popover="manual" className="research-flow-link-editor" role="dialog" aria-label={t("编辑连线")}>
    <div className="research-flow-link-editor-row">
      <input aria-label={t("连线文字")} placeholder={t("连线文字")} value={label} maxLength={flowLimits.label}
        onChange={event => rename(event.target.value)} onKeyDown={finishOnEnter} />
      {remove && <FlowIcon label={t("删除连线")} onClick={remove}><Trash2 size={14} /></FlowIcon>}
      <FlowIcon label={t("收起连线编辑")} onClick={() => finish(true)}><X size={14} /></FlowIcon>
    </div>
    {resize && <div className="research-flow-link-editor-row">
      <label className="research-flow-link-editor-width">
        {t("标签宽度")}
        <input ref={widthInput} type="number" min={flowLabelWidth.min} max={flowLabelWidth.max} step={1}
          placeholder={t("自动宽度")} value={widthDraft ?? labelWidth ?? ""}
          onChange={event => setWidthDraft(event.target.value)} onBlur={commitWidth} onKeyDown={finishOnEnter} />
        <span aria-hidden="true">px</span>
      </label>
      {straighten && <FlowIcon label={t("消除多余折线")} onClick={() => {
        straighten();
        finish(true);
      }}><Minimize2 size={14} /></FlowIcon>}
      {reset && <FlowIcon label={t("恢复自动走线和标签位置")} onClick={reset}><RotateCcw size={14} /></FlowIcon>}
    </div>}
  </div>;
}

function FlowAppearanceControl({ appearance, change, numbering }: {
  appearance?: FrameAppearance;
  change: (value: FrameAppearance) => void;
  numbering?: { value?: string; change: (number?: string) => void };
}) {
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const isStep = !!numbering;
  const title = isStep ? t("步骤外观") : t("流程外观");
  const card = isStep ? normalizeCalloutAppearance(appearance) : undefined;
  const defaults = isStep ? defaultCalloutAppearance : defaultFlowAppearance;
  return <>
    <button type="button" data-ui="icon-action" aria-label={title} title={title} aria-expanded={!!trigger}
      onClick={event => setTrigger(trigger ? null : event.currentTarget)}><Settings2 size={15} /></button>
    {trigger && <FrameAppearanceSettings title={title} appearance={card ?? appearance ?? defaults} defaults={defaults}
      trigger={trigger} onChange={change} background={isStep ? "card" : "flow"}
      onClose={restore => { if (restore) trigger.focus({ preventScroll: true }); setTrigger(null); }}>
      {numbering && <label className="research-callout-title-field">
        <span>{t("步骤编号")}</span>
        <input type="text" key={numbering.value} defaultValue={numbering.value ?? ""} maxLength={flowLimits.stepNumber}
          spellCheck={false} onBlur={event => {
            const value = event.currentTarget.value.replace(/[\u2028\u2029]+/g, " ").trim();
            event.currentTarget.value = value;
            if (value !== (numbering.value ?? "")) numbering.change(value || undefined);
          }} onKeyDown={event => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229) event.currentTarget.blur();
          }} />
      </label>}
      {card && <CalloutLabelColors appearance={card} onChange={patch => change({ ...card, ...patch })} />}
    </FrameAppearanceSettings>}
  </>;
}

function FlowStepCard({ step, name, editable, layoutEditable, change, remove, swapHandle, swapState, fixed, autoLayout, ports, rectangles, showGuide, previewExpansion, review, publication }: {
  step: ResearchFlowStep;
  name: string;
  editable: boolean;
  layoutEditable: boolean;
  change: (patch: Partial<Pick<ResearchFlowStep, "title" | "number" | "text" | "appearance" | "bounds">>) => void;
  remove: () => void;
  swapHandle?: ButtonHTMLAttributes<HTMLButtonElement>;
  swapState?: "source" | "target";
  fixed: boolean;
  autoLayout: boolean;
  ports?: ReactNode;
  rectangles: ReadonlyMap<string, FlowRect>;
  showGuide: (guide?: FlowAlignmentGuide) => void;
  previewExpansion: (expansion: FlowStepBounds["expansion"]) => void;
  review?: ReactNode;
  publication: boolean;
}) {
  const card = useRef<HTMLElement>(null);
  const drag = useRef<{ side: FlowPort; pointerId: number; start: number; extent: number; bounds: FlowStepBounds;
    edge?: number; targets: FlowSnapTarget[] }>(null);
  const [draft, setDraft] = useState<FlowStepBounds>();
  const [activeSide, setActiveSide] = useState<FlowPort>();
  const [rejectedText, setRejectedText] = useState<string | null>(null);
  const bounds = autoLayout ? undefined : (layoutEditable ? draft : undefined) ?? step.bounds;
  const measure = (vertical: boolean) => {
    const element = card.current;
    const frame = element?.querySelector(":scope > .research-callout");
    if (!element || !frame) return;
    const rect = frame.getBoundingClientRect();
    const slot = element.getBoundingClientRect();
    const height = step.bounds || fixed ? parseFloat(getComputedStyle(element).gridTemplateRows) : rect.height;
    const extent = vertical ? height : slot.width;
    if (!Number.isFinite(extent) || extent <= 0 || height < 1) return;
    const bounds = step.bounds ?? { left: 0, right: 0, top: 0, bottom: 0, regionHeight: Math.min(height, flowLimits.position) };
    // A narrower column can constrain the rendered bounds. Start from the visible edge in that case.
    const [first, last] = vertical ? ["top", "bottom"] as const : ["left", "right"] as const;
    const offset = vertical ? rect.top - slot.top : rect.left - slot.left;
    const [before, after] = [bounds.expansion?.[first] ?? 0, bounds.expansion?.[last] ?? 0];
    const size = (vertical ? rect.height : rect.width) - before - after;
    const actualInset = (side: FlowPort, pixels: number) =>
      Math.abs(pixels - bounds[side] * extent) < 0.05 ? bounds[side] : Math.max(0, pixels / extent);
    return { extent, bounds: { ...bounds, [first]: actualInset(first, offset + before), [last]: actualInset(last, extent - offset - before - size) } };
  };
  const updateEdge = (start: FlowStepBounds, side: FlowPort, delta: number, extent: number) => {
    const vertical = side === "top" || side === "bottom";
    const available = 1 - start[oppositeSide[side]];
    const minimum = Math.min(available - start[side], Math.max(flowStepMinShare, (vertical ? cardMinimum.height : cardMinimum.width) / extent));
    const inward = side === "top" || side === "left" ? delta : -delta;
    const raw = start[side] * extent - (start.expansion?.[side] ?? 0) + inward;
    const expansion = { ...start.expansion };
    delete expansion[side];
    const growth = Math.min(flowStepExpansionLimit, Math.round(-raw));
    if (growth > 0) expansion[side] = growth;
    return { ...start, [side]: Math.max(0, Math.min(available - minimum, raw / extent)),
      expansion: flowPorts.some(edge => expansion[edge]) ? expansion : undefined };
  };
  const commit = (next: FlowStepBounds) => change({ bounds: flowPorts.some(side => next[side] > 0 || next.expansion?.[side]) ? next : undefined });
  const changedEdge = (next: FlowStepBounds, previous: FlowStepBounds, side: FlowPort) =>
    next[side] !== previous[side] || next.expansion?.[side] !== previous.expansion?.[side];
  const cancel = () => { drag.current = null; setDraft(undefined); setActiveSide(undefined); previewExpansion(undefined); showGuide(); };
  const resizeBorder = (side: FlowPort) => {
    const vertical = side === "top" || side === "bottom";
    const coordinate = (event: PointerEvent) => vertical ? event.clientY : event.clientX;
    const label = t(resizeLabels[side]);
    const reset = () => {
      if (!step.bounds?.[side] && !step.bounds?.expansion?.[side]) return;
      const expansion = { ...step.bounds.expansion };
      delete expansion[side];
      commit({ ...step.bounds, [side]: 0, expansion: flowPorts.some(edge => expansion[edge]) ? expansion : undefined });
    };
    const resolve = (session: NonNullable<typeof drag.current>, delta: number) => {
      const move = (pixels: number) => updateEdge(session.bounds, side, pixels, session.extent);
      const next = move(delta);
      const { edge, targets } = session;
      if (edge === undefined || Math.abs(delta) < 2 || next.expansion?.[side] || session.bounds.expansion?.[side]) return { next };
      const direction = side === "top" || side === "left" ? 1 : -1;
      const movedTo = (bounds: FlowStepBounds) => edge + direction * (bounds[side] - session.bounds[side]) * session.extent;
      const snap = nearestFlowSnap(movedTo(next), targets, at => Math.abs(movedTo(move(at - edge)) - at) < 0.1);
      return snap ? { next: move(snap.at - edge), guide: snap.guide } : { next };
    };
    return <div key={side} className="research-flow-card-edge" data-flow-resize={side} data-dragging={activeSide === side || undefined}
      role="separator" tabIndex={0} aria-label={name + " · " + label} title={label}
      aria-orientation={vertical ? "horizontal" : "vertical"} aria-valuenow={Math.round((bounds?.[side] ?? 0) * 100)}
      onDoubleClick={reset}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0 || drag.current) return;
        const start = measure(vertical);
        if (!start) return;
        const rect = rectangles.get(step.id);
        drag.current = { side, pointerId: event.pointerId, start: coordinate(event), ...start,
          edge: rect?.[side], targets: rect ? cardAlignmentTargets(rect, side, rectangles, step.id) : [] };
        setActiveSide(side);
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        const session = drag.current;
        if (session?.side !== side || session.pointerId !== event.pointerId) return;
        const { next, guide } = resolve(session, coordinate(event) - session.start);
        setDraft(changedEdge(next, session.bounds, side) ? next : undefined);
        if (next.expansion?.[side] !== session.bounds.expansion?.[side] || session.bounds.expansion?.[side]) {
          previewExpansion(next.expansion ?? {});
        }
        showGuide(guide);
      }}
      onPointerUp={event => {
        const session = drag.current;
        if (session?.side !== side || session.pointerId !== event.pointerId) return;
        const delta = coordinate(event) - session.start;
        const { next } = resolve(session, delta);
        if (Math.abs(delta) >= 2 && changedEdge(next, session.bounds, side)) commit(next);
        cancel();
      }}
      onLostPointerCapture={() => { if (drag.current?.side === side) cancel(); }}
      onKeyDown={event => {
        if (event.key === "Escape" && drag.current) {
          event.preventDefault();
          event.stopPropagation();
          const { pointerId } = drag.current;
          cancel();
          if (event.currentTarget.hasPointerCapture(pointerId)) event.currentTarget.releasePointerCapture(pointerId);
          return;
        }
        const [less, more] = vertical ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
        if (![less, more, "Home"].includes(event.key) || drag.current) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === "Home") { reset(); return; }
        const start = measure(vertical);
        if (!start) return;
        const next = updateEdge(start.bounds, side, (event.key === less ? -1 : 1) * (event.shiftKey ? 24 : 6), start.extent);
        if (changedEdge(next, start.bounds, side)) commit(next);
      }} />;
  };
  const geometry = bounds && { "--flow-region-height": `${bounds.regionHeight}px`,
    "--flow-card-min-width": `${cardMinimum.width}px`, "--flow-card-min-height": `${cardMinimum.height}px`,
    "--flow-card-top": `${bounds.top * 100}%`, "--flow-card-right": `${bounds.right * 100}%`,
    "--flow-card-bottom": `${bounds.bottom * 100}%`, "--flow-card-left": `${bounds.left * 100}%`,
    ...Object.fromEntries(flowPorts.map(side => ["--flow-grow-" + side, `${bounds.expansion?.[side] ?? 0}px`])) } as CSSProperties;
  const title = editable
    ? <input className="research-flow-step-title" aria-label={t("步骤名称")} placeholder={name}
      maxLength={flowLimits.title} value={step.title} onChange={event => change({ title: event.target.value })} />
    : name;
  return <article ref={card} tabIndex={-1} className="research-flow-step" aria-label={numberedFlowStepName(step, name)} data-flow-step={step.id} data-swap={swapState}
    data-card-sized={!!bounds || undefined} data-card-expanded={!!bounds?.expansion || undefined}
    data-review-flow-step-id={review == null ? undefined : step.id} style={geometry}>
    <ResearchCalloutFrame appearance={step.appearance ?? defaultCalloutAppearance}
      overlays={<>{layoutEditable && !autoLayout && flowPorts.map(resizeBorder)}{ports}</>} label={step.number
      ? <span className="research-flow-numbered-title"><span className="research-flow-step-number" title={step.number}>{step.number}</span>
        {editable ? title : <span>{title}</span>}</span>
      : title}>
      <div className="research-flow-body"><div className="research-flow-body-scroll"
        role={(bounds || fixed) && !autoLayout && !editable ? "region" : undefined}
        aria-label={(bounds || fixed) && !autoLayout && !editable ? t("步骤正文") : undefined}
        tabIndex={(bounds || fixed) && !autoLayout && !editable ? 0 : undefined}>
        {review ?? <ResearchTextBlock kind="callout" markdownParagraphs value={rejectedText ?? step.text} label={t("步骤正文")} readOnly={!editable}
          placeholder={t("填写步骤说明…")} onChange={text => {
            if (text.length > flowLimits.text) {
              setRejectedText(text);
              return false;
            }
            setRejectedText(null);
            change({ text });
          }} onComplete={() => {}} />}
        {rejectedText !== null && <small role="alert">{t("步骤正文超过 24,000 字符，请缩短后再保存。")}</small>}
      </div></div>
    </ResearchCalloutFrame>
    {!publication && <div className="research-flow-step-tools" aria-hidden={!editable || undefined}>
      {editable && <>
        <FlowAppearanceControl appearance={step.appearance} numbering={{ value: step.number, change: number => change({ number }) }}
          change={value => change({ appearance: normalizeCalloutAppearance(value) })} />
        {swapHandle && <button type="button" data-ui="icon-action" className="research-flow-swap-handle"
          aria-label={t("交换步骤位置")} title={t("按住并拖到另一张卡片")} {...swapHandle}><ArrowLeftRight size={14} /></button>}
        {layoutEditable && <FlowIcon label={t("删除步骤")} onClick={remove}><Trash2 size={14} /></FlowIcon>}
      </>}
    </div>}
  </article>;
}

type FlowBranchProps = {
  layout: FlowLayout;
  renderCard: (stepId: string, size?: FlowRegionSize) => ReactNode;
  onResize?: (path: FlowSplitPath, ratio?: number, startingHeight?: number) => void;
  showGuide: (guide?: FlowAlignmentGuide) => void;
  path?: FlowSplitPath;
  size?: FlowRegionSize;
  autoLayout?: boolean;
  expansion?: FlowExpansions;
};

function constrainFlowRatio(raw: number, initial: number, fits: (ratio: number) => boolean): number {
  const target = clampFlowSplitRatio(raw);
  if (fits(target)) return target;
  let inside = clampFlowSplitRatio(initial), outside = target;
  if (!fits(inside)) return inside;
  for (let index = 0; index < 10; index++) {
    const middle = clampFlowSplitRatio((inside + outside) / 2);
    if (fits(middle)) inside = middle;
    else outside = middle;
  }
  return inside;
}

function FlowBranch({ layout, ...props }: FlowBranchProps) {
  if ("stepId" in layout) return props.renderCard(layout.stepId, props.size);
  return <FlowSplitBranch {...props} layout={layout} path={props.path ?? []} />;
}

function FlowSplitBranch({ layout, renderCard, onResize, showGuide, path, size, autoLayout, expansion }:
  FlowBranchProps & { layout: Extract<FlowLayout, { direction: FlowDirection }>; path: FlowSplitPath }) {
  const grid = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointerId: number; start: number; first: number; total: number; center: number; targets: FlowSnapTarget[];
    groupHeight?: number }>(null);
  const [draft, setDraft] = useState<{ ratio: number; rowHeight?: number }>();
  const columns = size ? flowGroupHasColumns(layout.direction, size.width, size.stackColumns) : layout.direction === "columns";
  const stacked = !!size && layout.direction === "columns" && !columns;
  const axis = columns ? "x" : "y";
  const ratio = draft?.ratio ?? layout.ratio;
  const preferredShare = autoLayout ? 0.5 : ratio ?? 0.5;
  const share = size ? flowGroupRowShare(layout, size, preferredShare) : preferredShare;
  const rowHeight = columns || size || autoLayout ? undefined : draft?.rowHeight ?? layout.rowHeight;
  const childSizes = size ? flowGroupChildSizes(layout.direction, size, share) : undefined;
  const fits = (ratio: number) => {
    if (ratio < flowSplitMin || ratio > flowSplitMax) return false;
    if (!size) return true;
    if (columns && Math.min(ratio, 1 - ratio) * size.width < 104) return false;
    if (!columns) return Math.abs(flowGroupRowShare(layout, size, ratio) - ratio) * size.height <= 0.5;
    return flowGroupMinimumHeight({ ...layout, ratio }, size.width, size.stackColumns, false) <= size.height + 0.5;
  };
  const constrainedRatio = (raw: number, initial: number) => constrainFlowRatio(raw, initial, fits);
  const dividerOffset = expansion?.dividers.get(path.map(side => side === "first" ? "0" : "1").join(""));
  const label = columns ? t("调整左右分块大小") : t("调整上下分块大小");
  const trackSizes = () => {
    if (!grid.current) return;
    const style = getComputedStyle(grid.current);
    const [first, second] = (columns ? style.gridTemplateColumns : style.gridTemplateRows).split(" ").map(parseFloat);
    if (!Number.isFinite(first) || !Number.isFinite(second) || first + second <= 0) return;
    return { first, total: first + second };
  };
  const coordinate = (event: PointerEvent) => columns ? event.clientX : event.clientY;
  const splitGeometry = (divider: HTMLElement) => {
    const area = divider.closest(".research-flow-layout");
    const bounds = area?.getBoundingClientRect();
    if (!area || !bounds) return;
    const rect = (element: HTMLElement) => {
      const box = element.getBoundingClientRect();
      const at = columns ? box.left - bounds.left + box.width / 2 : box.top - bounds.top + box.height / 2;
      const from = columns ? box.top - bounds.top : box.left - bounds.left;
      return { at, from, to: from + (columns ? box.height : box.width) };
    };
    const moving = rect(divider);
    const targets: FlowSnapTarget[] = [];
    for (const peer of area.querySelectorAll<HTMLElement>(".research-flow-divider")) {
      if (peer === divider || peer.getAttribute("aria-orientation") !== divider.getAttribute("aria-orientation") ||
          grid.current?.contains(peer) || (grid.current && peer.parentElement?.contains(grid.current)) ||
          peer.closest(".research-flow-layout") !== area || !peer.getClientRects().length) continue;
      const { at, from, to } = rect(peer);
      targets.push({ at, guide: { kind: "split", axis, at, from: Math.min(from, moving.from), to: Math.max(to, moving.to) } });
    }
    return { moving, targets };
  };
  const nextRatio = (event: PointerEvent, session: NonNullable<typeof drag.current>) => {
    const ratioAt = (at: number) => (session.first + at - session.center) / session.total;
    const at = session.center + coordinate(event) - session.start;
    const snap = nearestFlowSnap(at, session.targets, at => fits(ratioAt(at)));
    return { ratio: constrainedRatio(ratioAt(snap?.at ?? at), session.first / session.total), guide: snap?.guide };
  };
  const cancel = () => { drag.current = null; setDraft(undefined); showGuide(); };

  return <div className="research-flow-branch">
    <div ref={grid} className="research-flow-split" data-direction={columns ? "columns" : "rows"} data-sized={ratio !== undefined && rowHeight === undefined || undefined}
      style={{ "--flow-first": share * 100 + "fr", "--flow-second": (1 - share) * 100 + "fr" } as React.CSSProperties}>
      <div className="research-flow-slot" style={{ minHeight: rowHeight === undefined ? undefined : rowHeight * share }}><FlowBranch layout={layout.first} size={childSizes?.[0]} autoLayout={autoLayout} expansion={expansion} renderCard={renderCard} onResize={onResize} showGuide={showGuide} path={[...path, "first"]} /></div>
      <div className="research-flow-slot" style={{ minHeight: rowHeight === undefined ? undefined : rowHeight * (1 - share) }}><FlowBranch layout={layout.second} size={childSizes?.[1]} autoLayout={autoLayout} expansion={expansion} renderCard={renderCard} onResize={onResize} showGuide={showGuide} path={[...path, "second"]} /></div>
      {onResize && !stacked && <div className="research-flow-divider"
        style={dividerOffset && { translate: `${dividerOffset.x}px ${dividerOffset.y}px` }} role="separator" tabIndex={0} aria-label={label} title={label}
        aria-orientation={columns ? "vertical" : "horizontal"} aria-valuemin={flowSplitMin * 100} aria-valuemax={flowSplitMax * 100}
        aria-valuenow={Math.round(share * 100)} data-dragging={draft !== undefined || undefined}
        onDoubleClick={() => {
          if (!size) onResize(path);
          else onResize(path, constrainedRatio(0.5, share));
        }}
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0) return;
          const tracks = trackSizes();
          const geometry = splitGeometry(event.currentTarget);
          if (!tracks || !geometry) return;
          const { moving, targets } = geometry;
          const at = moving.at + tracks.total / 2 - tracks.first;
          const equal: FlowSnapTarget = { at, guide: { kind: "equal-split", axis, ...moving, at } };
          drag.current = { pointerId: event.pointerId, start: coordinate(event), center: moving.at, ...tracks, targets: [equal, ...targets],
            groupHeight: event.currentTarget.closest(".research-flow-group")?.getBoundingClientRect().height };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={event => {
          const session = drag.current;
          if (session?.pointerId !== event.pointerId) return;
          const next = Math.abs(coordinate(event) - session.start) >= 3 ? nextRatio(event, session) : undefined;
          setDraft(next && { ratio: next.ratio, rowHeight: columns ? undefined : session.total });
          showGuide(next?.guide);
        }}
        onPointerUp={event => {
          const session = drag.current;
          if (session?.pointerId !== event.pointerId) return;
          if (Math.abs(coordinate(event) - session.start) >= 3) onResize(path, nextRatio(event, session).ratio, session.groupHeight);
          cancel();
        }}
        onLostPointerCapture={cancel}
        onKeyDown={event => {
          if (event.key === "Escape" && drag.current) {
            event.preventDefault();
            event.stopPropagation();
            const pointerId = drag.current.pointerId;
            cancel();
            if (event.currentTarget.hasPointerCapture(pointerId)) event.currentTarget.releasePointerCapture(pointerId);
            return;
          }
          const [less, more] = columns ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
          if (drag.current || ![less, more, "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          event.stopPropagation();
          const tracks = trackSizes();
          const current = tracks ? tracks.first / tracks.total : share;
          const next = event.key === "Home" ? flowSplitMin : event.key === "End" ? flowSplitMax
            : clampFlowSplitRatio(current + (event.key === less ? -0.05 : 0.05));
          onResize(path, constrainedRatio(next, current));
        }} />}
    </div>
  </div>;
}

function findFlowRegion(layout: FlowLayout | null, id: string, size: FlowRegionSize): FlowRegionSize | undefined {
  if (!layout) return;
  if ("stepId" in layout) return layout.stepId === id ? size : undefined;
  const [first, second] = flowGroupChildSizes(layout.direction, size, flowGroupRowShare(layout, size, layout.ratio ?? 0.5));
  return findFlowRegion(layout.first, id, first) ?? findFlowRegion(layout.second, id, second);
}

function FlowGroupResize({ group, minimum, height, preview, save }: {
  group: React.RefObject<HTMLDivElement | null>;
  minimum: number;
  height?: number;
  preview: (height?: number) => void;
  save: (height: number) => void;
}) {
  const drag = useRef<{ id: number; start: number; height: number }>(null);
  const [active, setActive] = useState(false);
  const limit = (height: number) => Math.max(minimum, Math.min(flowLimits.position, Math.round(height)));
  const cancel = () => { drag.current = null; setActive(false); preview(); };
  const label = t("调整流程组高度");
  return <div className="research-flow-group-resize" role="separator" tabIndex={0} aria-orientation="horizontal"
    aria-label={label} title={label} aria-valuenow={height} aria-valuemin={minimum} aria-valuemax={flowLimits.position}
    data-dragging={active || undefined} onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0 || drag.current || !group.current) return;
      drag.current = { id: event.pointerId, start: event.clientY, height: group.current.getBoundingClientRect().height };
      setActive(true);
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      const session = drag.current;
      if (session?.id !== event.pointerId) return;
      const delta = event.clientY - session.start;
      preview(Math.abs(delta) >= 3 ? limit(session.height + delta) : undefined);
    }}
    onPointerUp={event => {
      const session = drag.current;
      if (session?.id !== event.pointerId) return;
      const delta = event.clientY - session.start;
      if (Math.abs(delta) >= 3) save(limit(session.height + delta));
      cancel();
    }}
    onLostPointerCapture={cancel}
    onKeyDown={event => {
      if (event.key === "Escape" && drag.current) {
        event.preventDefault();
        event.stopPropagation();
        const { id } = drag.current;
        cancel();
        if (event.currentTarget.hasPointerCapture(id)) event.currentTarget.releasePointerCapture(id);
        return;
      }
      if (!group.current || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
      event.preventDefault();
      event.stopPropagation();
      const step = event.shiftKey ? 48 : 12;
      save(limit(group.current.getBoundingClientRect().height + (event.key === "ArrowDown" ? step : -step)));
    }} />;
}

function useFlowRectangles(root: React.RefObject<HTMLDivElement | null>, group: React.RefObject<HTMLDivElement | null>, layout: FlowLayout | null, visualChange: unknown) {
  const [geometry, setGeometry] = useState<{ rectangles: ReadonlyMap<string, FlowRect>; width: number; height: number; groupWidth: number }>(
    () => ({ rectangles: new Map(), width: 0, height: 0, groupWidth: 640 }),
  );
  useLayoutEffect(() => {
    const area = root.current;
    if (!area) return;
    const cards = [...area.querySelectorAll<HTMLElement>("[data-flow-step]")];
    const measure = () => {
      const base = area.getBoundingClientRect();
      const next = new Map<string, FlowRect>();
      for (const card of cards) {
        const frame = card.querySelector(":scope > .research-callout");
        if (!frame || !card.dataset.flowStep) continue;
        const rect = frame.getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        next.set(card.dataset.flowStep, {
          left: rect.left - base.left, right: rect.right - base.left, top: rect.top - base.top, bottom: rect.bottom - base.top,
        });
      }
      const groupWidth = group.current?.getBoundingClientRect().width || 640;
      setGeometry(previous => base.width === previous.width && base.height === previous.height && groupWidth === previous.groupWidth &&
        previous.rectangles.size === next.size && [...next].every(([id, rect]) => {
          const old = previous.rectangles.get(id);
          return old && rect.left === old.left && rect.right === old.right && rect.top === old.top && rect.bottom === old.bottom;
        }) ? previous : { rectangles: next, width: base.width, height: base.height, groupWidth });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    for (const card of cards) {
      observer.observe(card);
      const frame = card.querySelector(":scope > .research-callout");
      if (frame) observer.observe(frame);
    }
    measure();
    return () => observer.disconnect();
  }, [root, group, layout, visualChange]);
  return geometry;
}

function alignmentLine(axis: FlowAlignmentAxis, at: number, from: number, to: number) {
  return axis === "x" ? { x1: at, x2: at, y1: from, y2: to } : { x1: from, x2: to, y1: at, y2: at };
}

function FlowAlignment({ guide, movingPort, rectangles }: {
  guide?: FlowAlignmentGuide;
  movingPort: PortPlacement | null;
  rectangles: ReadonlyMap<string, FlowRect>;
}) {
  const frame = movingPort && rectangles.get(movingPort.stepId);
  if (!guide && !frame) return null;
  const caption = guide?.kind === "equal-width" ? t("等宽") : guide?.kind === "equal-height" ? t("等高")
    : guide?.kind === "equal-split" ? "50 / 50" : undefined;
  const sizeMatch = guide?.kind === "equal-width" || guide?.kind === "equal-height";
  const axis = guide?.axis ?? "x";
  const middle = guide ? (guide.from + guide.to) / 2 : 0;
  const portAxis = movingPort ? flowPortAxis(movingPort.port) : "x";
  return <svg className="research-flow-alignment" aria-hidden="true">
    {guide && <g data-flow-alignment={guide.kind}>
      {guide.cards?.map(id => {
        const rect = rectangles.get(id);
        if (!rect) return null;
        const [start, end] = flowAxisSpan(rect, axis);
        const [from, to] = flowAxisSpan(rect, crossFlowAxis(axis));
        const center = (from + to) / 2;
        return <g key={id}>
          <rect className="research-flow-alignment-card" x={rect.left} y={rect.top} width={rect.right - rect.left} height={rect.bottom - rect.top} />
          {sizeMatch && <line {...alignmentLine(crossFlowAxis(axis), center, start, end)} />}
        </g>;
      })}
      {!sizeMatch && guide.kind !== "port-tick" && <line {...alignmentLine(axis, guide.at, guide.from, guide.to)} />}
      {caption && <text x={axis === "x" ? guide.at : middle} y={axis === "x" ? middle : guide.at}
        dy={axis === "y" ? "-0.5em" : "0.35em"}>{caption}</text>}
    </g>}
    {movingPort && frame && flowPortTicks.map(tick => {
      const [start, end] = flowAxisSpan(frame, portAxis);
      return <line key={tick} data-flow-port-tick={tick} data-active={movingPort.tick === tick || undefined}
        {...alignmentLine(portAxis, start + (end - start) * tick, frame[movingPort.port] - 7, frame[movingPort.port] + 7)} />;
    })}
  </svg>;
}

function FlowWireArrow({ start, end }: { start: FlowPoint; end: FlowPoint }) {
  const x = Math.sign(end.x - start.x);
  const y = Math.sign(end.y - start.y);
  const baseX = end.x - x * 9;
  const baseY = end.y - y * 9;
  return <polygon className="research-flow-wire-arrow" fill="currentColor"
    points={`${end.x},${end.y} ${baseX + y * 4.5},${baseY - x * 4.5} ${baseX - y * 4.5},${baseY + x * 4.5}`} />;
}

function FlowDocument({ block, readOnly, change, renderStepReview, publication }: {
  block: FlowBlock;
  readOnly: boolean;
  change: ChangeFlow;
  renderStepReview?: (step: ResearchFlowStep) => ReactNode;
  publication: boolean;
}) {
  const routeId = useId();
  const area = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const growthAtLeft = useRef(0);
  const group = useRef<HTMLDivElement>(null);
  const [heightPreview, setHeightPreview] = useState<number>();
  const [arranging, setArranging] = useState(false);
  const [selectedRegion, setSelectedRegion] = useState<string>();
  const titleInput = useRef<HTMLInputElement>(null);
  const [activeEdge, setActiveEdge] = useState<string>();
  const [editingEdge, setEditingEdge] = useState<string>();
  const [reconnect, setReconnect] = useState<ReconnectEnd>();
  const [reconnectPreview, setReconnectPreview] = useState<ReconnectPreview>();
  const reconnectDrag = useRef<{ pointerId: number; x: number; y: number }>(null);
  const [source, setSource] = useState<FlowEndpoint | null>(null);
  const [swapping, setSwapping] = useState<string>();
  const [swapTarget, setSwapTarget] = useState<string>();
  const swapDrag = useRef<{ id: string; pointerId: number; startX: number; startY: number; x: number; y: number }>(null);
  const [pointer, setPointer] = useState<{ source: FlowEndpoint; current: FlowPoint } | null>(null);
  const gesture = useRef<PortGesture | null>(null);
  const [movingPort, setMovingPort] = useState<PortPlacement | null>(null);
  const [alignmentGuide, showGuide] = useState<FlowAlignmentGuide>();
  const structure = useMemo(() => flowLayout(block), [block]);
  const [expansionPreview, setExpansionPreview] = useState<{ id: string; sides: NonNullable<FlowStepBounds["expansion"]> }>();
  const { rectangles, width, height, groupWidth } = useFlowRectangles(area, group, structure, expansionPreview);
  const stackColumns = !publication && width > 0 && groupWidth + 44 <= flowGroupStackWidth;
  // The layout helpers use width for responsive column folding. Export keeps authored splits.
  const layoutWidth = publication ? Number.POSITIVE_INFINITY : groupWidth;
  const minimumHeight = flowGroupMinimumHeight(structure, layoutWidth, stackColumns, false);
  const layoutEditable = !readOnly && !block.layoutLocked;
  const autoLayout = arranging || block.autoLayout === true;
  const requestedHeight = heightPreview ?? block.groupHeight;
  const renderedHeight = autoLayout || requestedHeight === undefined ? undefined : Math.max(minimumHeight, requestedHeight);
  const groupSize = renderedHeight === undefined ? undefined : { width: layoutWidth, height: renderedHeight, stackColumns };
  const expansion = useMemo(() => {
    const byStep = new Map<string, NonNullable<FlowStepBounds["expansion"]>>();
    if (!autoLayout) for (const step of block.steps) {
      const sides = expansionPreview?.id === step.id ? expansionPreview.sides : step.bounds?.expansion;
      if (sides && Object.keys(sides).length) byStep.set(step.id, sides);
    }
    return flowExpansionLayout(structure, { width: layoutWidth, height: 0, stackColumns }, byStep);
  }, [autoLayout, block.steps, expansionPreview, layoutWidth, stackColumns, structure]);
  useLayoutEffect(() => {
    const previous = growthAtLeft.current;
    growthAtLeft.current = expansion.extra.left;
    if (expansionPreview && scroll.current && previous !== expansion.extra.left) {
      scroll.current.scrollLeft += expansion.extra.left - previous;
    }
  }, [expansion.extra.left, expansionPreview]);
  useLayoutEffect(() => {
    if (!autoLayout || !layoutEditable || !structure || !width) return;
    const frame = requestAnimationFrame(() => {
      const root = group.current;
      if (!root?.getClientRects().length) return;
      const heights = new Map<string, number>();
      const frameHeights = new Map<string, number>();
      for (const card of root.querySelectorAll<HTMLElement>("[data-flow-step]")) {
        const id = card.dataset.flowStep;
        if (!id || card.closest(".research-flow-group") !== root) continue;
        const region = card.parentElement?.getBoundingClientRect();
        const frame = card.querySelector(":scope > .research-callout")?.getBoundingClientRect();
        if (region?.height && frame?.height) {
          heights.set(id, Math.ceil(region.height) + 1);
          frameHeights.set(id, frame.height);
        }
      }
      change(current => {
        const layout = flowLayout(current);
        if (!layout || current.steps.some(step => !heights.has(step.id))) return;
        const fitted = fitFlowGroup(layout, heights, groupWidth, stackColumns);
        const tree = flowLayout({ ...current, layout: fitted.layout });
        const size = { width: groupWidth, height: fitted.groupHeight, stackColumns };
        const steps = current.steps.map(step => {
          const region = findFlowRegion(tree, step.id, size);
          const extra = (region?.height ?? 0) - heights.get(step.id)!;
          if (extra <= 1) return step.bounds ? { ...step, bounds: undefined } : step;
          // Keep short cards at their natural height inside taller neighboring partitions.
          const extent = frameHeights.get(step.id)! + extra;
          const bounds = { left: 0, right: 0, top: 0, bottom: Math.min(1 - flowStepMinShare, extra / extent),
            regionHeight: Math.ceil(extent) };
          return { ...step, bounds };
        });
        return { ...fitted, autoLayout: undefined, steps };
      });
      setArranging(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [autoLayout, change, groupWidth, layoutEditable, stackColumns, structure, width]);
  const selection = selectedRegion && block.steps.some(step => step.id === selectedRegion) ? selectedRegion : undefined;
  const selectedSize = selection && groupSize ? findFlowRegion(structure, selection, groupSize) : undefined;
  const canSplitRegion = (direction: FlowDirection) => layoutEditable && !!selection && block.steps.length < flowLimits.steps &&
    (!selectedSize || flowGroupHasColumns(direction, selectedSize.width, selectedSize.stackColumns) ||
      selectedSize.height >= 2 * flowGroupRegionMinHeight - 0.1);

  const resizeRegion = (path: FlowSplitPath, ratio = 0.5, startingHeight?: number) => {
    const visibleHeight = Math.round(startingHeight ?? group.current?.getBoundingClientRect().height ?? flowGroupDefaultHeight);
    change(current => {
      if (current.groupHeight !== undefined) {
        const next = resizeFlowSplit(current, path, ratio);
        return next === current ? undefined : { layout: next.layout };
      }
      // Adopt the old flow's on-screen height before editing its partition proportions.
      const layout = flowLayout(current);
      const groupHeight = Math.min(flowLimits.position,
        Math.max(visibleHeight, flowGroupMinimumHeight(layout, groupWidth, stackColumns)));
      let branch = layout;
      for (const side of path) branch = branch && "direction" in branch ? branch[side] : null;
      const initial = branch && "direction" in branch ? branch.ratio ?? 0.5 : 0.5;
      const fits = (value: number) => flowGroupMinimumHeight(
        flowLayout(resizeFlowSplit(current, path, value)), groupWidth, stackColumns) <= groupHeight;
      const next = resizeFlowSplit(current, path, constrainFlowRatio(ratio, initial, fits));
      return { layout: next.layout, groupHeight };
    });
  };

  const splitRegion = (direction: FlowDirection) => {
    if (!selection || !canSplitRegion(direction)) return;
    const id = crypto.randomUUID();
    const currentHeight = group.current?.getBoundingClientRect().height ?? 0;
    change(current => {
      const next = splitFlowStep(current, selection, direction, id);
      if (next === current) return;
      const groupHeight = current.groupHeight ?? Math.min(flowLimits.position, Math.max(flowGroupDefaultHeight, Math.round(currentHeight),
        flowGroupMinimumHeight(flowLayout(next), groupWidth, stackColumns)));
      return { steps: next.steps, layout: next.layout, groupHeight };
    });
  };
  const wireDrag = useRef<WireDrag>(null);
  const suppressWireClick = useRef(false);
  const [wirePreview, setWirePreview] = useState<{ edgeId: string; patch: WirePosition }>();
  const portPositions = useMemo(() => {
    const positions = new Map<string, FlowPortPositions>();
    for (const step of block.steps) if (step.ports) positions.set(step.id, step.ports);
    if (movingPort) positions.set(movingPort.stepId, { ...positions.get(movingPort.stepId), [movingPort.port]: movingPort.position });
    return positions;
  }, [block.steps, movingPort]);
  const savedWires = useMemo(() => flowWires(block.edges, rectangles, portPositions, width), [block.edges, rectangles, portPositions, width]);
  const wires = wirePreview ? savedWires.map(wire => wire.edge.id === wirePreview.edgeId
    ? positionFlowWire(wire.base, { ...wire.edge, ...wirePreview.patch }) : wire) : savedWires;
  const [labelSpace, setLabelSpace] = useState({ top: 0, bottom: 0 });
  useLayoutEffect(() => {
    if (!publication || !area.current) return;
    const drawing = area.current;
    const labels = [...drawing.querySelectorAll<HTMLElement>(".research-flow-edge-label")];
    const measure = () => {
      let top = 0, bottom = 0;
      for (const label of labels) {
        const half = Math.ceil(label.offsetHeight / 2) + 2;
        top = Math.max(top, half - label.offsetTop);
        bottom = Math.max(bottom, label.offsetTop + half - drawing.clientHeight);
      }
      setLabelSpace(previous => previous.top === top && previous.bottom === bottom ? previous : { top, bottom });
    };
    const observer = new ResizeObserver(measure);
    labels.forEach(label => observer.observe(label));
    measure();
    return () => observer.disconnect();
  }, [publication, savedWires]);
  // Reserve space around the drawing without changing the card coordinates used by the router.
  let topSpace = labelSpace.top, bottomSpace = labelSpace.bottom;
  for (const { edge, points, label } of wires) {
    if (!publication && !flowRouteShifts(edge).length && !edge.labelOffset) continue;
    topSpace = Math.max(topSpace, 18 - Math.min(...points.map(point => point.y), label.y));
    bottomSpace = Math.max(bottomSpace, Math.max(...points.map(point => point.y), label.y) + 18 - height);
  }

  const updateWire = (id: string, patch: Partial<Pick<ResearchFlowEdge, "label" | "labelWidth">> & WirePosition) => change(current => {
    const edge = current.edges.find(item => item.id === id);
    if (!edge || Object.entries(patch).every(([key, value]) => edge[key as keyof typeof patch] === value)) return;
    return { edges: current.edges.map(item => item === edge ? { ...item, ...patch } : item) };
  });

  const saveWirePosition = (wire: ReturnType<typeof positionFlowWire>, patch: WirePosition) => {
    if (patch.routeShifts?.length) {
      const next = positionFlowWire(wire.base, { ...wire.edge, ...patch });
      const original = wire.base.points;
      // A route dragged back to its automatic shape should follow future layout changes directly.
      if (next.appliedShifts === patch.routeShifts.length && next.points.length === original.length &&
          next.points.every((point, index) => point.x === original[index].x && point.y === original[index].y)) {
        patch = { ...patch, routeShift: undefined, routeShifts: undefined };
      }
    }
    updateWire(wire.edge.id, patch);
  };

  const cancelWireDrag = () => {
    const drag = wireDrag.current;
    if (!drag) return;
    wireDrag.current = null;
    setWirePreview(undefined);
    if (drag.node.hasPointerCapture(drag.pointerId)) drag.node.releasePointerCapture(drag.pointerId);
  };

  const toggleLayoutLock = () => {
    cancelWireDrag();
    reconnectDrag.current = null;
    gesture.current = null;
    swapDrag.current = null;
    setReconnect(undefined);
    setReconnectPreview(undefined);
    setSource(null);
    setPointer(null);
    setMovingPort(null);
    setSwapping(undefined);
    setSwapTarget(undefined);
    setSelectedRegion(undefined);
    setEditingEdge(undefined);
    setActiveEdge(undefined);
    setExpansionPreview(undefined);
    setHeightPreview(undefined);
    showGuide(undefined);
    change(current => ({ layoutLocked: current.layoutLocked ? undefined : true }));
  };

  const startWireDrag = (event: PointerEvent<Element>, edgeId: string, node: Element, update: WireDrag["update"]) => {
    if (!layoutEditable || !event.isPrimary || event.button !== 0 || wireDrag.current) return;
    wireDrag.current = { node, pointerId: event.pointerId,
      start: { x: event.clientX, y: event.clientY }, edgeId, update, moved: false };
    node.setPointerCapture(event.pointerId);
  };
  const trackWireDrag = (event: PointerEvent<HTMLElement>) => {
    const drag = wireDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.start.x, dy = event.clientY - drag.start.y;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < 4) return;
      drag.moved = true;
      suppressWireClick.current = true;
      setEditingEdge(undefined);
      setActiveEdge(undefined);
      setReconnect(undefined);
      setReconnectPreview(undefined);
      setSource(null);
    }
    const patch = drag.update(dx, dy);
    if (!patch) return;
    drag.patch = patch;
    setWirePreview({ edgeId: drag.edgeId, patch });
  };
  const finishWireDrag = (event: PointerEvent<HTMLElement>) => {
    const drag = wireDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const wire = drag.patch && savedWires.find(item => item.edge.id === drag.edgeId);
    if (layoutEditable && wire && drag.patch) saveWirePosition(wire, drag.patch);
    cancelWireDrag();
  };

  const labelMove = (edge: ResearchFlowEdge, dx: number, dy: number): WirePosition => {
    const x = wireOffset((edge.labelOffset?.x ?? 0) + dx);
    const y = wireOffset((edge.labelOffset?.y ?? 0) + dy);
    return { labelOffset: x || y ? { x, y } : undefined };
  };
  const steps = new Map(block.steps.map(step => [step.id, step]));
  const names = new Map(block.steps.map((step, index) => [step.id, stepName(step, index)]));
  const edgeName = (id: string) => {
    const name = names.get(id) ?? "";
    const step = steps.get(id);
    return publication && step ? numberedFlowStepName(step, name) : name;
  };
  const relationship = (from: string, to: string) => edgeName(from) + " → " + edgeName(to);
  const canConnect = layoutEditable && block.steps.length > 1;

  const selectEdge = (id: string) => {
    setActiveEdge(id);
    setEditingEdge(id);
    setReconnect(undefined);
    setSource(null);
  };

  const reconnectEdge = (end: ReconnectEnd, endpoint: FlowEndpoint) => {
    change(current => {
      const next = flowEdgeWithEndpoint(current, end.edgeId, end.end, endpoint);
      return next ? { edges: current.edges.map(edge => edge.id === next.id ? next : edge) } : undefined;
    });
    setReconnect(undefined);
    setReconnectPreview(undefined);
  };

  const connect = (from: FlowEndpoint, to: FlowEndpoint) => {
    if (from.stepId === to.stepId) return;
    const existing = block.edges.find(item => item.source === from.stepId && item.target === to.stepId && item.sourcePort === from.port && item.targetPort === to.port);
    if (existing) { selectEdge(existing.id); return; }
    if (block.edges.length >= flowLimits.edges) return;
    const id = crypto.randomUUID();
    change(current => ({ edges: [...current.edges, { id, source: from.stepId, sourcePort: from.port, target: to.stepId, targetPort: to.port, label: "" }] }));
    selectEdge(id);
  };

  const choosePort = (endpoint: FlowEndpoint) => {
    if (reconnect) { reconnectEdge(reconnect, endpoint); return; }
    if (!source || source.stepId === endpoint.stepId) {
      setSource(source?.stepId === endpoint.stepId && source.port === endpoint.port ? null : endpoint);
      return;
    }
    connect(source, endpoint);
    setSource(null);
  };

  const placePort = (endpoint: FlowEndpoint, position: number) => {
    change(current => ({ steps: current.steps.map(step => step.id === endpoint.stepId
      ? { ...step, ports: { ...step.ports, [endpoint.port]: position } } : step) }));
  };

  const dragPlacement = (event: PointerEvent<HTMLButtonElement>, start: PortGesture) => {
    if (!start.alongEdge) return;
    const rect = start.frame.getBoundingClientRect();
    const origin = area.current?.getBoundingClientRect();
    if (!origin) return;
    const { port } = start.source;
    const horizontal = port === "top" || port === "bottom";
    const normalDistance = horizontal ? event.clientY - rect[port] : event.clientX - rect[port];
    if (Math.abs(normalDistance) > 23) return;
    const frame = { left: rect.left - origin.left, right: rect.right - origin.left,
      top: rect.top - origin.top, bottom: rect.bottom - origin.top };
    const peers = block.edges.flatMap(edge => {
      const other = edge.source === start.source.stepId && edge.sourcePort === port
        ? { id: edge.target, port: edge.targetPort }
        : edge.target === start.source.stepId && edge.targetPort === port ? { id: edge.source, port: edge.sourcePort } : undefined;
      const bounds = other && rectangles.get(other.id);
      return other && bounds && other.port === oppositeSide[port]
        ? [{ point: flowAnchor(bounds, other.port, portPositions.get(other.id)?.[other.port]) }] : [];
    });
    const at = horizontal ? event.clientX - origin.left : event.clientY - origin.top;
    return flowPortAlignment(frame, port, at, peers);
  };

  const portAt = (x: number, y: number, radius = 0): FlowEndpoint | undefined => {
    const exact = document.elementsFromPoint(x, y).find(element => element.matches("button[data-flow-port]") && area.current?.contains(element));
    let closest = exact;
    if (!closest && radius && area.current) {
      let distance = radius;
      for (const button of area.current.querySelectorAll("button[data-flow-port]")) {
        const bounds = button.getBoundingClientRect();
        const offset = Math.hypot(x - bounds.left - bounds.width / 2, y - bounds.top - bounds.height / 2);
        if (offset < distance) { distance = offset; closest = button; }
      }
    }
    const stepId = closest?.closest<HTMLElement>("[data-flow-step]")?.dataset.flowStep;
    const port = flowPorts.find(side => side === closest?.getAttribute("data-flow-port"));
    if (stepId && port) return { stepId, port };
  };

  const finishPointer = (event: PointerEvent<HTMLButtonElement>, endpoint: FlowEndpoint) => {
    const start = gesture.current;
    if (!start || start.pointerId !== event.pointerId) return;
    gesture.current = null;
    setPointer(null);
    setMovingPort(null);
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) < 5) {
      choosePort(endpoint);
      return;
    }
    const target = portAt(event.clientX, event.clientY);
    if (target && target.stepId !== start.source.stepId) {
      connect(start.source, target);
    } else {
      const placement = dragPlacement(event, start);
      if (placement) placePort(start.source, placement.position);
    }
    setSource(null);
  };

  const portButtons = (stepId: string, name: string) => flowPorts.map(port => {
    const endpoint = { stepId, port };
    const position = portPositions.get(stepId)?.[port] ?? 0.5;
    const horizontal = port === "top" || port === "bottom";
    const placement = (position * 100) + "%";
    const active = movingPort?.stepId === stepId && movingPort.port === port;
    return <button key={port} type="button" className="research-flow-port" data-flow-port={port}
      style={horizontal ? { left: placement } : { top: placement }}
      aria-label={name + " · " + t(sides[port])}
      aria-description={t("连接点位置") + " " + Math.round(position * 100) + "%"}
      title={t("沿边拖动可移动连接点，向外拖动可连线")}
      data-moving={active || undefined}
      data-reconnect-target={reconnectPreview?.target?.stepId === stepId && reconnectPreview.target.port === port || undefined}
      aria-pressed={source?.stepId === stepId && source.port === port}
      onClick={event => { if (event.detail === 0) choosePort(endpoint); }}
      onKeyDown={event => {
        const [before, after] = horizontal ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
        if (![before, after, "Home"].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        const next = event.key === "Home" ? 0.5 : clampFlowPort(Math.round((position + (event.key === before ? -0.05 : 0.05)) * 1000) / 1000);
        placePort(endpoint, next);
      }}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return;
        const frame = event.currentTarget.closest(".research-callout");
        if (!frame) return;
        gesture.current = { source: endpoint, x: event.clientX, y: event.clientY, pointerId: event.pointerId, frame };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        const start = gesture.current;
        const bounds = area.current?.getBoundingClientRect();
        if (!start || start.pointerId !== event.pointerId || !bounds) return;
        const dx = Math.abs(event.clientX - start.x), dy = Math.abs(event.clientY - start.y);
        if (Math.hypot(dx, dy) < 5) return;
        start.alongEdge ??= horizontal ? dx >= dy : dy >= dx;
        const placement = dragPlacement(event, start);
        setMovingPort(placement ? { ...start.source, ...placement } : null);
        setPointer(placement ? null : { source: start.source, current: { x: event.clientX - bounds.left, y: event.clientY - bounds.top } });
      }}
      onPointerUp={event => finishPointer(event, endpoint)}
      onLostPointerCapture={() => { gesture.current = null; setPointer(null); setMovingPort(null); }} />;
  });

  const cardAt = (x: number, y: number, from: string) => {
    const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-flow-step]");
    const id = hit?.dataset.flowStep;
    return hit && id && id !== from && hit.closest(".research-flow-layout") === area.current ? id : undefined;
  };
  const finishSwap = (from: string, target?: string) => {
    swapDrag.current = null;
    setSwapping(undefined);
    setSwapTarget(undefined);
    if (!target || target === from) return;
    change(current => {
      const next = swapFlowSteps(current, from, target);
      return next === current ? undefined : { layout: next.layout };
    });
  };
  const swapHandle = (id: string): ButtonHTMLAttributes<HTMLButtonElement> => ({
    "aria-pressed": swapping === id,
    onClick: event => {
      if (event.detail !== 0) return;
      if (swapping) finishSwap(swapping, id);
      else setSwapping(id);
    },
    onPointerDown: event => {
      if (!event.isPrimary || event.button !== 0) return;
      swapDrag.current = { id, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY };
      setSwapping(undefined);
      setSwapTarget(undefined);
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove: event => {
      const drag = swapDrag.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      drag.x = event.clientX;
      drag.y = event.clientY;
      if (Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < 5 && swapping !== id) return;
      setSwapping(id);
      setSwapTarget(cardAt(drag.x, drag.y, id));
    },
    onPointerUp: event => {
      const drag = swapDrag.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      finishSwap(id, Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) >= 5 ? cardAt(event.clientX, event.clientY, id) : undefined);
    },
    onLostPointerCapture: () => { if (swapDrag.current?.id === id) finishSwap(id); },
  });
  useLayoutEffect(() => {
    const drag = swapDrag.current;
    if (!swapping || !drag) return;
    const scroll = area.current?.closest<HTMLElement>(".research-note-scroll, .research-theory-drawer-content");
    if (!scroll) return;
    let frame = 0;
    const scrollNearEdge = () => {
      if (swapDrag.current !== drag) return;
      const bounds = scroll.getBoundingClientRect();
      if (drag.x >= bounds.left && drag.x <= bounds.right) {
        const margin = Math.min(44, bounds.height / 4);
        const offset = drag.y < bounds.top + margin ? drag.y - bounds.top - margin
          : drag.y > bounds.bottom - margin ? drag.y - bounds.bottom + margin : 0;
        const before = scroll.scrollTop;
        if (offset) scroll.scrollTop += Math.max(-14, Math.min(14, offset / 3));
        if (before !== scroll.scrollTop) setSwapTarget(cardAt(drag.x, drag.y, drag.id));
      }
      frame = requestAnimationFrame(scrollNearEdge);
    };
    frame = requestAnimationFrame(scrollNearEdge);
    return () => cancelAnimationFrame(frame);
  }, [swapping]);

  const renderCard = (id: string, size?: FlowRegionSize) => {
    const step = steps.get(id);
    if (!step) return null;
    const name = names.get(id) ?? "";
    const label = t("选择流程分区") + " · " + numberedFlowStepName(step, name);
    const offset = expansion.regions.get(id);
    const sides = expansionPreview?.id === id ? expansionPreview.sides : step.bounds?.expansion;
    const regionStyle = (!autoLayout && offset ? {
      left: offset.x, top: offset.y,
      ...Object.fromEntries(flowPorts.map(side => ["--flow-grow-" + side, `${sides?.[side] ?? 0}px`])),
    } : {}) as CSSProperties;
    if (publication && (size || step.bounds) && !autoLayout) {
      const bounds = step.bounds;
      const height = size ? Math.max(0, size.height - 26) : bounds?.regionHeight ?? 0;
      Object.assign(regionStyle, {
        "--flow-export-card-height": `${height}px`,
        "--flow-export-card-top": `${Math.min(height * (bounds?.top ?? 0), Math.max(0, height - cardMinimum.height))}px`,
        "--flow-export-card-bottom": `${height * (bounds?.bottom ?? 0)}px`,
      });
    }
    return <div key={id} className="research-flow-region" data-selected={layoutEditable && selection === id || undefined} style={regionStyle}>
      {layoutEditable && <button className="research-flow-region-select" type="button" aria-label={label}
        title={t("选择流程分区")} aria-pressed={selection === id} onClick={() => setSelectedRegion(id)} />}
      <FlowStepCard step={step} name={name} editable={!readOnly} layoutEditable={layoutEditable} fixed={!!groupSize} autoLayout={autoLayout} rectangles={rectangles} showGuide={showGuide}
        publication={publication}
        review={readOnly ? renderStepReview?.(step) : undefined}
        previewExpansion={sides => setExpansionPreview(current => sides ? { id, sides } : current?.id === id ? undefined : current)}
        swapState={swapping === id ? "source" : swapTarget === id ? "target" : undefined}
        swapHandle={layoutEditable && block.steps.length > 1 ? swapHandle(id) : undefined}
        change={patch => change(current => ({ steps: current.steps.map(item => item.id === id ? { ...item, ...patch } : item) }))}
        remove={() => {
          change(current => removeFlowStep(current, id));
          if (selection === id) setSelectedRegion(undefined);
          if (source?.stepId === id) setSource(null);
          if (swapping === id) finishSwap(id);
        }}
        ports={canConnect ? portButtons(id, name) : undefined} />
    </div>;
  };

  const movingRect = pointer && rectangles.get(pointer.source.stepId);
  const anchor = movingRect && pointer && flowAnchor(movingRect, pointer.source.port, portPositions.get(pointer.source.stepId)?.[pointer.source.port]);
  const selectedWire = wires.find(wire => wire.edge.id === activeEdge);
  const editedWire = !readOnly && wires.find(wire => wire.edge.id === editingEdge);
  const straightening = layoutEditable && editedWire ? straightenFlowWire(editedWire) : [];
  const reconnectHandle = (wire: NonNullable<typeof selectedWire>, end: FlowEdgeEnd) => {
    const [point, next] = end === "source" ? wire.points : wire.points.slice(-2).reverse();
    if (!point || !next) return null;
    const distance = Math.hypot(next.x - point.x, next.y - point.y);
    const offset = distance ? Math.min(21, distance / 3) / distance : 0;
    const position = { left: point.x + (next.x - point.x) * offset, top: point.y + (next.y - point.y) * offset };
    const selection = { edgeId: wire.edge.id, end };
    const label = end === "source" ? t("更换连线起点") : t("更换连线终点");
    const active = reconnect?.edgeId === wire.edge.id && reconnect.end === end;
    const validPort = (x: number, y: number) => {
      const target = portAt(x, y, 18);
      return target && flowEdgeWithEndpoint(block, wire.edge.id, end, target) ? target : undefined;
    };
    const start = () => {
      setEditingEdge(undefined);
      setSource(null);
      setReconnect(selection);
    };
    return <button key={end} type="button" className="research-flow-edge-end" style={position} aria-label={label}
      title={label} aria-pressed={active} onClick={event => { if (event.detail === 0) start(); }}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return;
        reconnectDrag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
        event.currentTarget.setPointerCapture(event.pointerId);
        start();
      }}
      onPointerMove={event => {
        const drag = reconnectDrag.current;
        const bounds = area.current?.getBoundingClientRect();
        if (!drag || drag.pointerId !== event.pointerId || !bounds ||
          Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 4) return;
        const target = validPort(event.clientX, event.clientY);
        const rect = target && rectangles.get(target.stepId);
        const moving = target && rect
          ? flowAnchor(rect, target.port, portPositions.get(target.stepId)?.[target.port])
          : { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
        setReconnectPreview({ moving, target });
      }}
      onPointerUp={event => {
        const drag = reconnectDrag.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        reconnectDrag.current = null;
        if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 4) return;
        const target = validPort(event.clientX, event.clientY);
        if (target) reconnectEdge(selection, target);
        else { setReconnect(undefined); setReconnectPreview(undefined); }
      }}
      onLostPointerCapture={() => {
        if (!reconnectDrag.current) return;
        reconnectDrag.current = null;
        setReconnect(undefined);
        setReconnectPreview(undefined);
      }} />;
  };
  const fixedPoint = reconnect?.end === "source" ? selectedWire?.points.at(-1) : selectedWire?.points[0];
  const marker = "flow-arrow-" + routeId;
  const appearance = block.appearance ?? defaultFlowAppearance;
  return <section className={`research-flow-block research-flow-frame${publication ? " research-flow-publication" : ""}`} style={{ backgroundColor: appearance.backgroundColor }}
    onPointerDownCapture={() => { if (!wireDrag.current) suppressWireClick.current = false; }}
    onPointerMove={trackWireDrag} onPointerUp={finishWireDrag}
    onLostPointerCapture={event => { if (wireDrag.current?.pointerId === event.pointerId) cancelWireDrag(); }}
    onKeyDown={event => {
    if (event.key !== "Escape" || (!source && !swapping && !activeEdge && !wireDrag.current && !selection)) return;
    event.preventDefault();
    event.stopPropagation();
    if (wireDrag.current) { cancelWireDrag(); return; }
    reconnectDrag.current = null;
    setReconnect(undefined);
    setReconnectPreview(undefined);
    setSource(null);
    if (swapping) finishSwap(swapping);
    setSelectedRegion(undefined);
    setEditingEdge(undefined);
    setActiveEdge(undefined);
  }}>
    <AppearanceBorder appearance={appearance} />
    <header className="research-flow-toolbar">
      {readOnly ? <strong>{block.title || t("流程块")}</strong>
        : <input ref={titleInput} aria-label={t("流程名称")} placeholder={t("流程名称")} maxLength={flowLimits.title}
          value={block.title} onChange={event => change(() => ({ title: event.target.value }))} />}
      {!readOnly && <div className="research-flow-toolbar-tools">
        {structure && <>
          <FlowIcon label={t("竖切，左右放置")} disabled={!canSplitRegion("columns")} onClick={() => splitRegion("columns")}><Columns2 size={15} /></FlowIcon>
          <FlowIcon label={t("横切，上下放置")} disabled={!canSplitRegion("rows")} onClick={() => splitRegion("rows")}><Rows2 size={15} /></FlowIcon>
        </>}
        <FlowIcon label={t("自动布局")} disabled={!layoutEditable || !structure || arranging} onClick={() => setArranging(true)}><Expand size={15} /></FlowIcon>
        <FlowIcon label={t("锁定布局")} pressed={!!block.layoutLocked} disabled={arranging} onClick={toggleLayoutLock}>
          {block.layoutLocked ? <Lock size={15} /> : <LockOpen size={15} />}
        </FlowIcon>
        <FlowAppearanceControl appearance={block.appearance} change={appearance => change(() => ({ appearance }))} />
        {!structure && <FlowIcon label={t("添加步骤")} disabled={!layoutEditable} onClick={() => {
          const id = crypto.randomUUID();
          change(() => ({ steps: [{ id, title: "", text: "" }], layout: [{ stepId: id }] }));
          setSelectedRegion(id);
        }}><Plus size={16} /></FlowIcon>}
      </div>}
    </header>
    <div ref={scroll} className="research-flow-scroll" data-overflow-x={!publication && !!(expansion.extra.left + expansion.extra.right) || undefined}>
    <div style={{ width: publication ? undefined : `calc(100% + ${expansion.extra.left + expansion.extra.right}px)`,
      paddingTop: topSpace || undefined, paddingBottom: bottomSpace || undefined }}>
    <div ref={area} className="research-flow-layout" style={Object.fromEntries(flowPorts.map(side =>
      ["--flow-extra-" + side, `${expansion.extra[side]}px`]))} data-group-sized={!!groupSize || autoLayout || undefined} data-auto-layout={autoLayout || undefined}>
      <div ref={group} className="research-flow-group" role="group" aria-label={t("流程组")}
        data-editable={!readOnly || undefined} style={{ height: publication ? undefined : renderedHeight }}>
        {structure ? <FlowBranch layout={structure} size={autoLayout ? { width: layoutWidth, height: 0, stackColumns } : groupSize}
          autoLayout={autoLayout} expansion={expansion} renderCard={renderCard} showGuide={showGuide}
          onResize={layoutEditable && !autoLayout ? resizeRegion : undefined} /> : <p className="research-flow-empty">{t("暂无流程步骤")}</p>}
        {layoutEditable && !autoLayout && <FlowGroupResize group={group} minimum={minimumHeight} height={renderedHeight} preview={setHeightPreview}
          save={groupHeight => change(current => current.groupHeight === groupHeight ? undefined : { groupHeight })} />}
      </div>
      <svg className="research-flow-wires" style={publication ? undefined : { clipPath: `inset(${-topSpace}px 0 ${-bottomSpace}px)` }} aria-hidden="true">
        {!publication && <defs><marker id={marker} markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto">
          <path d="M0 0 L6 3 L0 6 Z" fill="context-stroke" />
        </marker></defs>}
        {wires.map(wire => <g key={wire.edge.id} data-active={wire.edge.id === activeEdge}
          data-reconnecting={reconnectPreview && reconnect?.edgeId === wire.edge.id || undefined}
          onClick={readOnly ? undefined : () => { if (!suppressWireClick.current) selectEdge(wire.edge.id); }}>
          <path className="research-flow-wire" d={wire.path} markerEnd={publication ? undefined : "url(#" + marker + ")"} />
          {publication && wire.segments.length > 0 && <FlowWireArrow {...wire.segments[wire.segments.length - 1]} />}
          {!readOnly && wire.segments.toSorted((first, second) => wireSegmentLength(second) - wireSegmentLength(first))
            .map(segment => <line key={segment.index} className="research-flow-wire-hit"
              data-drag-axis={layoutEditable ? segment.axis : undefined} x1={segment.start.x} y1={segment.start.y} x2={segment.end.x} y2={segment.end.y}
              onPointerDown={layoutEditable ? event => {
                // The group survives even if the dragged segment splits or merges during the preview.
                const group = event.currentTarget.parentElement;
                if (!group) return;
                const earlierShifts = flowRouteShifts(wire.edge).slice(0, wire.appliedShifts);
                if (earlierShifts.length >= flowWireSegmentLimit) return;
                startWireDrag(event, wire.edge.id, group, (dx, dy) => {
                  const offset = wireOffset(segment.axis === "horizontal" ? dy : dx);
                  if (!offset) return { routeShift: wire.edge.routeShift, routeShifts: wire.edge.routeShifts };
                  const shift = planFlowWireDrag(wire, segment.index, offset);
                  return shift ? { routeShift: undefined, routeShifts: [...earlierShifts, shift] } : undefined;
                });
              } : undefined}>
              <title>{t(layoutEditable ? "拖动调整连线路径" : "编辑连线")}</title>
            </line>)}
        </g>)}
        {fixedPoint && reconnectPreview && <path className="research-flow-wire is-pending"
          d={"M" + fixedPoint.x + " " + fixedPoint.y + " L" + reconnectPreview.moving.x + " " + reconnectPreview.moving.y} />}
        {anchor && pointer && <path className="research-flow-wire is-pending"
          d={"M" + anchor.x + " " + anchor.y + " L" + pointer.current.x + " " + pointer.current.y} />}
      </svg>
      {layoutEditable && <FlowAlignment guide={movingPort?.guide ?? alignmentGuide} movingPort={movingPort} rectangles={rectangles} />}
      {layoutEditable && selectedWire && (["source", "target"] as const).map(end => reconnectHandle(selectedWire, end))}
      {wires.map(wire => <FlowWireLabel key={wire.edge.id} wire={wire} readOnly={readOnly}
        editing={wire.edge.id === editingEdge} relation={relationship(wire.edge.source, wire.edge.target)}
        toggle={byKeyboard => {
          if (!byKeyboard && suppressWireClick.current) return;
          if (editingEdge === wire.edge.id) setEditingEdge(undefined);
          else selectEdge(wire.edge.id);
        }}
        close={() => setEditingEdge(undefined)}
        rename={label => updateWire(wire.edge.id, { label })}
        resize={layoutEditable ? labelWidth => updateWire(wire.edge.id, { labelWidth }) : undefined}
        drag={layoutEditable ? event => startWireDrag(event, wire.edge.id, event.currentTarget, (dx, dy) => labelMove(wire.edge, dx, dy)) : undefined}
        move={layoutEditable ? (dx, dy) => updateWire(wire.edge.id, labelMove(wire.edge, dx, dy)) : undefined}
        straighten={wire === editedWire && straightening.length ? () => saveWirePosition(wire, {
          routeShift: undefined, routeShifts: [...flowRouteShifts(wire.edge).slice(0, wire.appliedShifts), ...straightening],
        }) : undefined}
        reset={layoutEditable && (flowRouteShifts(wire.edge).length || wire.edge.labelOffset)
          ? () => updateWire(wire.edge.id, { routeShift: undefined, routeShifts: undefined, labelOffset: undefined }) : undefined}
        remove={layoutEditable ? () => {
          change(current => ({ edges: current.edges.filter(item => item.id !== wire.edge.id) }));
          setActiveEdge(undefined);
          setEditingEdge(undefined);
          setReconnect(undefined);
          titleInput.current?.focus({ preventScroll: true });
        } : undefined} />)}
      {readOnly && !!block.edges.length && <ul className="research-flow-accessible-links">{block.edges.map(item => <li key={item.id}>
        {relationship(item.source, item.target)}{item.label && " · " + item.label}
      </li>)}</ul>}
    </div></div></div>
  </section>;
}

export default function ResearchFlowBlock({ block, readOnly, staticView, onPatch, renderStepReview }: {
  block: FlowBlock;
  readOnly: boolean;
  staticView: boolean;
  onPatch: (patch: FlowPatch) => void;
  renderStepReview?: (step: ResearchFlowStep) => ReactNode;
}) {
  useLocale();
  const contentLibrary = useContext(ResearchContentLibraryContext);
  const publication = staticView && contentLibrary?.publication === true;
  const latest = useRef(block);
  useLayoutEffect(() => { latest.current = block; }, [block]);
  const change: ChangeFlow = edit => {
    const updates = edit(latest.current);
    if (!updates) return;
    const { title, layout, steps, edges, appearance, groupHeight, autoLayout, layoutLocked } = { ...latest.current, ...updates };
    const patch = { title, layout, steps, edges, appearance, groupHeight, autoLayout, layoutLocked };
    latest.current = { ...latest.current, ...patch };
    onPatch(patch);
  };
  return staticView && !publication ? <ResearchStaticFlow block={block} /> : <FlowDocument key={readOnly ? "read" : "edit"} block={block} readOnly={readOnly} change={change} renderStepReview={renderStepReview} publication={publication} />;
}
