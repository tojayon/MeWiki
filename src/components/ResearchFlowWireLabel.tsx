import { Minimize2, Pencil, RotateCcw, Trash2, X } from "lucide-react";
import { useCallback, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from "react";
import { flowLabelWidth, flowLimits } from "../domain/researchFlow.ts";
import { t } from "../i18n/locale.ts";
import type { positionFlowWire } from "./researchFlowWires.ts";
import { useFormulaPopover } from "./useFormulaPopover.ts";
import { useSettingsDraft } from "./useSettingsDraft.ts";
import "./ResearchFlowBlock.css";

const labelMovement: Partial<Record<string, [number, number]>> = {
  ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8],
};

function FlowIcon({ label, children, onClick, disabled, pressed }: {
  label: string;
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
}) {
  return <button type="button" data-ui="icon-action" aria-label={label} title={label} disabled={disabled} aria-pressed={pressed} onClick={onClick}>{children}</button>;
}

export default function FlowWireLabel({ wire, readOnly, editing, relation, toggle, close, rename, resize, drag, move, straighten, reset, remove }: {
  wire: Pick<ReturnType<typeof positionFlowWire>, "edge" | "label" | "points">;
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
  const [{ label, labelWidth }, edit, flush] = useSettingsDraft(wire.edge, patch => {
    if (patch.label !== undefined) rename(patch.label);
  }, wire.edge.id);
  const getAnchor = useCallback(() => {
    const rect = trigger.current?.getBoundingClientRect();
    const left = rect ? rect.left + rect.width / 2 : x;
    return { left, right: rect?.right ?? left, top: rect ? rect.top : y, bottom: rect ? rect.bottom : y };
  }, [x, y]);
  const dismiss = (restore?: boolean) => {
    flush();
    close();
    if (restore) trigger.current?.focus({ preventScroll: true });
  };
  const style = { "--flow-label-x": x + "px", top: y, width: label ? labelWidth : undefined } as CSSProperties;
  if (readOnly) return label ? <span className="research-flow-edge-label" style={style} title={label}>{label}</span> : null;
  return <>
    <button ref={trigger} type="button" className="research-flow-edge-label nodrag nopan" style={style} aria-haspopup="dialog"
      aria-label={t("编辑连线") + " · " + relation} title={t(drag ? "拖动调整标签位置" : "编辑连线")} aria-expanded={editing} data-draggable={!!drag || undefined}
      onPointerDown={drag} onClick={event => { flush(); toggle(event.detail === 0); }} onKeyDown={event => {
        const delta = labelMovement[event.key];
        if (!move || !delta) return;
        event.preventDefault();
        event.stopPropagation();
        move(...delta);
      }}>{label || <Pencil size={12} aria-hidden="true" />}</button>
    {editing && <FlowLinkEditor panel={panel} trigger={trigger} getAnchor={getAnchor}
      label={label} labelWidth={labelWidth} rename={value => edit({ label: value })} flush={flush}
      resize={resize} straighten={straighten} reset={reset} remove={remove} dismiss={dismiss}
      side={wire.points[0].x === wire.points.at(-1)?.x ? "right" : "bottom"} />}
  </>;
}

function FlowLinkEditor({ panel, trigger, getAnchor, label, labelWidth, rename, flush, resize, straighten, reset, remove, dismiss, side }: {
  panel: React.RefObject<HTMLDivElement | null>;
  trigger: React.RefObject<HTMLButtonElement | null>;
  getAnchor: () => { left: number; right: number; top: number; bottom: number };
  label: string;
  labelWidth?: number;
  flush: () => void;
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
        onChange={event => rename(event.target.value)} onBlur={flush} onKeyDown={finishOnEnter} />
      {remove && <FlowIcon label={t("删除连线")} onClick={remove}><Trash2 size={14} /></FlowIcon>}
      <FlowIcon label={t("收起连线编辑")} onClick={() => finish(true)}><X size={14} /></FlowIcon>
    </div>
    {resize && <div className="research-flow-link-editor-row">
      <label className="research-flow-link-editor-width">
        {t("标签宽度")}
        <input ref={widthInput} data-research-commit-on-blur type="number" min={flowLabelWidth.min} max={flowLabelWidth.max} step={1}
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

