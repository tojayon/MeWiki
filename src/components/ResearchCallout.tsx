import { useLocale } from "../i18n/react.ts";
import { localizeError, t } from "../i18n/locale.ts";
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BookmarkPlus, RotateCcw, Settings2, X } from "lucide-react";
import { calloutSubtitleMaxLength, defaultCalloutAppearance, normalizeCalloutAppearance, normalizeCalloutColor, normalizeCalloutSubtitle, normalizeFrameAppearance, type CalloutAppearance, type CalloutSubtitle, type FrameAppearance, type ResearchCalloutBlock } from "../domain/researchCallout.ts";
import { researchTextEditorState } from "../domain/researchTextPlaceholders.ts";
import ResearchTextBlock from "./ResearchTextBlock.tsx";
import { useFormulaPopover } from "./useFormulaPopover.ts";
import { useSettingsDraft } from "./useSettingsDraft.ts";
import { useResolvedAppearance } from "../state/appearance.ts";
import { CALLOUT_FORMAT_NAME_LIMIT, calloutFormatNameKey, useCalloutFormats } from "../state/calloutFormats.ts";
import { useLibraryWorkspace } from "../state/LibraryWorkspaceContext.ts";
import type { ResearchNotebookBlock } from "../domain/researchNotebook.ts";
import "./ResearchCallout.css";

type CalloutPatch = Partial<Pick<ResearchCalloutBlock, "title" | "subtitle" | "text" | "appearance">>;

const borderStyles = [
  { value: "solid", label: "实线", dashes: undefined },
  { value: "dashed", label: "虚线", dashes: "5 3" },
  { value: "dashdot", label: "点划线", dashes: "7 3 1 3" },
] as const;

export function ColorField({ label, value, onChange, className = "research-callout-color-field" }: { label: string; value: string; onChange: (color: string) => void; className?: string }) {
  const hex = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (hex.current && document.activeElement !== hex.current) hex.current.value = value;
  }, [value]);
  return <label className={className}>
    <span>{label}</span>
    <span className="research-callout-color-inputs">
      <input type="color" aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} />
      <input ref={hex} data-research-commit-on-blur type="text" aria-label={`${label} HEX`} defaultValue={value} maxLength={7} spellCheck={false}
        onBlur={(event) => {
          const color = normalizeCalloutColor(event.currentTarget.value, value);
          event.currentTarget.value = color;
          if (color !== value) onChange(color);
        }}
        onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) event.currentTarget.blur(); }} />
    </span>
  </label>;
}

