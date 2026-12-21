import { formulaOperators, resolveSymbolEntry, type FormulaLayout, type FormulaOperator, type FormulaPart, type ResearchSymbolEntry } from "./researchDictionary.ts";
import { additionalDelimiterPairs, formulaGroupedOperators, formulaLargeOperators } from "./formulaOperatorExtensions.ts";
import { joinFormulaTex } from "./formulaLatex.ts";
import { inferFormulaAlignmentPoints, parseFormulaStructure, type FormulaEditNode, type FormulaEditRegion } from "./formulaStructure.ts";

export type { FormulaEditNode, FormulaEditRegion } from "./formulaStructure.ts";

export interface FormulaEditModel {
  tex: string;
  root: FormulaEditRegion;
  cells: { className: string; row: number; column: number; start: number; end: number; nodes: FormulaEditNode[] }[];
  regions: FormulaEditRegion[];
  targets: { index: number; selector: string }[];
  ranges: { start: number; end: number }[];
  positions: number[];
  errors: string[];
}

export interface FormulaCaretRect {
  position: number;
  x: number;
  top: number;
  height: number;
  depth: number;
}

const operatorTex = new Map(formulaOperators.map((item) => [item.id, item.tex]));
const additionalClosers = Object.values(additionalDelimiterPairs).flat();
const pairedInsertions: Partial<Record<FormulaOperator, FormulaOperator[]>> = {
  ...Object.fromEntries(Object.keys(formulaGroupedOperators).map(id => [id, [id, "groupClose"]])),
  ...Object.fromEntries(Object.entries(additionalDelimiterPairs).map(([id, closers]) => [id, [id, closers[0]]])),
  leftParen: ["leftParen", "rightParen"], leftBracket: ["leftBracket", "rightBracket"], leftBrace: ["leftBrace", "rightBrace"],
  expectationOpen: ["expectationOpen", "expectationClose"], normOpen: ["normOpen", "normClose"], traceOpen: ["traceOpen", "traceClose"], cardinalityOpen: ["cardinalityOpen", "cardinalityClose"],
  fractionStart: ["fractionStart", "fractionDivide", "groupClose"], superscriptStart: ["superscriptStart", "groupClose"],
  subscriptStart: ["subscriptStart", "groupClose"], derivativeDot: ["derivativeDot", "groupClose"],
};

export const formulaInsertionOperators = formulaOperators.filter((item) =>
  !["groupClose", "fractionDivide", "rightParen", "rightBracket", "rightBrace", "expectationClose", "normClose", "normCloseSquared", "traceClose", "cardinalityClose", ...additionalClosers].includes(item.id),
);

