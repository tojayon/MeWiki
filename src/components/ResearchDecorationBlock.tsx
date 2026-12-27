import { useRef, useState } from "react";
import { GripHorizontal, SeparatorHorizontal, UnfoldVertical } from "lucide-react";
import { t } from "../i18n/locale.ts";
import { useLocale } from "../i18n/react.ts";
import {
  maxSpacerHeight, minSpacerHeight, normalizeSpacerHeight,
  type ResearchDecorationBlock as Decoration,
} from "../domain/researchDecoration.ts";
import "./ResearchDecorationBlock.css";

type Props = {
  block: Decoration;
  readOnly: boolean;
  onPatch?: (patch: { height: number }) => void;
};

export default function ResearchDecorationBlock({ block, readOnly, onPatch }: Props) {
  useLocale();
  if (block.kind === "pageBreak") return (
    <div className="research-decoration-break" data-decoration-kind="pageBreak" role="separator" aria-label={t("分页符")}>
      {!readOnly && <><SeparatorHorizontal size={14} aria-hidden />{t("分页符")}</>}
    </div>
  );
  const height = normalizeSpacerHeight(block.height);
  if (readOnly) return <div className="research-decoration-spacer" data-decoration-kind="spacer" style={{ height }} aria-hidden />;
  return <SpacerEditor key={block.id} height={height} onPatch={onPatch} />;
}

function SpacerEditor({ height, onPatch }: Pick<Props, "onPatch"> & { height: number }) {
  const [draft, setDraft] = useState<string | null>(null);
  const drag = useRef<{ pointer: number; y: number; start: number } | null>(null);
  const preview = draft && Number.isFinite(Number(draft)) ? normalizeSpacerHeight(Number(draft)) : height;
  const commit = (next: number) => {
    setDraft(null);
    if (next !== height) onPatch?.({ height: next });
  };
  const cancel = () => {
    drag.current = null;
    setDraft(null);
  };
  const resize = t("拖动调整空白块高度");
  return <div className="research-decoration-spacer is-editable" data-decoration-kind="spacer" style={{ height: preview }}>
    <label className="research-decoration-size">
      <UnfoldVertical size={14} aria-hidden />
      <span>{t("空白块")}</span>
      <input type="number" min={minSpacerHeight} max={maxSpacerHeight} step={1} value={draft ?? height}
        aria-label={t("空白块高度（像素）")} data-research-commit-on-blur
        onFocus={event => event.currentTarget.select()}
        onChange={event => setDraft(event.currentTarget.value)}
        onBlur={() => commit(preview)}
        onKeyDown={event => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") { event.stopPropagation(); cancel(); }
        }} />
      <span>px</span>
    </label>
    <div className="research-decoration-grip" role="slider" tabIndex={0} aria-label={resize} title={resize}
      aria-orientation="vertical" aria-valuemin={minSpacerHeight} aria-valuemax={maxSpacerHeight} aria-valuenow={preview}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { pointer: event.pointerId, start: preview, y: event.clientY };
      }}
      onPointerMove={event => {
        const origin = drag.current;
        if (origin?.pointer === event.pointerId) setDraft(String(normalizeSpacerHeight(origin.start + event.clientY - origin.y)));
      }}
      onPointerUp={event => {
        const origin = drag.current;
        if (origin?.pointer !== event.pointerId) return;
        drag.current = null;
        commit(normalizeSpacerHeight(origin.start + event.clientY - origin.y));
      }}
      onLostPointerCapture={() => { if (drag.current) cancel(); }}
      onPointerCancel={cancel}
      onKeyDown={event => {
        const step = event.shiftKey ? 10 : 1;
        if (event.key === "Escape") { event.stopPropagation(); cancel(); return; }
        const next = { ArrowUp: height + step, ArrowDown: height - step, Home: minSpacerHeight, End: maxSpacerHeight }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        commit(normalizeSpacerHeight(next));
      }}>
      <GripHorizontal size={15} aria-hidden />
    </div>
  </div>;
}
