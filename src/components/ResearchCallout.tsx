import { useLocale } from "../i18n/react.ts";
import { t } from "../i18n/locale.ts";
import { useRef, useState, type ReactNode } from "react";
import { RotateCcw, Settings2, X } from "lucide-react";
import { defaultCalloutAppearance, normalizeCalloutAppearance, normalizeCalloutColor, normalizeFrameAppearance, type CalloutAppearance, type FrameAppearance, type ResearchCalloutBlock } from "../domain/researchCallout.ts";
import ResearchTextBlock from "./ResearchTextBlock.tsx";
import { useFormulaPopover } from "./useFormulaPopover.ts";
import "./ResearchCallout.css";

const borderStyles = [
  { value: "solid", label: "实线", dashes: undefined },
  { value: "dashed", label: "虚线", dashes: "5 3" },
  { value: "dashdot", label: "点划线", dashes: "7 3 1 3" },
] as const;

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (color: string) => void }) {
  useLocale();
  return <label className="research-callout-color-field">
    <span>{label}</span>
    <span className="research-callout-color-inputs">
      <input type="color" aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} />
      <input key={value} type="text" aria-label={`${label} HEX`} defaultValue={value} maxLength={7} spellCheck={false}
        onBlur={(event) => {
          const color = normalizeCalloutColor(event.currentTarget.value, value);
          event.currentTarget.value = color;
          if (color !== value) onChange(color);
        }}
        onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} />
    </span>
  </label>;
}

export function FrameAppearanceSettings({ title, appearance, defaults, trigger, onChange, onClose, children, background }: {
  title: string;
  appearance: Readonly<FrameAppearance>;
  defaults: Readonly<FrameAppearance>;
  trigger: HTMLButtonElement;
  onChange: (appearance: FrameAppearance) => void;
  onClose: (restoreFocus?: boolean) => void;
  children?: ReactNode;
  background?: "card" | "flow";
}) {
  useLocale();
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLElement>(trigger);
  const close = (restoreFocus = false) => {
    if (document.activeElement instanceof HTMLElement && ref.current?.contains(document.activeElement)) document.activeElement.blur();
    onClose(restoreFocus);
  };
  useFormulaPopover({ ref, triggerRef, getAnchor: () => trigger.getBoundingClientRect(), onCancel: close });
  const update = (patch: Partial<FrameAppearance>) => onChange({ ...appearance, ...patch });
  const backgroundToken = background === "flow" ? "--mewiki-ui-surface-muted" : "--mewiki-ui-surface";
  const currentBackground = normalizeCalloutColor(getComputedStyle(trigger).getPropertyValue(backgroundToken), "#ffffff");
  return <div ref={ref} className="research-callout-settings" popover="manual" role="dialog" aria-label={title}>
    <header><strong>{title}</strong><button type="button" data-ui="icon-action" aria-label={title === t("Callout 设置") ? t("关闭 Callout 设置") : t("关闭")} title={t("关闭")} onClick={() => close(true)}><X size={14} /></button></header>
    {children}
    {background && <div className="research-callout-background">
      <ColorField label={t("内容背景色")} value={appearance.backgroundColor ?? currentBackground}
        onChange={backgroundColor => { if (appearance.backgroundColor !== backgroundColor) update({ backgroundColor }); }} />
      {appearance.backgroundColor && <button type="button" data-ui="icon-action" aria-label={t("恢复默认背景色")} title={t("恢复默认背景色")}
        onClick={() => update({ backgroundColor: undefined })}><RotateCcw size={14} /></button>}
    </div>}
    <div className="research-callout-border-settings">
      {background && <label className="research-callout-border-toggle">
        <input type="checkbox" checked={!appearance.borderHidden} onChange={event => update({ borderHidden: !event.target.checked })} />{t("显示边框")}
      </label>}
      <div role="group" aria-label={t("边框线型")} className="research-callout-line-field"><span>{t("边框线型")}</span><div className="research-callout-border-options">
        {borderStyles.map((style) => <button key={style.value} type="button" aria-label={t(style.label)} aria-pressed={appearance.borderStyle === style.value} onClick={() => update({ borderStyle: style.value })}>
          <svg viewBox="0 0 44 8" aria-hidden="true"><line x1="1" y1="4" x2="43" y2="4" stroke="currentColor" strokeWidth="1.5" strokeDasharray={style.dashes} /></svg><span>{t(style.label)}</span>
        </button>)}
      </div></div>
      <div className="research-callout-border-values">
        <ColorField label={t("边框颜色")} value={appearance.borderColor} onChange={borderColor => { if (appearance.borderColor !== borderColor) update({ borderColor }); }} />
        <label className="research-callout-width-field"><span>{t("边框粗细")}</span><span><input key={appearance.borderWidth} type="number" aria-label={t("边框粗细")} min={0.5} max={6} step={0.5} defaultValue={appearance.borderWidth}
          onBlur={(event) => {
            const input = event.currentTarget;
            const borderWidth = normalizeFrameAppearance({ ...appearance, borderWidth: input.valueAsNumber }, defaults).borderWidth;
            input.value = String(borderWidth);
            if (appearance.borderWidth !== borderWidth) update({ borderWidth });
          }} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} /><small>px</small></span></label>
      </div>
    </div>
    <footer><button type="button" className="research-callout-reset" onClick={() => onChange({ ...defaults })}><RotateCcw size={12} />{t("恢复默认样式")}</button></footer>
  </div>;
}