/** Keep limits and exponents attached to their bases while annotating complete math structures. */
export function buildFormulaEditModel(parts: FormulaPart[], symbols: ResearchSymbolEntry[], layout: FormulaLayout = "aligned"): FormulaEditModel {
  const targets: FormulaEditModel["targets"] = [];
  const operatorAt = (index: number) => parts[index]?.type === "operator" ? parts[index].operator : undefined;
  const texAt = (index: number) => {
    const part = parts[index];
    if (part?.type === "lineBreak") return "\\\\";
    if (part?.type === "alignmentPoint") return layout === "centered" ? "" : "&";
    if (part?.type === "operator") return operatorTex.get(part.operator) ?? "";
    if (part?.type === "latex") return `{${part.tex}}`;
    const entry = part?.type === "symbol" ? symbols.find((item) => item.id === part.entryId) : undefined;
    return entry && part?.type === "symbol" ? resolveSymbolEntry(entry, part.bindings).tex : "\\color{#bb243b}{?}";
  };
  const { root, regions, ranges, errors } = parseFormulaStructure(parts, layout);
  // Layout separators belong to the root AST, but each visual cell needs its
  // own box. In particular, trailing and consecutive empty rows have no atom
  // from which the editor could otherwise measure a caret.
  const cells: FormulaEditModel["cells"] = [];
  const alignmentPoints = inferFormulaAlignmentPoints(parts, layout, root);
  let cell: FormulaEditModel["cells"][number] = { className: "research-formula-cell-0", row: 0, column: 0, start: 0, end: 0, nodes: [] };
  const splitCell = (end: number, start: number, newline: boolean) => {
    cell.end = end;
    cells.push(cell);
    cell = {
      className: "research-formula-cell-" + cells.length,
      row: cell.row + (newline ? 1 : 0),
      column: newline ? 0 : cell.column + 1,
      start,
      end: start,
      nodes: [],
    };
  };
  for (const node of root.nodes) {
    const part = parts[node.start];
    if (part.type === "lineBreak" || part.type === "alignmentPoint") {
      splitCell(node.start, node.end, part.type === "lineBreak");
    } else {
      if (alignmentPoints.has(node.start)) splitCell(node.start, node.start, false);
      cell.nodes.push(node);
    }
  }
  cell.end = root.end;
  cells.push(cell);
  const wrap = (className: string, tex: string) => "\\htmlClass{" + className + "}{" + tex + "}";
  const markPart = (index: number, tex: string) => {
    targets.push({ index, selector: ".research-formula-part-" + index });
    return wrap("research-formula-part-" + index, tex);
  };
  const renderRegion = (region: FormulaEditRegion): string => {
    if (region.kind === "root") {
      const body = cells.map((cell, index) => {
        const separator = !index ? "" : cell.row !== cells[index - 1].row ? "\\\\" : layout === "centered" ? "" : "&";
        const explicit = separator === "&" && parts[cell.start - 1]?.type === "alignmentPoint";
        const className = cell.className + (explicit ? " research-formula-explicit-alignment" : "");
        return separator + wrap(className, joinFormulaTex(cell.nodes.map((node) => renderNode(node))) || "\\vphantom{x}\\mkern4mu");
      }).join("");
      const environment = layout === "centered" ? "gathered" : "aligned";
      return wrap(region.className, cells.length > 1 ? `\\begin{${environment}}${body}\\end{${environment}}` : body);
    }
    const body = joinFormulaTex(region.nodes.map((node) => renderNode(node))) || "\\vphantom{x}\\mkern4mu";
    // A middle delimiter must remain at the TeX group level of its left/right delimiters.
    return region.kind === "delimited" ? body : wrap(region.className, body);
  };
  const renderNode = (node: FormulaEditNode, bareLargeOperator = false): string => {
    if (node.kind === "empty") return "{}";
    if (node.kind === "atom") {
      if (parts[node.start].type === "lineBreak" || parts[node.start].type === "alignmentPoint") return texAt(node.start);
      if (operatorAt(node.start) === "conditionalBar" || operatorAt(node.start) === "juxtapose") return texAt(node.start);
      if (bareLargeOperator) return texAt(node.start);
      return markPart(node.start, texAt(node.start));
    }
    if (node.kind === "scripted") {
      const baseNode = node.base!;
      const operator = operatorAt(node.start);
      const largeOperator = baseNode.kind === "atom" && formulaLargeOperators.has(operator ?? "");
      // KaTeX must see the brace itself as the script base to center its label.
      // Keep the caret marker inside the brace argument for this pairing only.
      const script = node.scripts!.length === 1 ? node.scripts![0] : undefined;
      const braceLabel = baseNode.kind === "unary" && (
        (operator === "underbraceAccent" && script?.region?.kind === "subscript") ||
        (operator === "overbraceAccent" && (script?.region?.kind === "superscript" || script?.fixed))
      );
      const base = braceLabel
        ? texAt(node.start) + wrap(baseNode.className, renderRegion(baseNode.regions[0])) + "}"
        : renderNode(baseNode, largeOperator);
      if (largeOperator) targets.push({ index: node.start, selector: "." + node.className + " .op-symbol, ." + node.className + " > .mop" });
      const scripts = node.scripts!.map((script) => {
        if (script.fixed) return "^{" + markPart(script.index, script.fixed === "transpose" ? "\\mathsf T" : "-1") + "}";
        return (script.region!.kind === "superscript" ? "^{" : "_{") + renderRegion(script.region!) + "}";
      }).join("");
      return wrap(node.className, base + scripts);
    }
    if (node.kind === "fraction") {
      return wrap(node.className, "\\frac{" + renderRegion(node.regions[0]) + "}{" + renderRegion(node.regions[1]) + "}");
    }
    if (node.kind === "derivative" || node.kind === "unary") {
      return wrap(node.className, texAt(node.start) + renderRegion(node.regions[0]) + "}");
    }
    targets.push({ index: node.start, selector: "." + node.className + " > .minner > .mopen, ." + node.className + " > .mopen" });
    targets.push({ index: node.end - 1, selector: "." + node.className + " > .minner > .mclose, ." + node.className + " > .mclose" });
    return wrap(node.className, texAt(node.start) + renderRegion(node.regions[0]) + texAt(node.end - 1));
  };
  return { tex: renderRegion(root), root, cells, regions, targets, ranges, positions: Array.from({ length: parts.length + 1 }, (_, index) => index), errors };
}

export function insertFormulaPart(parts: FormulaPart[], position: number, part: FormulaPart) {
  const at = Math.max(0, Math.min(parts.length, position));
  const operators = part.type === "operator" ? pairedInsertions[part.operator] : undefined;
  const inserted: FormulaPart[] = operators
    ? operators.map((operator) => ({ type: "operator", operator }))
    : [part.type === "symbol" ? { ...part, bindings: { ...part.bindings } } : { ...part }];
  return { parts: [...parts.slice(0, at), ...inserted, ...parts.slice(at)], caret: at + 1 };
}

export function removeFormulaPart(parts: FormulaPart[], index: number) {
  if (index < 0 || index >= parts.length) return { parts, caret: Math.max(0, Math.min(parts.length, index)) };
  const model = buildFormulaEditModel(parts, []);
  const part = parts[index];
  const structural = part.type === "operator" && (
    pairedInsertions[part.operator] || ["groupClose", "fractionDivide", "rightParen", "rightBracket", "rightBrace", "expectationClose", "normClose", "normCloseSquared", "traceClose", "cardinalityClose", ...additionalClosers].includes(part.operator)
  );
  const range = model.ranges
    .filter((range) => structural ? range.start <= index && index < range.end : range.start === index)
    .sort((a, b) => a.end - a.start - (b.end - b.start))[0];
  const start = range?.start ?? index;
  const end = range?.end ?? index + 1;
  return { parts: [...parts.slice(0, start), ...parts.slice(end)], caret: start };
}

export function nearestFormulaCaret(candidates: FormulaCaretRect[], point: { x: number; y: number }) {
  let nearest: FormulaCaretRect | undefined;
  let best = Infinity;
  for (const candidate of candidates) {
    const dy = Math.max(candidate.top - point.y, point.y - candidate.top - candidate.height, 0);
    const distance = (candidate.x - point.x) ** 2 + (dy * 3) ** 2;
    if (distance < best || (distance === best && candidate.depth > (nearest?.depth ?? -1))) {
      nearest = candidate;
      best = distance;
    }
  }
  return nearest;
}
