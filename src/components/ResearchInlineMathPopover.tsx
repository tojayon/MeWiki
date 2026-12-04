import { useRef, useState } from "react";
import { validatedInlineMathSource } from "../domain/researchReferenceEditor.ts";
import { t } from "../i18n/locale.ts";
import { Formula } from "./Formula.tsx";
import { useFormulaPopover } from "./useFormulaPopover.ts";

export default function ResearchInlineMathPopover({ tex, target, converted, onApply, onCancel }: {
  tex: string;
  target: HTMLElement;
  converted: boolean;
  onApply: (source: string) => void;
  onCancel: (restore?: boolean, nextTarget?: EventTarget | null) => void;
}) {
  const ref = useRef<HTMLDivElement>(null), triggerRef = useRef(target);
  const [draft, setDraft] = useState(tex);
  const expression = draft.trim();
  const source = validatedInlineMathSource(expression);
  useFormulaPopover({ ref, triggerRef, getAnchor: () => target.getBoundingClientRect(), onCancel });
  return <div ref={ref} className="research-reference-popover" role="dialog" aria-label={t("编辑行内公式")} popover="manual"
    onPointerDown={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
    <header><strong>{t("编辑行内公式")}</strong></header>
    <form onSubmit={event => { event.preventDefault(); if (source) onApply(source); }}>
      <div className="research-reference-popover-body">
        <label className="research-reference-field"><span>{t("LaTeX 源码")}</span>
          <input spellCheck={false} value={draft} aria-invalid={!!expression && !source || undefined} onChange={event => setDraft(event.target.value)}
            onKeyDown={event => { if (event.key === "Enter" && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault(); }} />
        </label>
        {source ? <p className="research-reference-preview"><Formula tex={expression} /></p>
          : !!expression && <p role="status">{t("LaTeX 无法显示，请检查命令、括号和角标。")}</p>}
        {converted && <p>{t("应用后，此处将使用独立的公式源码。")}</p>}
      </div>
      <footer><span /><button type="button" onClick={() => onCancel(true)}>{t("取消")}</button>
        <button type="submit" className="is-primary" disabled={!source}>{t("应用公式修改")}</button></footer>
    </form>
  </div>;
}
