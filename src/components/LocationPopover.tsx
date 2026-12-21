import { useRef, useState } from "react";
import { Check, ExternalLink, Unlink, X } from "lucide-react";
import { locationMarkdown, type LocationLink } from "../domain/researchLocation.ts";
import { escapeResearchMarkdownLabel } from "../domain/researchMarkdownReferences.ts";
import { t } from "../i18n/locale.ts";
import { useFormulaPopover } from "./useFormulaPopover.ts";

export function LocationPopover({ target, link, onApply, onCancel, onPick }: {
  target: HTMLElement;
  link: LocationLink;
  onApply: (markdown: string) => void;
  onCancel: (restore?: boolean, next?: EventTarget | null) => void;
  onPick: (label: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [label, setLabel] = useState(link.label === link.path ? "" : link.label);
  useFormulaPopover({ ref, getAnchor: () => target.getBoundingClientRect(), onCancel });
  const apply = () => onApply(locationMarkdown({ ...link, label }));
  return <div ref={ref} className="research-reference-popover" role="dialog" aria-label={t("编辑实验链接")} popover="manual"
    onPointerDown={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
    <header><strong>{t("编辑实验链接")}</strong><button type="button" data-ui="icon-action" aria-label={t("关闭引用编辑")} onClick={() => onCancel(true)}><X size={15} /></button></header>
    <div className="research-reference-popover-body">
      <a className="research-location-link" href={link.href} target="_blank" rel="noopener noreferrer" title={t("打开来源")}>
        {link.path} <ExternalLink size={13} aria-hidden="true" />
      </a>
      <label className="research-reference-field"><span>{t("显示文字")}</span>
        <input value={label} placeholder={t("留空显示完整路径")} onChange={event => setLabel(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); apply(); } }} />
      </label>
      <button type="button" className="research-reference-source-action" onClick={() => onPick(label)}>{t("更换位置")}</button>
    </div>
    <footer className="research-reference-actions">
      <button type="button" className="research-reference-action" onClick={() => onApply(escapeResearchMarkdownLabel(link.label).replaceAll("&", "&amp;"))}>
        <Unlink size={14} />{t("解除链接")}</button>
      <span />
      <button type="button" className="research-reference-action" onClick={() => onCancel(true)}>{t("取消")}</button>
      <button type="button" className="research-reference-action is-primary" onClick={apply}><Check size={14} />{t("应用引用修改")}</button>
    </footer>
  </div>;
}
