import { ArrowLeftRight, Columns2, Pencil, Plus, Rows2, Settings2, Trash2, X } from "lucide-react";
import { useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { defaultCalloutAppearance, normalizeCalloutAppearance, type FrameAppearance } from "../domain/researchCallout.ts";
import {
  clampFlowPort, defaultFlowAppearance, flowLayout, flowLimits, flowPorts, removeFlowStep, splitFlowStep, swapFlowSteps,
  type FlowDirection, type FlowLayout, type FlowPortPositions, type ResearchFlowBlock as FlowBlock, type ResearchFlowStep,
} from "../domain/researchFlow.ts";
import { t } from "../i18n/locale.ts";
import { useLocale } from "../i18n/react.ts";
import { AppearanceBorder, CalloutLabelColors, FrameAppearanceSettings, ResearchCalloutFrame } from "./ResearchCallout.tsx";
import ResearchTextBlock from "./ResearchTextBlock.tsx";
import { flowAnchor, flowWires, snappedFlowPort, type FlowEndpoint, type FlowPoint, type FlowRect } from "./researchFlowWires.ts";
import { useFormulaPopover } from "./useFormulaPopover.ts";
import "./ResearchFlowBlock.css";

type FlowPatch = Partial<Pick<FlowBlock, "title" | "layout" | "steps" | "edges" | "appearance">>;
type PortGesture = { source: FlowEndpoint; x: number; y: number; pointerId: number; frame: Element; alongEdge?: boolean };
type ChangeFlow = (edit: (current: FlowBlock) => FlowPatch) => void;
const sides = { top: "上方连接点", right: "右侧连接点", bottom: "下方连接点", left: "左侧连接点" } as const;
const stepName = (step: ResearchFlowStep, index: number) => step.title.trim() || t("步骤") + " " + (index + 1);

function FlowIcon({ label, children, onClick, disabled, pressed }: {
  label: string;
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
}) {
  return <button type="button" data-ui="icon-action" aria-label={label} title={label} disabled={disabled} aria-pressed={pressed} onClick={onClick}>{children}</button>;
}

function FlowWireLabel({ wire, readOnly, active, relation, toggle, close, rename, remove }: {
  wire: ReturnType<typeof flowWires>[number];
  readOnly: boolean;
  active: boolean;
  relation: string;
  toggle: () => void;
  close: () => void;
  rename: (label: string) => void;
  remove: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const { x, y } = wire.label;
  // Refresh after rerouting or resizing. The label center stays fixed while its text changes.
  const getAnchor = useMemo(() => () => {
    const rect = trigger.current?.getBoundingClientRect();
    const left = rect ? rect.left + rect.width / 2 : x;
    return { left, top: rect ? rect.top : y, bottom: rect ? rect.bottom : y };
  }, [x, y]);
  const dismiss = (restore?: boolean) => {
    close();
    if (restore) trigger.current?.focus({ preventScroll: true });
  };
  const style = { left: x, top: y };
  const label = wire.edge.label;
  if (readOnly) return label ? <span className="research-flow-edge-label" style={style} title={label}>{label}</span> : null;
  return <>
    <button ref={trigger} type="button" className="research-flow-edge-label" style={style} aria-haspopup="dialog"
      aria-label={t("编辑连线") + " · " + relation} title={label || relation} aria-expanded={active}
      onClick={toggle}>{label || <Pencil size={12} aria-hidden="true" />}</button>
    {active && <FlowLinkEditor panel={panel} trigger={trigger} getAnchor={getAnchor}
      label={label} rename={rename} remove={remove} dismiss={dismiss} />}
  </>;
}

function FlowLinkEditor({ panel, trigger, getAnchor, label, rename, remove, dismiss }: {
  panel: React.RefObject<HTMLDivElement | null>;
  trigger: React.RefObject<HTMLButtonElement | null>;
  getAnchor: () => { left: number; top: number; bottom: number };
  label: string;
  rename: (label: string) => void;
  remove: () => void;
  dismiss: (restore?: boolean) => void;
}) {
  useFormulaPopover({ ref: panel, triggerRef: trigger, getAnchor, onCancel: dismiss });
  return <div ref={panel} popover="manual" className="research-flow-link-editor" role="dialog" aria-label={t("编辑连线")}>
    <input aria-label={t("连线文字")} placeholder={t("连线文字")} value={label} maxLength={flowLimits.label}
      onChange={event => rename(event.target.value)} onKeyDown={event => {
        if (event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229) return;
        event.preventDefault();
        dismiss(true);
      }} />
    <FlowIcon label={t("删除连线")} onClick={remove}><Trash2 size={14} /></FlowIcon>
    <FlowIcon label={t("收起连线编辑")} onClick={() => dismiss(true)}><X size={14} /></FlowIcon>
  </div>;
}

function FlowAppearanceControl({ appearance, change, isStep = false }: {
  appearance?: FrameAppearance;
  change: (value: FrameAppearance) => void;
  isStep?: boolean;
}) {
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const title = isStep ? t("步骤外观") : t("流程外观");
  const card = isStep ? normalizeCalloutAppearance(appearance) : undefined;
  const defaults = isStep ? defaultCalloutAppearance : defaultFlowAppearance;
  return <>
    <button type="button" data-ui="icon-action" aria-label={title} title={title} aria-expanded={!!trigger}
      onClick={event => setTrigger(trigger ? null : event.currentTarget)}><Settings2 size={15} /></button>
    {trigger && <FrameAppearanceSettings title={title} appearance={card ?? appearance ?? defaults} defaults={defaults}
      trigger={trigger} onChange={change} background={isStep ? "card" : "flow"}
      onClose={restore => { if (restore) trigger.focus({ preventScroll: true }); setTrigger(null); }}>
      {card && <CalloutLabelColors appearance={card} onChange={patch => change({ ...card, ...patch })} />}
    </FrameAppearanceSettings>}
  </>;
}

function FlowStepCard({ step, name, editable, change, split, remove, swap, swapping, canSplit, canSwap, ports }: {
  step: ResearchFlowStep;
  name: string;
  editable: boolean;
  change: (patch: Partial<Pick<ResearchFlowStep, "title" | "text" | "appearance">>) => void;
  split: (direction: FlowDirection) => void;
  remove: () => void;
  swap: () => void;
  swapping: boolean;
  canSplit: boolean;
  canSwap: boolean;
  ports?: ReactNode;
}) {
  const [rejectedText, setRejectedText] = useState<string | null>(null);
  return <article className="research-flow-step" aria-label={name} data-flow-step={step.id}>
    <ResearchCalloutFrame appearance={step.appearance ?? defaultCalloutAppearance} overlays={ports} label={editable
      ? <input className="research-flow-step-title" aria-label={t("步骤名称")} placeholder={name}
        maxLength={flowLimits.title} value={step.title} onChange={event => change({ title: event.target.value })} />
      : name}>
      <div className="research-flow-body">
        <ResearchTextBlock kind="callout" markdownParagraphs value={rejectedText ?? step.text} label={t("步骤正文")} readOnly={!editable}
          placeholder={t("填写步骤说明…")} onChange={text => {
            if (text.length > flowLimits.text) {
              setRejectedText(text);
              return false;
            }
            setRejectedText(null);
            change({ text });
          }} onComplete={() => {}} />
        {rejectedText !== null && <small role="alert">{t("步骤正文超过 24,000 字符，请缩短后再保存。")}</small>}
      </div>
    </ResearchCalloutFrame>
    {editable && <div className="research-flow-step-tools">
      <FlowAppearanceControl isStep appearance={step.appearance} change={value => change({ appearance: normalizeCalloutAppearance(value) })} />
      <FlowIcon label={t("竖切，左右放置")} disabled={!canSplit} onClick={() => split("columns")}><Columns2 size={14} /></FlowIcon>
      <FlowIcon label={t("横切，上下放置")} disabled={!canSplit} onClick={() => split("rows")}><Rows2 size={14} /></FlowIcon>
      {canSwap && <FlowIcon label={t("交换步骤位置")} pressed={swapping} onClick={swap}><ArrowLeftRight size={14} /></FlowIcon>}
      <FlowIcon label={t("删除步骤")} onClick={remove}><Trash2 size={14} /></FlowIcon>
    </div>}
  </article>;
}

function FlowBranch({ layout, renderCard }: { layout: FlowLayout; renderCard: (stepId: string) => ReactNode }) {
  return "stepId" in layout ? renderCard(layout.stepId) : <div className="research-flow-branch">
    <div className="research-flow-split" data-direction={layout.direction}>
      <FlowBranch layout={layout.first} renderCard={renderCard} />
      <FlowBranch layout={layout.second} renderCard={renderCard} />
    </div>
  </div>;
}

function useFlowRectangles(root: React.RefObject<HTMLDivElement | null>, layout: FlowLayout | null) {
  const [rectangles, setRectangles] = useState<ReadonlyMap<string, FlowRect>>(() => new Map());
  useLayoutEffect(() => {
    const area = root.current;
    if (!area || !layout) return;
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
      setRectangles(previous => previous.size === next.size && [...next].every(([id, rect]) => {
        const old = previous.get(id);
        return old && rect.left === old.left && rect.right === old.right && rect.top === old.top && rect.bottom === old.bottom;
      }) ? previous : next);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    for (const card of cards) observer.observe(card);
    measure();
    return () => observer.disconnect();
  }, [root, layout]);
  return rectangles;
}

function FlowDocument({ block, readOnly, change }: { block: FlowBlock; readOnly: boolean; change: ChangeFlow }) {
  const routeId = useId();
  const area = useRef<HTMLDivElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const [activeEdge, setActiveEdge] = useState<string>();
  const [source, setSource] = useState<FlowEndpoint | null>(null);
  const [swapping, setSwapping] = useState<string>();
  const [pointer, setPointer] = useState<{ source: FlowEndpoint; current: FlowPoint } | null>(null);
  const gesture = useRef<PortGesture | null>(null);
  const [movingPort, setMovingPort] = useState<(FlowEndpoint & { position: number }) | null>(null);
  const structure = useMemo(() => flowLayout(block), [block]);
  const rectangles = useFlowRectangles(area, structure);
  const portPositions = useMemo(() => {
    const positions = new Map<string, FlowPortPositions>();
    for (const step of block.steps) if (step.ports) positions.set(step.id, step.ports);
    if (movingPort) positions.set(movingPort.stepId, { ...positions.get(movingPort.stepId), [movingPort.port]: movingPort.position });
    return positions;
  }, [block.steps, movingPort]);
  const wires = useMemo(() => flowWires(block.edges, rectangles, portPositions), [block.edges, rectangles, portPositions]);
  const steps = new Map(block.steps.map(step => [step.id, step]));
  const names = new Map(block.steps.map((step, index) => [step.id, stepName(step, index)]));
  const relationship = (from: string, to: string) => names.get(from) + " → " + names.get(to);
  const canConnect = !readOnly && block.steps.length > 1;

  const connect = (from: FlowEndpoint, to: FlowEndpoint) => {
    if (from.stepId === to.stepId) return;
    const existing = block.edges.find(item => item.source === from.stepId && item.target === to.stepId && item.sourcePort === from.port && item.targetPort === to.port);
    if (existing) { setActiveEdge(existing.id); return; }
    if (block.edges.length >= flowLimits.edges) return;
    const id = crypto.randomUUID();
    change(current => ({ edges: [...current.edges, { id, source: from.stepId, sourcePort: from.port, target: to.stepId, targetPort: to.port, label: "" }] }));
    setActiveEdge(id);
  };

  const choosePort = (endpoint: FlowEndpoint) => {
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
    const { port } = start.source;
    const horizontal = port === "top" || port === "bottom";
    const normalDistance = horizontal ? event.clientY - rect[port] : event.clientX - rect[port];
    if (Math.abs(normalDistance) > 23) return;
    const distance = horizontal ? event.clientX - rect.left : event.clientY - rect.top;
    return snappedFlowPort(distance, horizontal ? rect.width : rect.height);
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
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLButtonElement>("button[data-flow-port]");
    const stepId = target?.closest<HTMLElement>("[data-flow-step]")?.dataset.flowStep;
    const port = flowPorts.find(side => side === target?.dataset.flowPort);
    if (stepId && stepId !== start.source.stepId && port && target && area.current?.contains(target)) {
      connect(start.source, { stepId, port });
    } else {
      const position = dragPlacement(event, start);
      if (position !== undefined) placePort(start.source, position);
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
        const position = dragPlacement(event, start);
        setMovingPort(position === undefined ? null : { ...start.source, position });
        setPointer(position === undefined ? { source: start.source, current: { x: event.clientX - bounds.left, y: event.clientY - bounds.top } } : null);
      }}
      onPointerUp={event => finishPointer(event, endpoint)}
      onLostPointerCapture={() => { gesture.current = null; setPointer(null); setMovingPort(null); }} />;
  });

  const renderCard = (id: string) => {
    const step = steps.get(id);
    if (!step) return null;
    const name = names.get(id) ?? "";
    return <FlowStepCard key={id} step={step} name={name} editable={!readOnly} swapping={swapping === id}
      canSplit={block.steps.length < flowLimits.steps} canSwap={block.steps.length > 1}
      change={patch => change(current => ({ steps: current.steps.map(item => item.id === id ? { ...item, ...patch } : item) }))}
      split={direction => change(current => splitFlowStep(current, id, direction, crypto.randomUUID()))}
      remove={() => {
        change(current => removeFlowStep(current, id));
        if (source?.stepId === id) setSource(null);
        if (swapping === id) setSwapping(undefined);
      }}
      swap={() => {
        if (swapping && swapping !== id) change(current => swapFlowSteps(current, swapping, id));
        setSwapping(swapping ? undefined : id);
      }}
      ports={canConnect ? portButtons(id, name) : undefined} />;
  };

  const movingRect = pointer && rectangles.get(pointer.source.stepId);
  const anchor = movingRect && pointer && flowAnchor(movingRect, pointer.source.port, portPositions.get(pointer.source.stepId)?.[pointer.source.port]);
  const marker = "flow-arrow-" + routeId;
  const appearance = block.appearance ?? defaultFlowAppearance;
  return <section className="research-flow-block research-flow-frame" style={{ backgroundColor: appearance.backgroundColor }} onKeyDown={event => {
    if (event.key !== "Escape" || (!source && !swapping)) return;
    event.stopPropagation();
    setSource(null);
    setSwapping(undefined);
  }}>
    <AppearanceBorder appearance={appearance} />
    <header className="research-flow-toolbar">
      {readOnly ? <strong>{block.title || t("流程块")}</strong>
        : <input ref={titleInput} aria-label={t("流程名称")} placeholder={t("流程名称")} maxLength={flowLimits.title}
          value={block.title} onChange={event => change(() => ({ title: event.target.value }))} />}
      {!readOnly && <div className="research-flow-toolbar-tools">
        <FlowAppearanceControl appearance={block.appearance} change={appearance => change(() => ({ appearance }))} />
        {!structure && <FlowIcon label={t("添加步骤")} onClick={() => {
          const id = crypto.randomUUID();
          change(() => ({ steps: [{ id, title: "", text: "" }], layout: [{ stepId: id }] }));
        }}><Plus size={16} /></FlowIcon>}
      </div>}
    </header>
    {structure ? <div ref={area} className="research-flow-layout">
      <FlowBranch layout={structure} renderCard={renderCard} />
      <svg className="research-flow-wires" aria-hidden="true">
        <defs><marker id={marker} markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto">
          <path d="M0 0 L6 3 L0 6 Z" fill="context-stroke" />
        </marker></defs>
        {wires.map(wire => <g key={wire.edge.id} data-active={wire.edge.id === activeEdge}>
          <path className="research-flow-wire" d={wire.path} markerEnd={"url(#" + marker + ")"} />
          {!readOnly && <path className="research-flow-wire-hit" d={wire.path} onClick={() => setActiveEdge(wire.edge.id)} />}
        </g>)}
        {anchor && pointer && <path className="research-flow-wire is-pending"
          d={"M" + anchor.x + " " + anchor.y + " L" + pointer.current.x + " " + pointer.current.y} />}
      </svg>
      {wires.map(wire => <FlowWireLabel key={wire.edge.id} wire={wire} readOnly={readOnly}
        active={wire.edge.id === activeEdge} relation={relationship(wire.edge.source, wire.edge.target)}
        toggle={() => setActiveEdge(current => current === wire.edge.id ? undefined : wire.edge.id)}
        close={() => setActiveEdge(undefined)}
        rename={label => change(current => ({ edges: current.edges.map(item => item.id === wire.edge.id ? { ...item, label } : item) }))}
        remove={() => {
          change(current => ({ edges: current.edges.filter(item => item.id !== wire.edge.id) }));
          setActiveEdge(undefined);
          titleInput.current?.focus({ preventScroll: true });
        }} />)}
      {readOnly && !!block.edges.length && <ul className="research-flow-accessible-links">{block.edges.map(item => <li key={item.id}>
        {relationship(item.source, item.target)}{item.label && " · " + item.label}
      </li>)}</ul>}
    </div> : <p className="research-flow-empty">{t("暂无流程步骤")}</p>}
  </section>;
}

