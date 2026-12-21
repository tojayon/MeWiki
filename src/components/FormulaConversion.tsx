import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { convertFormulaTex } from "../domain/formulaTransfer.ts";
import { formulaPartsToTex, type FormulaLayout, type FormulaPart, type ResearchSymbolEntry } from "../domain/researchDictionary.ts";
import { localizeError, t } from "../i18n/locale.ts";
import { Formula } from "./Formula.tsx";
import { useFormulaPopover } from "./useFormulaPopover.ts";
import "./FormulaConversion.css";

export function FormulaConversion({ source, symbols, triggerRef, onCancel, onConvert }: {
  source: string;
  symbols: ResearchSymbolEntry[];
  triggerRef: RefObject<HTMLButtonElement | null>;
  onCancel: (restore?: boolean) => void;
  onConvert: (parts: FormulaPart[], layout: FormulaLayout) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const getAnchor = useCallback(() => triggerRef.current!.getBoundingClientRect(), [triggerRef]);
  useFormulaPopover({ ref, triggerRef, getAnchor, onCancel });
  useLayoutEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);
  const result = useMemo(() => convertFormulaTex(source, symbols), [source, symbols]);
  const [selections, setSelections] = useState<Record<number, string>>({});
  const parts = result.parts.map((part, index) =>
    result.choices.get(part)?.find(item => item.entryId === selections[index]) ?? part);
  const names = new Map(symbols.map(entry => [entry.id, entry.name]));
  const matched = new Set(parts.flatMap(part => part.type === "symbol" ? [names.get(part.entryId)] : []));
  const fragments = new Set(parts.flatMap(part => part.type === "latex" ? [part.tex] : []));
  const rendered = formulaPartsToTex(parts, symbols, result.layout, { alignUnmarkedRows: true });
  const issue = result.error ?? rendered.errors[0];
  return <div ref={ref} className="research-formula-inline-editor research-formula-conversion" popover="manual"
    role="dialog" tabIndex={-1} aria-label={t("转为可视化公式")}>
    <strong className="research-formula-settings-heading">{t("转为可视化公式")}</strong>
    {issue ? <p className="research-formula-error" role="alert">{localizeError(issue)}</p> : <>
      <div className="formula-conversion-preview"><Formula tex={rendered.tex} block /></div>
      {!!matched.size && <details><summary>{t("匹配到的词典符号")} · {matched.size}</summary>
        <p>{[...matched].join("、")}</p></details>}
      {result.parts.map((part, index) => {
        const choices = result.choices.get(part);
        if (!choices || part.type !== "latex") return null;
        return <label key={index}>{t("选择同形符号")} · {part.tex}
          <select value={selections[index] ?? ""} onChange={event => setSelections({ ...selections, [index]: event.target.value })}>
            <option value="">{t("保留 LaTeX")}</option>
            {choices.map(item => <option key={item.entryId} value={item.entryId}>{names.get(item.entryId)}</option>)}
          </select>
        </label>;
      })}
      {parts.length === 1 && fragments.size === 1
        ? <p className="research-formula-settings-hint">{t("整条公式将保留为一个 LaTeX 片段，可双击编辑。")}</p>
        : !!fragments.size && <details><summary>{t("保留的 LaTeX 片段")} · {fragments.size}</summary>
        <p>{t("转换后可双击这些片段编辑源码。")}</p>
        {[...fragments].map(tex => <code key={tex}>{tex}</code>)}
      </details>}
    </>}
    <div className="research-formula-inline-editor-actions">
      <button type="button" onClick={() => onCancel(true)}>{t("取消")}</button>
      <button type="button" className="research-symbol-save" disabled={!!issue || !parts.length}
        onClick={() => onConvert(parts, result.layout)}>{t("确认转换")}</button>
    </div>
  </div>;
}
