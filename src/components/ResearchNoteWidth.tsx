import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { minWidth, maxWidth, type NoteWidth } from "../state/useNoteWidth.ts";
import { AlignJustify, Check, FileText, MoveHorizontal, Ruler } from "lucide-react";
import { t } from "../i18n/locale.ts";
import { useLocale } from "../i18n/react.ts";
import { useFormulaPopover } from "./useFormulaPopover.ts";

const papers = [{ name: "A5", mm: 148 }, { name: "A4", mm: 210 }, { name: "A3", mm: 297 }];

export default function ResearchNoteWidth({ trigger, width, paged, onLayout, onChange, onClose }: {
  trigger: HTMLButtonElement;
  width: NoteWidth;
  paged: boolean;
  onLayout: (paged: boolean) => void;
  onChange: (next: NoteWidth) => void;
  onClose: (restoreFocus?: boolean) => void;
}) {
  useLocale();
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLElement>(trigger);
  const getAnchor = useCallback(() => trigger.getBoundingClientRect(), [trigger]);
  useFormulaPopover({ ref, triggerRef, getAnchor, onCancel: onClose });
  const [custom, setCustom] = useState(false);
  const isCustom = width !== "full" && !papers.some(paper => paper.mm === width);
  useLayoutEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>(':scope > button[aria-pressed="true"]')?.focus({ preventScroll: true });
  }, []);
  const apply = (next: NoteWidth) => { onChange(next); onClose(true); };
  const layout = (next: boolean) => { onLayout(next); onClose(true); };
  return <div ref={ref} popover="manual" className="research-note-more-menu research-note-width-panel" role="dialog" aria-label={t("笔记宽度")}>
    <div className="research-layout-switch" role="group" aria-label={t("阅读布局")}>
      <button type="button" aria-pressed={!paged} onClick={() => layout(false)}><AlignJustify size={14} />{t("连续视图")}</button>
      <button type="button" aria-pressed={paged} onClick={() => layout(true)}><FileText size={14} />{t("纸张视图")}</button>
    </div>
    <div role="separator" />
    {papers.map(({ name, mm }) => <button type="button" key={name} aria-label={name} aria-pressed={width === mm} onClick={() => apply(mm)}>
      <FileText size={15} /><span>{name}</span><small>{mm} mm</small>{width === mm && <Check size={14} />}
    </button>)}
    <button type="button" aria-pressed={width === "full"} onClick={() => apply("full")}>
      <MoveHorizontal size={15} /><span>{t("铺满可用空间")}</span>{width === "full" && <Check size={14} />}
    </button>
    <div role="separator" />
    <button type="button" aria-label={t("自定义宽度")} aria-pressed={isCustom} aria-expanded={custom} onClick={() => setCustom(value => !value)}>
      <Ruler size={15} /><span>{t("自定义宽度")}</span>{isCustom && <><small>{width} mm</small><Check size={14} /></>}
    </button>
    {custom && <form onSubmit={event => {
      event.preventDefault();
      apply(Number(new FormData(event.currentTarget).get("width")));
    }}>
      <input type="number" name="width" autoFocus required min={minWidth} max={maxWidth} step="1" defaultValue={width === "full" ? 210 : width}
        aria-label={t("笔记宽度（毫米）")} onFocus={event => event.currentTarget.select()} />
      <span>mm</span>
      <button type="submit" data-ui="icon-action" aria-label={t("应用宽度")} title={t("应用宽度")}><Check size={15} /></button>
    </form>}
  </div>;
}