function StaticFlow({ block }: { block: FlowBlock }) {
  const layout = flowLayout(block);
  const steps = new Map(block.steps.map(step => [step.id, step]));
  const names = new Map(block.steps.map((step, index) => [step.id, stepName(step, index)]));
  const render = (slot: FlowLayout): ReactNode => {
    if ("direction" in slot) return <>{render(slot.first)}{render(slot.second)}</>;
    const step = steps.get(slot.stepId)!;
    return <section key={step.id}><ResearchCalloutFrame appearance={step.appearance ?? defaultCalloutAppearance} label={names.get(slot.stepId)}>
      <ResearchTextBlock value={step.text} kind="callout" markdownParagraphs label={t("步骤正文")} readOnly onChange={() => {}} />
    </ResearchCalloutFrame></section>;
  };
  const appearance = block.appearance ?? defaultFlowAppearance;
  return <article className="research-flow-print research-flow-frame" style={{ backgroundColor: appearance.backgroundColor }}>
    <AppearanceBorder appearance={appearance} />
    <strong className="research-flow-print-title">{block.title || t("流程块")}</strong>
    {layout && render(layout)}
    {!!block.edges.length && <ul>{block.edges.map(edge => <li key={edge.id}>
      {[names.get(edge.source) + " → " + names.get(edge.target), edge.label].filter(Boolean).join(" · ")}
    </li>)}</ul>}
  </article>;
}

export default function ResearchFlowBlock({ block, readOnly, staticView, onPatch }: {
  block: FlowBlock;
  readOnly: boolean;
  staticView: boolean;
  onPatch: (patch: FlowPatch) => void;
}) {
  useLocale();
  const latest = useRef(block);
  useLayoutEffect(() => { latest.current = block; }, [block]);
  const change: ChangeFlow = edit => {
    const { title, layout, steps, edges, appearance } = { ...latest.current, ...edit(latest.current) };
    const patch = { title, layout, steps, edges, appearance };
    latest.current = { ...latest.current, ...patch };
    onPatch(patch);
  };
  return staticView ? <StaticFlow block={block} /> : <FlowDocument key={readOnly ? "read" : "edit"} block={block} readOnly={readOnly} change={change} />;
}
