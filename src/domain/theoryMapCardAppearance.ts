export const theoryCardSides = ["top", "right", "bottom", "left"] as const;
export const theoryCardBorderStyles = ["solid", "dashed", "dotted", "double", "none"] as const;
export const theoryCardSizeLimits = { minWidth: 164, minHeight: 88, maxWidth: 2400, maxHeight: 2400 };
export const theoryCardMaxBorderWidth = 12;
const fillPattern = "^(surface|muted|blue|orange|#[0-9a-fA-F]{6})$";
const borderColorPattern = "^(neutral|accent|warning|#[0-9a-fA-F]{6})$";

export type TheoryCardSide = typeof theoryCardSides[number];
export interface TheoryCardBorder {
  style: typeof theoryCardBorderStyles[number];
  width: number;
  color: string;
}
export interface TheoryCardAppearance {
  fill: string;
  opacity: number;
  borders: Record<TheoryCardSide, TheoryCardBorder>;
}
export interface TheoryCardSize { width: number; height: number }

function fields(properties: Record<string, unknown>) {
  return { type: "object", required: Object.keys(properties), additionalProperties: false, properties };
}
const borderSchema = fields({
  style: { enum: theoryCardBorderStyles },
  width: { type: "number", minimum: 0, maximum: theoryCardMaxBorderWidth },
  color: { type: "string", pattern: borderColorPattern },
});
export const theoryMapCardPresentationFields = {
  size: fields({
    width: { type: "number", minimum: theoryCardSizeLimits.minWidth, maximum: theoryCardSizeLimits.maxWidth },
    height: { type: "number", minimum: theoryCardSizeLimits.minHeight, maximum: theoryCardSizeLimits.maxHeight },
  }),
  appearance: fields({
    fill: { type: "string", pattern: fillPattern },
    opacity: { type: "number", minimum: 0, maximum: 100 },
    borders: fields(Object.fromEntries(theoryCardSides.map(side => [side, borderSchema]))),
  }),
};

const object = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const numberIn = (value: unknown, minimum: number, maximum: number): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= minimum && value <= maximum;
const colorIn = (value: unknown, pattern: string): value is string =>
  typeof value === "string" && new RegExp(pattern).test(value);

export function normalizeTheoryCardSize(value: unknown): TheoryCardSize | undefined {
  const size = object(value);
  const { minWidth, minHeight, maxWidth, maxHeight } = theoryCardSizeLimits;
  if (numberIn(size?.width, minWidth, maxWidth) && numberIn(size?.height, minHeight, maxHeight))
    return { width: size.width, height: size.height };
}

export function normalizeTheoryCardAppearance(value: unknown): TheoryCardAppearance | undefined {
  const appearance = object(value);
  if (!colorIn(appearance?.fill, fillPattern) || !numberIn(appearance?.opacity, 0, 100)) return;
  const source = object(appearance.borders);
  const borders = {} as TheoryCardAppearance["borders"];
  for (const side of theoryCardSides) {
    const border = object(source?.[side]);
    const style = theoryCardBorderStyles.find(item => item === border?.style);
    if (!style || !numberIn(border?.width, 0, theoryCardMaxBorderWidth) || !colorIn(border?.color, borderColorPattern)) return;
    borders[side] = { style, width: border.width, color: border.color };
  }
  return { fill: appearance.fill, opacity: appearance.opacity, borders };
}

export function uniformTheoryCardAppearance(fill: string, border: TheoryCardBorder, opacity = 100): TheoryCardAppearance {
  return { fill, opacity, borders: { top: border, right: border, bottom: border, left: border } };
}

export function defaultTheoryCardAppearance(lineCard: boolean): TheoryCardAppearance {
  const appearance = uniformTheoryCardAppearance(lineCard ? "muted" : "surface", { style: "solid", width: 1, color: "neutral" });
  if (lineCard) appearance.borders.left = { style: "solid", width: 4, color: "warning" };
  return appearance;
}
