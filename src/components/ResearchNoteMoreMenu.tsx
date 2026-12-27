import { useLocale } from "../i18n/react.ts";
import { t } from "../i18n/locale.ts";
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { BookOpen, Check, Download, GitBranch, Link2, MoreHorizontal, Trash2, Upload, X } from "lucide-react";
import { useFormulaPopover } from "./useFormulaPopover.ts";
import "./ResearchNoteMoreMenu.css";

export interface ResearchNoteMenuAction {
  id: string;
  label: string;
  icon: ReactNode;
  onSelect: (trigger: HTMLButtonElement) => void;
}

interface NoteMoreMenuProps {
  empty: boolean;
  readOnly: boolean;
  mapOpen: boolean;
  deleteDisabled: boolean;
  deleteTitle: string;
  onToggleMap: () => void;
  onImport: () => void;
  onExport: () => void;
  exporting: boolean;
  onCopyLink: () => Promise<void>;
  onExportMedia?: () => void;
  onDelete: () => void;
  onCloseReading?: () => void;
  extraActions?: ResearchNoteMenuAction[];
}

function NoteMorePopover({ id, trigger, onClose, ...actions }: NoteMoreMenuProps & {
  id: string;
  trigger: HTMLButtonElement;
  onClose: (restoreFocus?: boolean) => void;
}) {
  useLocale();
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLElement>(trigger);
  const [copyError, setCopyError] = useState("");
  const [copied, setCopied] = useState(false);
  const copyLink = async () => {
    setCopyError("");
    try {
      await actions.onCopyLink();
      setCopied(true);
    } catch (error) {
      setCopied(false);
      setCopyError(error instanceof Error ? error.message : t("复制失败，请允许浏览器访问剪贴板后重试。"));
    }
  };
  useFormulaPopover({ ref, triggerRef, getAnchor: () => trigger.getBoundingClientRect(), onCancel: onClose });
  useLayoutEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  }, []);
  const run = (action: () => void) => {
    onClose(true);
    action();
  };
  return <div ref={ref} id={id} popover="manual" className="research-note-more-menu" role="menu" aria-label={t("更多笔记功能")}
    onKeyDown={event => {
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
        : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next]?.focus();
    }}>
    {actions.extraActions?.map(action => <button key={action.id} type="button" role="menuitem" onClick={() => run(() => action.onSelect(trigger))}>
      {action.icon}<span>{action.label}</span>
    </button>)}
    {!!actions.extraActions?.length && <div role="separator" />}
    {!actions.empty && <button type="button" role="menuitem" onClick={() => run(actions.onToggleMap)}>
      {actions.mapOpen ? <BookOpen size={15} /> : <GitBranch size={15} />}
      <span>{actions.mapOpen ? t("返回笔记正文") : t("本篇推导图")}</span>
    </button>}
    {!actions.empty && <button type="button" role="menuitem" onClick={() => void copyLink()}>
      {copied ? <Check size={15} /> : <Link2 size={15} />}<span aria-live="polite">{copied ? t("已复制笔记链接") : t("复制笔记链接")}</span>
    </button>}
    {copyError && <p className="research-block-copy-error" role="alert">{copyError}</p>}
    <button type="button" role="menuitem" onClick={() => run(actions.onImport)}><Upload size={15} /><span>{t("导入 Markdown")}</span></button>
    <button type="button" role="menuitem" disabled={actions.empty || actions.exporting} onClick={() => run(actions.onExport)}><Download size={15} /><span>{t("导出 Markdown")}</span></button>
    {actions.onExportMedia && <button type="button" role="menuitem" disabled={actions.empty || actions.exporting} onClick={() => run(actions.onExportMedia!)}><Download size={15} /><span>{t("导出 Markdown 与附件")}</span></button>}
    {actions.onCloseReading && <button type="button" role="menuitem" onClick={() => run(actions.onCloseReading!)}><X size={15} /><span>{t("关闭当前阅读笔记")}</span></button>}
    {!actions.empty && !actions.readOnly && <>
      <div role="separator" />
      <button type="button" role="menuitem" className="research-note-more-delete" disabled={actions.deleteDisabled}
        title={actions.deleteTitle} onClick={() => run(actions.onDelete)}><Trash2 size={15} /><span>{t("删除笔记")}</span></button>
    </>}
  </div>;
}

export default function ResearchNoteMoreMenu(props: NoteMoreMenuProps) {
  useLocale();
  const id = useId();
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const close = (restoreFocus = false) => {
    if (restoreFocus) trigger?.focus({ preventScroll: true });
    setTrigger(null);
  };
  return <>
    <button type="button" data-ui="icon-action" className="research-note-more-toggle" aria-label={t("更多笔记功能")} title={t("更多功能")}
      aria-haspopup="menu" aria-expanded={!!trigger} aria-controls={trigger ? id : undefined}
      onClick={event => trigger ? close() : setTrigger(event.currentTarget)}
      onKeyDown={event => {
        if (event.key !== "ArrowDown") return;
        event.preventDefault();
        setTrigger(event.currentTarget);
      }}><MoreHorizontal size={16} /></button>
    {trigger && <NoteMorePopover {...props} id={id} trigger={trigger} onClose={close} />}
  </>;
}
