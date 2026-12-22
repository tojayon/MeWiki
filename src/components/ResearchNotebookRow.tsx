import { memo, useRef, type ReactNode, type RefObject } from "react";
import { Trash2 } from "lucide-react";
import { t } from "../i18n/locale.ts";
import { useLocale } from "../i18n/react.ts";
import { researchContentType, type ResearchContentType, type ResearchNotebookBlock } from "../domain/researchNotebook.ts";
import type { ResearchOutlineHeading } from "../domain/researchOutline.ts";
import type { TheoryContentArea } from "../domain/researchTheorySections.ts";
import type { ResearchBlockDragHandle } from "./useResearchBlockDrag.ts";
import ResearchBlockInsert, { type BlockInsertOptions, type BlockInsertPosition, type ResearchBlockInsertHandle } from "./ResearchBlockInsert.tsx";
import ResearchTextBlock from "./ResearchTextBlock.tsx";

export interface ResearchRowActions {
  getHandle: (id: string) => ResearchBlockDragHandle;
  setContentArea: (id: string, area: TheoryContentArea) => void;
  insert: (id: string, type: ResearchContentType, position?: BlockInsertPosition, options?: BlockInsertOptions) => void;
  changeBlockType: (id: string, type: ResearchContentType) => void;
  copyBlockMarkdown: (id: string) => Promise<void>;
  copyLink: (id: string) => Promise<void>;
  copy: (id: string) => void;
  paste: (id: string) => Promise<void>;
  sendBlockToAi: (id: string) => void;
  deleteBlock: (block: ResearchNotebookBlock) => void;
  commitText: (id: string, text: string, focusOnCancel?: HTMLElement) => boolean;
}

export interface ResearchRowHandle extends ResearchBlockInsertHandle {
  beginEdit: () => boolean;
}

interface RowProps {
  block: ResearchNotebookBlock;
  headings?: ResearchOutlineHeading[];
  actions: RefObject<ResearchRowActions>;
  menus: RefObject<Map<string, ResearchRowHandle>>;
  readOnly: boolean;
  target: boolean;
  dragging: boolean;
  selected: boolean;
  selecting: boolean;
  canChangeArea: boolean;
  canInsertEvidence: boolean;
  canPasteBlock: boolean;
  protectedFormula: boolean;
  conversionIssue?: string;
  children?: ReactNode;
}

// Measure real row heights before skipping any work. Restore normal layout well
// before the row enters the viewport so its gutter, popovers and caret are free
// of paint containment. Keep every row mounted for search, selection and links.
const scrollObservers = new WeakMap<Element, IntersectionObserver>();
let rowSizes: ResizeObserver | undefined;
function observeRow(row: HTMLElement | null) {
  const scroll = row?.parentElement?.parentElement;
  if (!row || !scroll?.classList.contains("research-note-scroll") ||
    typeof ResizeObserver === "undefined" || typeof IntersectionObserver === "undefined") return;
  const sizes = rowSizes ??= new ResizeObserver(entries => {
    for (const { target, contentRect } of entries) {
      if (target instanceof HTMLElement && contentRect.height > 0 && !target.hasAttribute("data-offscreen")) {
        target.style.containIntrinsicBlockSize = contentRect.height + "px";
      }
    }
  });
  let visibility = scrollObservers.get(scroll);
  if (!visibility) {
    visibility = new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        if (target instanceof HTMLElement) {
          target.toggleAttribute("data-offscreen", !isIntersecting && !!target.style.containIntrinsicBlockSize);
        }
      }
    }, { root: scroll, rootMargin: "512px 0px" });
    scrollObservers.set(scroll, visibility);
  }
  sizes.observe(row);
  visibility.observe(row);
  return () => {
    sizes.unobserve(row);
    visibility.unobserve(row);
    row.removeAttribute("data-offscreen");
    row.style.removeProperty("contain-intrinsic-block-size");
  };
}

export default memo(function ResearchNotebookRow({ block, headings, actions, menus, readOnly, target, dragging, selected, selecting,
  canChangeArea, canInsertEvidence, canPasteBlock, protectedFormula, conversionIssue, children }: RowProps) {
  useLocale();
  const { id } = block;
  const beginEdit = useRef<(() => void) | null>(null);
  const text = block.type === "heading" ? { kind: "heading", value: `${"#".repeat(block.level)} ${block.text}`, label: t("笔记层级标题") }
    : block.type === "paragraph" ? { kind: "paragraph", value: block.text, label: t("笔记段落") }
    : block.type === "list" ? { kind: "list", value: block.items.join("\n"), label: t("笔记列表") }
    : block.type === "markdown" ? { kind: block.kind, value: block.text,
      label: t`笔记${{ quote: t("引用"), code: t("代码块"), orderedList: t("有序列表"), taskList: t("待办列表"), table: t("表格"), image: t("图片"), divider: t("分隔线"), markdown: t("Markdown 内容") }[block.kind]}` }
    : null;
  return <section
    ref={!readOnly && (text || block.type === "formula") ? observeRow : undefined}
    className={`research-note-block is-${block.type}${target ? " is-formula-target" : ""}${dragging ? " is-block-dragging" : ""}${selected ? " is-block-selected" : ""}`}
    data-block-id={id} data-block-selected={selected || undefined} data-formula-id={block.type === "formula" ? id : undefined} tabIndex={-1}>
    {!readOnly && <ResearchBlockInsert
      ref={handle => {
        if (handle) menus.current.set(id, { ...handle, beginEdit: () => {
          if (!beginEdit.current) return false;
          beginEdit.current();
          return true;
        } });
        else menus.current.delete(id);
      }}
      currentType={researchContentType(block)}
      dragHandle={{
        selected, selecting,
        onPointerDown: (event, start) => actions.current.getHandle(id).onPointerDown(event, start),
        onClickCapture: event => actions.current.getHandle(id).onClickCapture(event),
        onKeyDown: event => actions.current.getHandle(id).onKeyDown(event),
      }}
      contentArea={block.section ?? "derivation"}
      onAreaChange={canChangeArea ? area => actions.current.setContentArea(id, area) : undefined}
      canInsertEvidence={canInsertEvidence} conversionIssue={conversionIssue} canPasteBlock={canPasteBlock}
      onInsert={(type, position, options) => actions.current.insert(id, type, position, options)}
      onChangeType={type => actions.current.changeBlockType(id, type)}
      onCopyMarkdown={() => actions.current.copyBlockMarkdown(id)}
      onCopyLink={() => actions.current.copyLink(id)}
      onCopyBlock={() => actions.current.copy(id)}
      onPasteBlock={() => actions.current.paste(id)}
      onSendToAi={() => actions.current.sendBlockToAi(id)}
    />}
    {text ? <ResearchTextBlock {...text} headings={headings} readOnly={readOnly} beginEditRef={beginEdit}
      onComplete={() => menus.current.get(id)?.insertBelow()}
      onChange={(value, focusOnCancel) => actions.current.commitText(id, value, focusOnCancel)} /> : children}
    {!readOnly && block.type !== "evidence" && <button
      data-tone="danger" data-ui="icon-action" className="research-remove-block"
      aria-label={t("删除笔记内容块")} disabled={protectedFormula}
      title={protectedFormula ? t("内容中有公式结果仍被引用，请先解除来源关联") : t("删除此内容块")}
      onClick={() => actions.current.deleteBlock(block)}>
      <Trash2 size={13} />
    </button>}
  </section>;
});
