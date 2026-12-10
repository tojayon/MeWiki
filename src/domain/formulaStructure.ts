import type { FormulaLayout, FormulaOperator, FormulaPart } from "./researchDictionary.ts";
import { additionalDelimiterPairs, formulaGroupedOperators } from "./formulaOperatorExtensions.ts";

export interface FormulaEditRegion {
  className: string;
  kind: "root" | "superscript" | "subscript" | "numerator" | "denominator" | "delimited" | "derivative" | "unary";
  start: number;
  end: number;
  depth: number;
  nodes: FormulaEditNode[];
}

export interface FormulaEditNode {
  kind: "atom" | "empty" | "fraction" | "delimited" | "derivative" | "unary" | "scripted";
  start: number;
  end: number;
  className: string;
  regions: FormulaEditRegion[];
  base?: FormulaEditNode;
  scripts?: { index: number; end: number; region?: FormulaEditRegion; fixed?: "transpose" | "inverse" }[];
}

const groupedOperators: Partial<Record<FormulaOperator, string>> = formulaGroupedOperators;
const additionalClosers = Object.values(additionalDelimiterPairs).flat();

const delimiterPairs: Partial<Record<FormulaOperator, FormulaOperator[]>> = {
  ...Object.fromEntries(Object.entries(additionalDelimiterPairs).map(([id, closers]) => [id, [...closers]])),
  leftParen: ["rightParen", "rightBracket"], leftBracket: ["rightBracket", "rightParen"], leftBrace: ["rightBrace"],
  expectationOpen: ["expectationClose"], normOpen: ["normClose", "normCloseSquared"], traceOpen: ["traceClose"], cardinalityOpen: ["cardinalityClose"],
};

export function parseFormulaStructure(parts: FormulaPart[], layout: FormulaLayout) {
  let cursor = 0;
  const regions: FormulaEditRegion[] = [];
  const ranges: { start: number; end: number }[] = [];
  const errors: string[] = [];
  const operatorAt = (index: number) => parts[index]?.type === "operator" ? parts[index].operator : undefined;
  const consumeClose = (expected: FormulaOperator[]) => {
    if (expected.includes(operatorAt(cursor)!)) cursor += 1;
    else errors.push("公式第 " + (cursor + 1) + " 项缺少匹配的结束标记");
  };
  const sequence = (kind: FormulaEditRegion["kind"], depth: number, stops: FormulaOperator[] = []): FormulaEditRegion => {
    const region: FormulaEditRegion = { className: "research-formula-region-" + regions.length, kind, start: cursor, end: cursor, depth, nodes: [] };
    regions.push(region);
    while (cursor < parts.length && !stops.includes(operatorAt(cursor)!)) {
      const start = cursor++;
      if (parts[start].type === "lineBreak" || parts[start].type === "alignmentPoint") {
        if (kind !== "root") errors.push("换行和对齐点只能放在主公式中");
        if (parts[start].type === "alignmentPoint" && layout === "centered") errors.push("居中多行公式不能包含对齐点");
      }
      const operator = operatorAt(start);
      let node: FormulaEditNode = { kind: "atom", start, end: cursor, className: "research-formula-part-" + start, regions: [] };
      if (["superscriptStart", "subscriptStart", "transpose", "inverse"].includes(operator ?? "")) {
        // TeX permits a script with an empty base at the start of a cell. It
        // belongs to that cell, never to the preceding row/column separator.
        cursor = start;
        node = { ...node, kind: "empty", end: start, className: "research-formula-empty-base-" + start };
      } else if (operator === "fractionStart") {
        const numerator = sequence("numerator", depth + 1, ["fractionDivide"]);
        consumeClose(["fractionDivide"]);
        const denominator = sequence("denominator", depth + 1, ["groupClose"]);
        consumeClose(["groupClose"]);
        node = { kind: "fraction", start, end: cursor, className: "research-formula-structure-" + start + "-" + cursor, regions: [numerator, denominator] };
        ranges.push({ start, end: cursor });
      } else if (groupedOperators[operator!] || delimiterPairs[operator!]) {
        const kind = operator === "derivativeDot" ? "derivative" : groupedOperators[operator!] ? "unary" : "delimited";
        const closers = groupedOperators[operator!] ? ["groupClose" as const] : delimiterPairs[operator!]!;
        const body = sequence(kind, depth + 1, closers);
        consumeClose(closers);
        node = { kind, start, end: cursor, className: "research-formula-structure-" + start + "-" + cursor, regions: [body] };
        ranges.push({ start, end: cursor });
      } else if (["groupClose", "fractionDivide", "rightParen", "rightBracket", "rightBrace", "expectationClose", "normClose", "normCloseSquared", "traceClose", "cardinalityClose", ...additionalClosers].includes(operator ?? "")) {
        errors.push("公式第 " + (start + 1) + " 项的结束标记没有对应结构");
      }

      const scripts: NonNullable<FormulaEditNode["scripts"]> = [];
      while (parts[start].type !== "lineBreak" && parts[start].type !== "alignmentPoint" && ["superscriptStart", "subscriptStart", "transpose", "inverse"].includes(operatorAt(cursor) ?? "")) {
        const index = cursor++;
        const scriptOperator = operatorAt(index)!;
        if (scriptOperator === "transpose" || scriptOperator === "inverse") {
          scripts.push({ index, end: cursor, fixed: scriptOperator });
        } else {
          const body = sequence(scriptOperator === "superscriptStart" ? "superscript" : "subscript", depth + 1, ["groupClose"]);
          consumeClose(["groupClose"]);
          scripts.push({ index, end: cursor, region: body });
          ranges.push({ start: index, end: cursor });
        }
      }
      if (scripts.length) {
        node = { kind: "scripted", start, end: cursor, className: "research-formula-structure-" + start + "-" + cursor, regions: [], base: node, scripts };
        ranges.push({ start, end: cursor });
      }
      region.nodes.push(node);
    }
    region.end = cursor;
    return region;
  };
  const root = sequence("root", 0);
  return { root, regions, ranges, errors };
}

const alignmentOperators = new Set<FormulaOperator>([
  "equals", "notEqual", "lessThan", "lessEqual", "greaterThan", "greaterEqual",
]);

/** Infer a visual column in rows that do not already have explicit separators. */
export function inferFormulaAlignmentPoints(
  parts: FormulaPart[],
  layout: FormulaLayout,
  root?: FormulaEditRegion,
): ReadonlySet<number> {
  const points = new Set<number>();
  if (layout !== "aligned" || !parts.some(part => part.type === "lineBreak")) return points;
  const { nodes } = root ?? parseFormulaStructure(parts, layout).root;
  let explicit = false;
  let relation: number | undefined;
  const finishRow = () => {
    if (!explicit && relation !== undefined) points.add(relation);
    explicit = false;
    relation = undefined;
  };
  for (const node of nodes) {
    const part = parts[node.start];
    if (part.type === "lineBreak") finishRow();
    else if (part.type === "alignmentPoint") explicit = true;
    else if (relation === undefined && node.kind === "atom" &&
      part.type === "operator" && alignmentOperators.has(part.operator)) relation = node.start;
  }
  finishRow();
  return points;
}
