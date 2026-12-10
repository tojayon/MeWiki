import { useState } from "react";
import { t } from "../i18n/locale.ts";
import { useLocale } from "../i18n/react.ts";
import { useResolvedAppearance } from "../state/appearance.ts";
import {
  defaultTheoryCardAppearance,
  theoryCardBorderStyles,
  theoryCardMaxBorderWidth,
  theoryCardSides,
  uniformTheoryCardAppearance,
  type TheoryCardAppearance,
  type TheoryCardBorder,
  type TheoryCardSide,
} from "../domain/theoryMapCardAppearance.ts";
import DeviceInspectorModal from "./DeviceInspectorModal.tsx";
import { theoryMapCardCss } from "./theoryMapCardCss.ts";

const sideLabels = { top: "上边框", right: "右边框", bottom: "下边框", left: "左边框" } as const;
const styleLabels = { solid: "实线", dashed: "虚线", dotted: "点线", double: "双线", none: "无边框" } as const;
const pickerColors: Record<"light" | "dark", Record<string, string>> = {
  light: { surface: "#ffffff", muted: "#f2f4f7", blue: "#e1e7ef", orange: "#eee7de", neutral: "#b3c2d8", accent: "#01357c", warning: "#865710" },
  dark: { surface: "#1d2024", muted: "#202328", blue: "#1a303d", orange: "#3b3529", neutral: "#414953", accent: "#00a9f3", warning: "#f5b84a" },
};

export default function TheoryMapCardStyle({ initial, lineCard, onSave, onClose }: {
  initial?: TheoryCardAppearance;
  lineCard: boolean;
  onSave: (value: TheoryCardAppearance | undefined) => void;
  onClose: () => void;
}) {
  useLocale();
  const mode = useResolvedAppearance();
  const [draft, setDraft] = useState(initial);
  const defaultStyle = defaultTheoryCardAppearance(lineCard);
  const appearance = draft ?? defaultStyle;
  const presets = [
    { label: t("恢复默认样式"), style: undefined },
    { label: t("蓝色强调"), style: uniformTheoryCardAppearance("blue", { style: "solid", width: 2, color: "accent" }) },
    { label: t("暖色便签"), style: uniformTheoryCardAppearance("orange", { style: "solid", width: 1, color: "warning" }) },
    { label: t("透明虚线"), style: uniformTheoryCardAppearance("surface", { style: "dashed", width: 2, color: "neutral" }, 0) },
  ];
  const colorInput = (color: string) => pickerColors[mode][color] ?? color;
  const patchBorder = (side: TheoryCardSide, patch: Partial<TheoryCardBorder>) =>
    setDraft(current => {
      const style = current ?? defaultStyle;
      return { ...style, borders: { ...style.borders, [side]: { ...style.borders[side], ...patch } } };
    });
  return <DeviceInspectorModal open title={t("卡片样式")} className="theory-card-style-dialog" onClose={onClose} testId="theory-card-style">
    <form className="theory-card-style-form" onSubmit={event => { event.preventDefault(); onSave(draft); }}>
      <fieldset className="theory-card-presets">
        <legend>{t("预设样式")}</legend>
        {presets.map(({ label, style }) => <button type="button" key={label} onClick={() => setDraft(style)}>
          <span aria-hidden="true" style={theoryMapCardCss(style ?? defaultStyle)} />{label}
        </button>)}
      </fieldset>
      <div className="theory-card-style-preview" aria-hidden="true">
        <div style={theoryMapCardCss(appearance)}>{t("卡片样式预览")}</div>
      </div>
      <div className="theory-card-style-background">
        <label>{t("背景颜色")}<input type="color" value={colorInput(appearance.fill)} onChange={event => setDraft({ ...appearance, fill: event.target.value })} /></label>
        <label>{t("背景透明度")}<input type="range" min={0} max={100} step={1} value={100 - appearance.opacity} onChange={event => setDraft({ ...appearance, opacity: 100 - event.target.valueAsNumber })} /></label>
        <output>{100 - appearance.opacity}%</output>
      </div>
      <fieldset className="theory-card-borders">
        <legend>{t("边框")}</legend>
        <div className="theory-card-border-grid">
          <span aria-hidden="true" />
          <span>{t("边框样式")}</span><span>{t("边框粗细")} (px)</span><span>{t("颜色")}</span>
          {theoryCardSides.map(side => {
            const border = appearance.borders[side];
            const label = t(sideLabels[side]);
            return <div className="theory-card-border-row" key={side} role="group" aria-label={label}>
              <span>{label}</span>
              <select aria-label={t("边框样式")} value={border.style} onChange={event => patchBorder(side, { style: event.target.value as TheoryCardBorder["style"] })}>
                {theoryCardBorderStyles.map(style => <option key={style} value={style}>{t(styleLabels[style])}</option>)}
              </select>
              <input aria-label={t("边框粗细")} type="number" min={0} max={theoryCardMaxBorderWidth} step={0.5} value={border.width}
                onChange={event => {
                  const value = event.target.valueAsNumber;
                  if (Number.isFinite(value)) patchBorder(side, { width: Math.max(0, Math.min(theoryCardMaxBorderWidth, value)) });
                }} />
              <input aria-label={t("边框颜色")} type="color" value={colorInput(border.color)} onChange={event => patchBorder(side, { color: event.target.value })} />
            </div>;
          })}
        </div>
      </fieldset>
      <div className="theory-document-confirm-actions">
        <button type="button" onClick={onClose}>{t("取消")}</button>
        <button type="submit">{t("保存样式")}</button>
      </div>
    </form>
  </DeviceInspectorModal>;
}