export function CalloutLabelColors({ appearance, onChange }: {
  appearance: Readonly<CalloutAppearance>;
  onChange: (change: Partial<Pick<CalloutAppearance, "labelColor" | "labelBackground">>) => void;
}) {
  return <div className="research-callout-label-colors">
    <ColorField label={t("标签背景色")} value={appearance.labelBackground} onChange={labelBackground => { if (appearance.labelBackground !== labelBackground) onChange({ labelBackground }); }} />
    <ColorField label={t("标签文字色")} value={appearance.labelColor} onChange={labelColor => { if (appearance.labelColor !== labelColor) onChange({ labelColor }); }} />
  </div>;
}

function CalloutSettings({ block, trigger, onPatch, onClose }: {
  block: ResearchCalloutBlock;
  trigger: HTMLButtonElement;
  onPatch: (patch: Partial<Pick<ResearchCalloutBlock, "title" | "text" | "appearance">>) => void;
  onClose: (restoreFocus?: boolean) => void;
}) {
  const apply = (value: FrameAppearance) => onPatch({ appearance: normalizeCalloutAppearance(value) });
  return <FrameAppearanceSettings title={t("Callout 设置")} appearance={block.appearance} defaults={defaultCalloutAppearance}
    trigger={trigger} onChange={apply} onClose={onClose}>
    <label className="research-callout-title-field"><span>{t("标签文字")}</span><input aria-label={t("标签文字")} defaultValue={block.title === "提示" ? "" : block.title} placeholder={t("提示")} onChange={event => onPatch({ title: event.target.value })} /></label>
    <CalloutLabelColors appearance={block.appearance} onChange={patch => apply({ ...block.appearance, ...patch })} />
  </FrameAppearanceSettings>;
}

export function AppearanceBorder({ appearance }: { appearance: Readonly<FrameAppearance> }) {
  const width = appearance.borderWidth;
  const size = `calc(100% - ${width}px)`;
  const dasharray = appearance.borderStyle === "dashdot" ? [7 * width, 3 * width, width, 3 * width].join(" ")
    : appearance.borderStyle === "dashed" ? [5 * width, 3 * width].join(" ") : undefined;
  // Chromium 134 can retain a stale viewport size for calc() on the SVG rect itself.
  return appearance.borderHidden ? null : <svg className="research-callout-border" aria-hidden="true"
    style={{ inset: width / 2, width: size, height: size }}>
    <rect width="100%" height="100%" rx={Math.max(0, 4 - width / 2)} fill="none" stroke={appearance.borderColor} strokeWidth={width} strokeDasharray={dasharray} />
  </svg>;
}

export function ResearchCalloutFrame({ appearance, label, children, overlays }: {
  appearance: Readonly<CalloutAppearance>;
  label: ReactNode;
  children: ReactNode;
  overlays?: ReactNode;
}) {
  return <div className="research-callout" style={{ backgroundColor: appearance.backgroundColor }}>
    <AppearanceBorder appearance={appearance} />
    <span className="research-callout-label" style={{ backgroundColor: appearance.labelBackground, color: appearance.labelColor }}>{label}</span>
    <div className="research-callout-body">{children}</div>
    {overlays}
  </div>;
}

export default function ResearchCallout({ block, readOnly, onPatch, onComplete }: {
  block: ResearchCalloutBlock;
  readOnly: boolean;
  onPatch: (patch: Partial<Pick<ResearchCalloutBlock, "title" | "text" | "appearance">>) => void;
  onComplete?: () => void;
}) {
  useLocale();
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const close = (restoreFocus = false) => { if (restoreFocus) trigger?.focus({ preventScroll: true }); setTrigger(null); };
  return <>
    <ResearchCalloutFrame appearance={block.appearance} label={block.title || t("提示")}>
      <ResearchTextBlock value={block.text} label={t("Callout 正文")} kind="callout" readOnly={readOnly} onChange={(text) => onPatch({ text })} onComplete={onComplete} />
    </ResearchCalloutFrame>
    {!readOnly && <button className="research-callout-settings-button" type="button" data-ui="icon-action" aria-label={t("Callout 设置")} title={t("Callout 设置")} aria-expanded={!!trigger} onClick={(event) => setTrigger(trigger ? null : event.currentTarget)}><Settings2 size={13} /></button>}
    {!readOnly && trigger && <CalloutSettings block={block} trigger={trigger} onPatch={onPatch} onClose={close} />}
  </>;
}
