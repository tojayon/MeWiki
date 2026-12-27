import { useLocale } from "../i18n/react.ts";
import { Code2 } from "lucide-react";
import { t } from "../i18n/locale.ts";
import { useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";
import { isPlainResearchText } from "../domain/researchMarkdown.ts";
import ResearchMarkdown from "./ResearchMarkdown.tsx";
import ResearchMathText from "./ResearchMathText.tsx";
import ResearchTableBlock from "./ResearchTableBlock.tsx";
import { parseResearchTable } from "../domain/researchTable.ts";
import type { ResearchOutlineHeading } from "../domain/researchOutline.ts";
import ResearchMentionTextarea from "./ResearchMentionTextarea.tsx";
import ResearchReferenceEditor, { type ResearchReferenceEditorHandle } from "./ResearchReferenceEditor.tsx";
import { EditInlineSymbolContext, type InlineSymbolEdit } from "./ResearchInlineSymbolContext.ts";
import { ResearchTermDisplayContext, replaceRenderedTermReference } from "./ResearchTermDisplayContext.ts";
import { researchTextEditorState } from "../domain/researchTextPlaceholders.ts";
import { continueResearchMarkdownLine, researchListEditorSource } from "../domain/researchMarkdownEditing.ts";

interface TextBlockProps {
  value: string;
  label: string;
  readOnly?: boolean;
  kind?: string;
  placeholder?: string;
  headings?: readonly ResearchOutlineHeading[];
  onChange: (text: string, focusOnCancel?: HTMLElement) => boolean | void;
  onComplete?: () => void;
  beginEditRef?: Ref<() => void>;
}

export default function ResearchTextBlock(props: TextBlockProps) {
  useLocale();
  const value = props.readOnly ? props.value : researchTextEditorState(props.value, props.kind).source;
  const table = useMemo(() => props.kind !== "list" && !props.readOnly && value.includes("|") ? parseResearchTable(value) : null, [props.kind, props.readOnly, value]);
  return table ? <ResearchTableBlock value={value} model={table} label={props.label} headings={props.headings} onChange={props.onChange} onComplete={props.onComplete} /> : <SourceTextBlock {...props} />;
}

function SourceTextBlock({ value, label, readOnly = false, kind = "paragraph", placeholder, headings, onChange, onComplete, beginEditRef }: TextBlockProps) {
  useLocale();
  const [editing, setEditing] = useState(false);
  const [startInSource, setStartInSource] = useState(false);
  useImperativeHandle(readOnly || editing ? undefined : beginEditRef, () => () => {
    setStartInSource(false);
    setEditing(true);
  }, []);
  const directSource = ["list", "orderedList", "taskList", "quote", "table", "image", "divider", "markdown"].includes(kind);
  const ref = useRef<ResearchReferenceEditorHandle>(null);
  const codeRef = useRef<HTMLTextAreaElement>(null);
  const pendingInspection = useRef<{ kind: "reference" | "inline_math"; value: string; occurrence: number; symbol?: InlineSymbolEdit } | null>(null);
  const pendingPoint = useRef<{ x: number; y: number } | null>(null);
  const composing = useRef(false);
  const draft = researchTextEditorState(value, kind);
  const source = readOnly ? value : draft.source;
  const editorSource = kind === "list" ? researchListEditorSource(source) : source;
  const startInlineEdit = (target: HTMLElement, symbol?: InlineSymbolEdit) => {
    const owner = target.closest(".research-editable-text");
    const formula = target.dataset.inlineMathTex;
    const value = formula ?? target.dataset.referenceHref;
    if (value === undefined || !owner) return;
    const matches = formula === undefined
      ? [...owner.querySelectorAll<HTMLElement>("[data-reference-href]")].filter(element => element.dataset.referenceHref === value)
      : [...owner.querySelectorAll<HTMLElement>("[data-inline-math-tex]")].filter(element => element.dataset.inlineMathTex === value);
    pendingInspection.current = { kind: formula === undefined ? "reference" : "inline_math", value, occurrence: matches.indexOf(target), symbol };
    setStartInSource(false);
    setEditing(true);
  };
  const hint = placeholder ?? draft.placeholder;
  const initialSource = useRef(editorSource);
  const plainText = useMemo(() => kind !== "list" && !/\n[ \t]*\n/.test(source) && isPlainResearchText(source), [kind, source]);
  const rendered = !readOnly && draft.empty && hint ? <p><span className="research-text-placeholder">{hint}</span></p> : kind === "list" ? <ul className="research-note-read-list">
    {source.split("\n").map((item, index) => <li key={index}><ResearchMathText text={item} /></li>)}
  </ul> : plainText ? <p>{source}</p> : <ResearchMarkdown text={source} headings={headings} />;
  useLayoutEffect(() => {
    const input = kind === "code" ? codeRef.current : ref.current;
    if (!editing || !input) return;
    initialSource.current = input.value;
    input.focus({ preventScroll: true });
    if (kind !== "code" && pendingPoint.current) ref.current?.setSelectionAtPoint(pendingPoint.current.x, pendingPoint.current.y);
    else {
      const caret = researchTextEditorState(input.value, kind).caret;
      input.setSelectionRange(caret, caret);
    }
    pendingPoint.current = null;
    if (kind !== "code" && pendingInspection.current) {
      const { kind, value, occurrence, symbol } = pendingInspection.current;
      if (kind === "reference") ref.current?.inspectReference(value, occurrence);
      else ref.current?.inspectInlineMath(value, occurrence, symbol);
      pendingInspection.current = null;
    }
  }, [editing, kind]);

  const save = (input: ResearchReferenceEditorHandle | HTMLTextAreaElement) => {
    const text = input.value.replace(/\r\n?/g, "\n");
    if (text === initialSource.current) return true;
    initialSource.current = text;
    const element = "element" in input ? input.element : input;
    return onChange(text, element.parentElement ?? undefined) !== false;
  };

  const handleKeys = (event: KeyboardEvent, input: ResearchReferenceEditorHandle | HTMLTextAreaElement) => {
    if (event.key === "Escape") {
      event.preventDefault();
      if (!event.isComposing && !composing.current) input.blur();
      return;
    }
    if (event.key !== "Enter" || event.isComposing || composing.current || event.keyCode === 229 || event.altKey) return;
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && onComplete) {
      event.preventDefault(); event.stopPropagation();
      const accepted = save(input);
      setEditing(false);
      if (accepted) onComplete();
    } else if (event.shiftKey && !event.ctrlKey && !event.metaKey) {
      if ("replaceRange" in input) return;
      const next = continueResearchMarkdownLine(input.value, input.selectionStart, input.selectionEnd, kind);
      if (!next) return;
      event.preventDefault(); event.stopPropagation();
      let start = 0, end = input.value.length, nextEnd = next.text.length;
      while (start < end && start < nextEnd && input.value[start] === next.text[start]) start++;
      while (end > start && nextEnd > start && input.value[end - 1] === next.text[nextEnd - 1]) { end--; nextEnd--; }
      {
        input.setSelectionRange(start, end);
        if (!document.execCommand("insertText", false, next.text.slice(start, nextEnd))) {
          input.setRangeText(next.text.slice(start, nextEnd), start, end, "end");
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }
        input.setSelectionRange(next.caret, next.caret);
      }
    }
  };

  if (readOnly) return <div className="research-markdown research-read-text" data-kind={kind} data-plain-text={plainText}>{rendered}</div>;
  return <div className="research-editable-text research-markdown" data-kind={kind} data-plain-text={plainText}
    role={editing ? undefined : "textbox"} aria-label={editing ? undefined : label} aria-multiline={editing ? undefined : true} tabIndex={editing ? undefined : 0}
    onKeyDownCapture={event => {
      if (editing || event.nativeEvent.isComposing || !(event.target instanceof Element)) return;
      if (event.key !== "F2" && !(event.key === "Enter" && event.target.closest("a.research-note-link"))) return;
      const reference = event.target.closest<HTMLElement>(".research-dictionary-symbol-reference[data-reference-href], .research-literature-reference[data-reference-href], a.research-location-link, a.research-note-link");
      if (!reference?.dataset.referenceHref || !event.currentTarget.contains(reference)) return;
      event.preventDefault(); event.stopPropagation();
      startInlineEdit(reference);
    }}
    onDoubleClickCapture={event => {
      if (editing || !(event.target instanceof Element)) return;
      const reference = event.target.closest<HTMLElement>("button.research-literature-reference[data-reference-href], a.research-note-link");
      if (!reference || !event.currentTarget.contains(reference)) return;
      event.preventDefault(); event.stopPropagation();
      startInlineEdit(reference);
    }}
    onClickCapture={event => {
      if (editing || kind === "code" || !(event.target instanceof Element) || !event.currentTarget.contains(event.target)) return;
      if (event.target.closest('[role="button"].research-dictionary-term-reference, button.research-dictionary-symbol-reference, .research-literature-reference, a.research-location-link')) return;
      const reference = event.target.closest<HTMLElement>("[data-reference-href]");
      if (!reference?.dataset.referenceHref) return;
      event.preventDefault(); event.stopPropagation();
      if (!reference.matches("a.research-note-link") || !event.detail) startInlineEdit(reference);
    }}
    onPointerDown={(event) => {
      if (editing || !(event.target instanceof Element) || !event.currentTarget.contains(event.target)) return;
      if (event.target.closest("a.research-location-link")) {
        if (event.button !== 0 || event.ctrlKey || event.metaKey) return;
      } else if (event.target.closest("a, button, input, [role=button]")) return;
      event.preventDefault();
      const formula = kind !== "code" && event.target.closest<HTMLElement>("[data-inline-math-tex]");
      if (formula && event.button === 0) {
        startInlineEdit(formula);
        return;
      }
      pendingPoint.current = { x: event.clientX, y: event.clientY };
      if (kind !== "code") {
        const move = (pointer: PointerEvent) => { if (pointer.pointerId === event.pointerId) ref.current?.setSelectionAtPoint(pointer.clientX, pointer.clientY, true); };
        const finish = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", finish); window.removeEventListener("pointercancel", finish); };
        window.addEventListener("pointermove", move); window.addEventListener("pointerup", finish, { once: true }); window.addEventListener("pointercancel", finish, { once: true });
      }
      setStartInSource(false);
      setEditing(true);
    }}
    onFocus={(event) => { if (event.target === event.currentTarget) { setStartInSource(false); setEditing(true); } }}
  >{editing ? kind === "code" ? <ResearchMentionTextarea ref={codeRef} className="research-text-source" aria-label={label} rows={1} defaultValue={editorSource} spellCheck={false}
    onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
    onBlur={event => { save(event.currentTarget); setEditing(false); }}
    onKeyDown={event => handleKeys(event.nativeEvent, event.currentTarget)} placeholder={hint} /> : <ResearchReferenceEditor ref={ref} className="research-text-source" aria-label={label} defaultValue={editorSource}
    startInSource={startInSource}
    aria-keyshortcuts="Control+Enter Meta+Enter Shift+Enter F2"
    aria-description={t("Ctrl/Cmd+Enter 完成本块并选择下一内容块；Shift+Enter 续写列表或引用。") + " " + t("光标位于引用旁时按 F2 修改引用。")}
    onBlur={(input) => {
      save(input);
      setEditing(false);
    }}
    onKeyDown={handleKeys}
    placeholder={hint}
    headings={headings}
  /> : <>
    <EditInlineSymbolContext.Provider value={startInlineEdit}>
      <ResearchTermDisplayContext.Provider value={(target, replacement) => {
        const owner = target.closest<HTMLElement>(".research-editable-text");
        const next = owner && replaceRenderedTermReference(owner, target, editorSource, replacement);
        return next != null && onChange(next, target) !== false;
      }}>{rendered}</ResearchTermDisplayContext.Provider>
    </EditInlineSymbolContext.Provider>
    {directSource && <button type="button" data-ui="icon-action" className="research-text-view-toggle research-direct-source" aria-label={t("编辑 Markdown 源码")} title={t("编辑 Markdown 源码")}
      onPointerDown={event => event.preventDefault()} onClick={() => { setStartInSource(true); setEditing(true); }}><Code2 size={14} /></button>}
  </>}</div>;
}
