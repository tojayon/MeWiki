import type { CSSProperties } from "react";
import type { TheoryCardAppearance, TheoryCardBorder } from "../domain/theoryMapCardAppearance.ts";

const fillColors: Record<string, string> = {
  surface: "var(--mewiki-ui-surface)",
  muted: "var(--mewiki-ui-surface-muted)",
  blue: "color-mix(in srgb, var(--mewiki-ui-surface) 88%, var(--mewiki-ui-accent))",
  orange: "color-mix(in srgb, var(--mewiki-ui-surface) 86%, var(--mewiki-ui-warning))",
};
const borderColors: Record<string, string> = {
  neutral: "var(--mewiki-ui-field-border)",
  accent: "var(--mewiki-ui-accent)",
  warning: "var(--mewiki-ui-warning)",
};

function borderCss({ style, width, color }: TheoryCardBorder) {
  return `${width}px ${style} ${borderColors[color] ?? color}`;
}

export function theoryMapCardCss(appearance: TheoryCardAppearance): CSSProperties {
  const { top, right, bottom, left } = appearance.borders;
  const fill = fillColors[appearance.fill] ?? appearance.fill;
  return {
    backgroundColor: `color-mix(in srgb, ${fill} ${appearance.opacity}%, transparent)`,
    borderTop: borderCss(top),
    borderRight: borderCss(right),
    borderBottom: borderCss(bottom),
    borderLeft: borderCss(left),
  };
}
