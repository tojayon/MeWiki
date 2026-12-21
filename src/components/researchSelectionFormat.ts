import { toggleMark } from "prosemirror-commands";
import { closeHistory } from "prosemirror-history";
import { TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";

export type ResearchSelectionFormat = "strong" | "em" | "strike" | "highlight" | "code";
export const editorsByElement = new WeakMap<HTMLElement, EditorView>();
export const locationPickers = new WeakMap<EditorView, (from: number, to: number) => void>();

/** Never replace an embedded reference, formula, or mixed formatting with a single label. */
export function researchLocationSelection(range: Range) {
  const view = researchSelectionEditor(range);
  if (!view || view.isDestroyed) return;
  const from = view.posAtDOM(range.startContainer, range.startOffset);
  const to = view.posAtDOM(range.endContainer, range.endOffset);
  if (from >= to || !view.state.doc.resolve(from).sameParent(view.state.doc.resolve(to))) return;
  const part = view.state.doc.slice(from, to).content;
  if (part.childCount !== 1 || !part.firstChild?.isText || !part.firstChild.text?.trim() ||
      view.state.doc.resolve(from).parent.type.spec.code || part.firstChild.marks.some(mark => ["link", "code"].includes(mark.type.name))) return;
  const begin = locationPickers.get(view);
  return begin && (() => begin(from, to));
}

export function researchSelectionEditor(range: Range) {
  const start = range.startContainer;
  const element = (start instanceof Element ? start : start.parentElement)?.closest<HTMLElement>(".research-reference-content");
  if (!element?.contains(range.endContainer)) return;
  return editorsByElement.get(element);
}

export function researchSelectionFormat(view: EditorView, range: Range, format: ResearchSelectionFormat, apply = false) {
  const type = view.state.schema.marks[format];
  const from = view.posAtDOM(range.startContainer, range.startOffset);
  const to = view.posAtDOM(range.endContainer, range.endOffset);
  if (from >= to) return;
  const tr = view.state.tr.setSelection(TextSelection.between(view.state.doc.resolve(from), view.state.doc.resolve(to)));
  const state = view.state.apply(tr);
  const command = toggleMark(type, null, { enterInlineAtoms: false });
  let allowed = true;
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.spec.code || (format === "code" && node.isInline && node.isAtom && pos >= from && pos < to)) allowed = false;
    if (format !== "code" && node.isText && state.schema.marks.code.isInSet(node.marks)) allowed = false;
  });
  if (!allowed || !command(state)) return;
  const pressed = state.doc.rangeHasMark(from, to, type);
  if (apply) {
    view.dispatch(tr);
    command(view.state, transaction => view.dispatch(closeHistory(transaction)), view);
    view.focus();
  }
  return pressed;
}
