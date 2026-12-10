import { useRef, useState, type PointerEvent } from "react";
import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, Handle, Position, useReactFlow, type Edge, type EdgeProps } from "@xyflow/react";
import { flowPorts, flowRouteShifts, flowWireOffsetLimit, flowWireSegmentLimit, type ResearchFlowEdge } from "../domain/researchFlow.ts";
import { t } from "../i18n/locale.ts";
import { useLocale } from "../i18n/react.ts";
import FlowWireLabel from "./ResearchFlowWireLabel.tsx";
import { planFlowWireDrag, positionFlowWire, straightenFlowWire } from "./researchFlowWires.ts";

const positions = { top: Position.Top, right: Position.Right, bottom: Position.Bottom, left: Position.Left };
const portNames = { top: "上方连接点", right: "右侧连接点", bottom: "下方连接点", left: "左侧连接点" } as const;

export function TheoryMapCardPorts({ visible, editable }: { visible: boolean; editable: boolean }) {
  useLocale();
  return flowPorts.map(side => <Handle
    key={side} id={side} type="source" position={positions[side]}
    className="theory-card-port nodrag nopan" data-visible={editable && visible}
    isConnectable={editable}
    tabIndex={editable && visible ? 0 : -1}
    role="button" aria-label={t(portNames[side])} aria-hidden={!editable || !visible}
    onKeyDown={event => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.click();
    }}
  />);
}

type WirePosition = Pick<ResearchFlowEdge, "routeShift" | "routeShifts" | "labelOffset">;
type Wire = ReturnType<typeof positionFlowWire>;
export type CardFlowEdge = Edge<{
  connection: ResearchFlowEdge;
  wire?: Wire;
  relation: string;
  readOnly: boolean;
  editing: boolean;
  onEdit: () => void;
  onClose: () => void;
  onPatch: (patch: Partial<ResearchFlowEdge>) => void;
  onRemove: () => void;
}, "card">;

type Drag = {
  pointer: number;
  x: number;
  y: number;
  zoom: number;
  plan: (dx: number, dy: number) => WirePosition | undefined;
  patch?: WirePosition;
};
const wireOffset = (value: number) => Math.max(-flowWireOffsetLimit, Math.min(flowWireOffsetLimit, Math.round(value)));

export default function TheoryMapCardEdge(props: EdgeProps<CardFlowEdge>) {
  const flow = useReactFlow();
  const drag = useRef<Drag | null>(null);
  const suppressClick = useRef(false);
  const [preview, setPreview] = useState<WirePosition>();
  const { id, data, markerEnd, selected } = props;
  if (!data) return null;
  const { wire, connection, editing, readOnly, onEdit, onClose, onPatch, onRemove } = data;
  const drawn = preview && wire ? positionFlowWire(wire.base, { ...connection, ...preview }) : wire;
  const [fallback, labelX, labelY] = getSmoothStepPath(props);
  const label = drawn ?? {
    edge: connection, points: [{ x: props.sourceX, y: props.sourceY }, { x: props.targetX, y: props.targetY }],
    label: { x: labelX + (connection.labelOffset?.x ?? 0), y: labelY + (connection.labelOffset?.y ?? 0) },
  };

  const startDrag = (event: PointerEvent<Element>, plan: Drag["plan"]) => {
    if (readOnly || !event.isPrimary || event.button !== 0 || drag.current) return;
    event.stopPropagation();
    suppressClick.current = false;
    drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, zoom: flow.getZoom(), plan };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const trackDrag = (event: PointerEvent<Element>) => {
    const active = drag.current;
    if (!active || active.pointer !== event.pointerId) return;
    const x = event.clientX - active.x, y = event.clientY - active.y;
    if (!suppressClick.current && Math.hypot(x, y) < 4) return;
    suppressClick.current = true;
    active.patch = active.plan(x / active.zoom, y / active.zoom);
    setPreview(active.patch);
  };
  const finishDrag = (event: PointerEvent<Element>, save: boolean) => {
    const active = drag.current;
    if (!active || active.pointer !== event.pointerId) return;
    drag.current = null;
    setPreview(undefined);
    if (save && active.patch && !readOnly) onPatch(active.patch);
  };
  const pointerEvents = {
    onPointerMove: trackDrag,
    onPointerUp: (event: PointerEvent<Element>) => finishDrag(event, true),
    onPointerCancel: (event: PointerEvent<Element>) => finishDrag(event, false),
    onLostPointerCapture: (event: PointerEvent<Element>) => finishDrag(event, false),
  };
  const labelOffset = (dx: number, dy: number) => ({
    labelOffset: { x: wireOffset((connection.labelOffset?.x ?? 0) + dx), y: wireOffset((connection.labelOffset?.y ?? 0) + dy) },
  });
  const savedShifts = wire ? flowRouteShifts(connection).slice(0, wire.appliedShifts) : [];
  const straightening = editing && wire ? straightenFlowWire(wire) : [];

  return <>
    <BaseEdge id={id} path={drawn?.path ?? fallback} markerEnd={markerEnd} interactionWidth={14}
      style={{ stroke: "var(--mewiki-ui-accent)", strokeWidth: selected ? 2.6 : 1.8 }} />
    {!readOnly && wire && <g {...pointerEvents}>
      {wire.segments.map(segment => <line key={segment.index} className="theory-card-wire-hit nopan"
        data-axis={segment.axis} x1={segment.start.x} y1={segment.start.y} x2={segment.end.x} y2={segment.end.y}
        onPointerDown={event => startDrag(event, (dx, dy) => {
          if (savedShifts.length >= flowWireSegmentLimit) return;
          const shift = planFlowWireDrag(wire, segment.index, wireOffset(segment.axis === "horizontal" ? dy : dx));
          if (shift) return { routeShift: undefined, routeShifts: [...savedShifts, shift] };
        })}
        onClick={event => {
          event.stopPropagation();
          if (!suppressClick.current) onEdit();
        }}
      />)}
    </g>}
    <EdgeLabelRenderer>
      <div className="theory-card-edge-label-host nopan" {...pointerEvents} onClick={event => event.stopPropagation()}>
        <FlowWireLabel wire={label} relation={data.relation} readOnly={readOnly} editing={editing}
          toggle={byKeyboard => {
            if (byKeyboard || !suppressClick.current) (editing ? onClose : onEdit)();
          }}
          close={onClose} rename={text => onPatch({ label: text })}
          resize={width => onPatch({ labelWidth: width })}
          drag={event => startDrag(event, labelOffset)}
          move={(dx, dy) => onPatch(labelOffset(dx, dy))}
          straighten={straightening.length ? () => onPatch({ routeShift: undefined, routeShifts: [...savedShifts, ...straightening] }) : undefined}
          reset={flowRouteShifts(connection).length || connection.labelOffset ? () => onPatch({
            routeShift: undefined, routeShifts: undefined, labelOffset: undefined,
          }) : undefined}
          remove={onRemove}
        />
      </div>
    </EdgeLabelRenderer>
  </>;
}