export function FrameAppearanceSettings({ title, appearance, defaults, trigger, onChange, onClose, children, background, footerAction, footerContent }: {
  title: string;
  appearance: Readonly<FrameAppearance>;
  defaults: Readonly<FrameAppearance>;
  trigger: HTMLButtonElement;
  onChange: (appearance: FrameAppearance) => void;
  onClose: (restoreFocus?: boolean) => void;
  children?: ReactNode;
  background?: "card" | "flow";
  footerAction?: ReactNode;
  footerContent?: ReactNode;
}) {
  useLocale();
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLElement>(trigger);
  const close = (restoreFocus = false) => {
    if (document.activeElement instanceof HTMLElement && ref.current?.contains(document.activeElement)) document.activeElement.blur();
    onClose(restoreFocus);
  };
  const getAnchor = useCallback(() => trigger.getBoundingClientRect(), [trigger]);
  useFormulaPopover({ ref, triggerRef, getAnchor, onCancel: close });
  const update = (patch: Partial<FrameAppearance>) => onChange({ ...appearance, ...patch });
  const theme = useResolvedAppearance();
  const currentBackground = useMemo(() => {
    if (!background) return "#ffffff";
    const token = background === "flow" ? "--mewiki-ui-surface-muted" : "--mewiki-ui-surface";
    return normalizeCalloutColor(getComputedStyle(trigger).getPropertyValue(token), theme === "dark" ? "#000000" : "#ffffff");
  }, [background, trigger, theme]);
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
        <label className="research-callout-width-field"><span>{t("边框粗细")}</span><span><input key={appearance.borderWidth} data-research-commit-on-blur type="number" aria-label={t("边框粗细")} min={0.5} max={6} step={0.5} defaultValue={appearance.borderWidth}
          onBlur={(event) => {
            const input = event.currentTarget;
            const borderWidth = normalizeFrameAppearance({ ...appearance, borderWidth: input.valueAsNumber }, defaults).borderWidth;
            input.value = String(borderWidth);
            if (appearance.borderWidth !== borderWidth) update({ borderWidth });
          }} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} /><small>px</small></span></label>
      </div>
    </div>
    <footer>{footerAction}<button type="button" className="research-callout-reset" onClick={() => onChange({ ...defaults })}><RotateCcw size={12} />{t("恢复默认样式")}</button></footer>
    {footerContent}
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
  onPatch: (patch: CalloutPatch) => void;
  onClose: (restoreFocus?: boolean) => void;
}) {
  const { profile } = useLibraryWorkspace();
  const { formats, save } = useCalloutFormats(profile.id);
  const [appliedFormats, setAppliedFormats] = useState(0);
  const [showFormatForm, setShowFormatForm] = useState(false);
  const [name, setName] = useState((block.title.trim() || t("提示")).slice(0, CALLOUT_FORMAT_NAME_LIMIT));
  const [includeText, setIncludeText] = useState(false);
  const [error, setError] = useState("");
  const action = useRef<HTMLButtonElement>(null);
  const existing = formats.find(item => calloutFormatNameKey(item.name) === calloutFormatNameKey(name));
  const saveFormat = () => {
    try {
      const issue = save(name, block, includeText, existing?.id);
      if (issue) setError(localizeError(issue));
      else onClose(true);
    } catch {
      setError(t("无法保存收藏格式，请检查浏览器存储。"));
    }
  };
  const apply = (value: FrameAppearance) => onPatch({ appearance: normalizeCalloutAppearance(value) });
  const updateSubtitle = (patch: Partial<CalloutSubtitle>) => onPatch({ subtitle: normalizeCalloutSubtitle({ ...block.subtitle, ...patch }) });
  const formatAction = <button ref={action} type="button" className="research-callout-reset" aria-expanded={showFormatForm}
    onClick={() => setShowFormatForm(current => !current)}><BookmarkPlus size={14} />{t("收藏格式")}</button>;
  const formatForm = showFormatForm && <form className="research-callout-format-form" onSubmit={event => { event.preventDefault(); saveFormat(); }}>
    <label className="research-callout-title-field"><span>{t("收藏名称")}</span><input autoFocus value={name} maxLength={CALLOUT_FORMAT_NAME_LIMIT} required
      onChange={event => { setName(event.target.value); setError(""); }} /></label>
    <label className="research-callout-border-toggle"><input type="checkbox" checked={includeText} onChange={event => setIncludeText(event.target.checked)} />{t("保留正文")}</label>
    {error && <p className="research-block-copy-error" role="alert">{error}</p>}
    <div className="research-callout-format-actions">
      <button type="button" className="research-callout-reset" onClick={() => { setShowFormatForm(false); action.current?.focus({ preventScroll: true }); }}>{t("取消")}</button>
      <button type="submit" className="research-callout-reset" disabled={!name.trim()}>{existing ? t("更新收藏格式") : t("保存收藏格式")}</button>
    </div>
  </form>;
  return <FrameAppearanceSettings title={t("Callout 设置")} appearance={block.appearance} defaults={defaultCalloutAppearance}
    trigger={trigger} onChange={apply} onClose={onClose} footerAction={formatAction} footerContent={formatForm}>
    {formats.length > 0 && <select className="research-callout-format-picker" aria-label={t("应用收藏格式")} value="" onChange={event => {
      const format = formats.find(item => item.id === event.target.value);
      if (!format) return;
      const { title, subtitle, appearance } = format;
      onPatch({ title, subtitle, appearance });
      setAppliedFormats(count => count + 1);
    }}>
      <option value="" disabled>{t("应用收藏格式")}</option>
      {formats.map(format => <option key={format.id} value={format.id}>{format.name}</option>)}
    </select>}
    <label className="research-callout-title-field"><span>{t("标签文字")}</span><input key={appliedFormats} aria-label={t("标签文字")} defaultValue={block.title === "提示" ? "" : block.title} placeholder={t("提示")} onChange={event => onPatch({ title: event.target.value })} /></label>
    <CalloutLabelColors appearance={block.appearance} onChange={patch => apply({ ...block.appearance, ...patch })} />
    <div className="research-callout-subtitle-settings">
      <label className="research-callout-title-field"><span>{t("副标题")}</span><input key={appliedFormats} defaultValue={block.subtitle?.text ?? ""}
        maxLength={calloutSubtitleMaxLength} onChange={event => updateSubtitle({ text: event.target.value })} /></label>
      {block.subtitle && <div className="research-callout-label-colors">
        <ColorField label={t("副标题背景色")} value={block.subtitle.backgroundColor} onChange={backgroundColor => updateSubtitle({ backgroundColor })} />
        <ColorField label={t("副标题文字色")} value={block.subtitle.color} onChange={color => updateSubtitle({ color })} />
      </div>}
    </div>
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

export function ResearchCalloutFrame({ appearance, label, subtitle, children, overlays, dropTarget }: {
  appearance: Readonly<CalloutAppearance>;
  label: ReactNode;
  subtitle?: CalloutSubtitle;
  children: ReactNode;
  overlays?: ReactNode;
  dropTarget?: { calloutBlockId: string; active?: boolean };
}) {
  const title = <span className="research-callout-label" style={{ backgroundColor: appearance.labelBackground, color: appearance.labelColor }}>{label}</span>;
  return <div className="research-callout" style={{ backgroundColor: appearance.backgroundColor }}>
    <AppearanceBorder appearance={appearance} />
    {subtitle ? <div className="research-callout-title-row">
      {title}
      <span className="research-callout-label research-callout-subtitle" style={{ backgroundColor: subtitle.backgroundColor, color: subtitle.color }}>{subtitle.text}</span>
    </div> : title}
    <div className="research-callout-body" data-research-drop-area={dropTarget ? "callout" : undefined}
      data-research-callout-block-id={dropTarget?.calloutBlockId} data-research-drop-active={dropTarget?.active || undefined}>{children}</div>
    {overlays}
  </div>;
}

export default function ResearchCallout({ block: source, readOnly, onPatch, onComplete, renderBlocks, activeDropTarget }: {
  block: ResearchCalloutBlock;
  readOnly: boolean;
  onPatch: (patch: CalloutPatch) => void;
  onComplete?: () => void;
  renderBlocks?: (blocks: ResearchNotebookBlock[]) => ReactNode;
  activeDropTarget?: boolean;
}) {
  useLocale();
  const bodyLabel = t("Callout 正文");
  const [block, edit, flush] = useSettingsDraft(source, onPatch, source.id);
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const close = (restoreFocus = false) => { flush(); if (restoreFocus) trigger?.focus({ preventScroll: true }); setTrigger(null); };
  const body = useMemo(() => {
    const text = readOnly ? source.text : researchTextEditorState(source.text, "callout").source;
    return <>
      {text.trim() && <ResearchTextBlock value={source.text} label={bodyLabel} kind="callout" readOnly={readOnly} onChange={text => onPatch({ text })} onComplete={onComplete} />}
      {renderBlocks?.(source.blocks ?? [])}
    </>;
  }, [source.text, source.blocks, readOnly, renderBlocks, onPatch, onComplete, bodyLabel]);
  const dropTarget = !readOnly && renderBlocks ? { calloutBlockId: block.id, active: activeDropTarget } : undefined;
  return <>
    <ResearchCalloutFrame appearance={block.appearance} label={block.title || t("提示")} subtitle={block.subtitle} dropTarget={dropTarget}>
      {body}
    </ResearchCalloutFrame>
    {!readOnly && <button className="research-callout-settings-button" type="button" data-ui="icon-action" aria-label={t("Callout 设置")} title={t("Callout 设置")} aria-expanded={!!trigger} onClick={event => trigger ? close() : setTrigger(event.currentTarget)}><Settings2 size={13} /></button>}
    {!readOnly && trigger && <CalloutSettings block={block} trigger={trigger} onPatch={edit} onClose={close} />}
  </>;
}
