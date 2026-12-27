export type ResearchDecorationKind = "spacer" | "pageBreak";
export interface ResearchDecorationBlock {
  id: string;
  type: "decoration";
  kind: ResearchDecorationKind;
  height?: number;
}

export function isResearchPageBreak(block: { type: string; kind?: string }) {
  return block.type === "decoration" && block.kind === "pageBreak";
}

export const defaultSpacerHeight = 48;
export const minSpacerHeight = 8;
export const maxSpacerHeight = 1200;

export function normalizeSpacerHeight(value: unknown) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(minSpacerHeight, Math.min(maxSpacerHeight, Math.round(value)))
    : defaultSpacerHeight;
}

export function createResearchDecoration(id: string, kind: ResearchDecorationKind = "spacer", height?: number): ResearchDecorationBlock {
  return { id, type: "decoration", kind, ...(kind === "spacer" ? { height: normalizeSpacerHeight(height) } : {}) };
}

const pageBreakMarkup = '<div data-mewiki="page-break" style="break-after:page;page-break-after:always"></div>';

export function serializeDecorationMarkdown(block: ResearchDecorationBlock) {
  return block.kind === "pageBreak" ? pageBreakMarkup
    : '<div data-mewiki="spacer" style="height:' + normalizeSpacerHeight(block.height) + 'px"></div>';
}

// Restore only our own exact, data-free markup. Never accept arbitrary HTML or styles.
export function parseDecorationMarkdown(markup: string, makeId: () => string) {
  if (markup === pageBreakMarkup) return createResearchDecoration(makeId(), "pageBreak");
  const spacer = /^<div data-mewiki="spacer" style="height:(\d{1,4})px"><\/div>$/.exec(markup);
  return spacer ? createResearchDecoration(makeId(), "spacer", Number(spacer[1])) : null;
}
