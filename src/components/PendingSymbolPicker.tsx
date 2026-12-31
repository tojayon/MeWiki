import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { BookPlus, CodeXml, Pencil } from "lucide-react";
import { t, localizeError } from "../i18n/locale.ts";
import { createSymbolEntry, resolveSymbolEntry, symbolEntryError, type FormulaPart, type ResearchSymbolEntry } from "../domain/researchDictionary.ts";
import { pendingSymbolChoices } from "../domain/formulaTransfer.ts";
import { positionSlots } from "../domain/researchSymbolPositions.ts";
import { Formula } from "./Formula.tsx";
import { useFormulaPopover } from "./useFormulaPopover.ts";

export function PendingSymbolPicker({ tex, symbols, getAnchor, onCancel, onSave, onEdit, error }: {
  tex: string;
  symbols: ResearchSymbolEntry[];
  getAnchor: () => { left: number; top: number; bottom: number };
  onCancel: (restore?: boolean) => void;
  onSave: (part: Extract<FormulaPart, { type: "latex" | "symbol" }>, newSymbol?: ResearchSymbolEntry) => void;
  onEdit: () => void;
  error: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState(""), [meaning, setMeaning] = useState(""), [issue, setIssue] = useState("");
  const choices = useMemo(() => pendingSymbolChoices(tex, symbols), [tex, symbols]);
  useFormulaPopover({ ref, getAnchor, onCancel });
  useLayoutEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);
  return <div className="research-formula-inline-editor formula-pending-picker" popover="manual" ref={ref}
    role="dialog" tabIndex={-1} aria-label={t("选择关联符号")}>
    <strong>{t("选择关联符号")}</strong>
    <Formula tex={tex} block />
    {!creating ? <>
      {choices.map(choice => {
        const entry = symbols.find(item => item.id === choice.entryId)!;
        return <button type="button" key={entry.id} title={entry.meaning} onClick={() => onSave(choice)}>
          <Formula tex={resolveSymbolEntry(entry, Object.fromEntries(entry.slots.map(slot => [slot.key, slot.defaultValue]))).tex} />
          <span>{entry.name}</span>
        </button>;
      })}
      <div className="formula-pending-actions">
        <button type="button" onClick={() => onSave({ type: "latex", tex })}><CodeXml size={14}/>{t("保留 LaTeX")}</button>
        <button type="button" onClick={onEdit}><Pencil size={14}/>{t("编辑公式项")}</button>
        <button type="button" onClick={() => setCreating(true)}><BookPlus size={14}/>{t("新建符号词条")}</button>
      </div>
    </> : <form onSubmit={event => {
      event.preventDefault();
      const choice = choices[0], base = symbols.find(item => item.id === choice?.entryId);
      const entry = createSymbolEntry({ name: name.trim(), meaning: meaning.trim(), notation: base?.notation ?? tex,
        slots: positionSlots(choice?.bindings), category: "custom" });
      const validation = symbolEntryError(entry, symbols);
      if (validation) { setIssue(validation); return; }
      const bindings = Object.fromEntries(entry.slots.map(slot => [slot.key, slot.defaultValue]));
      onSave({ type: "symbol", entryId: entry.id, bindings }, entry);
    }}>
      <label>{t("符号名称")}<input required value={name} onChange={event => setName(event.target.value)} /></label>
      <label>{t("符号含义")}<textarea required rows={3} value={meaning} onChange={event => setMeaning(event.target.value)} /></label>
      <div className="research-formula-inline-editor-actions">
        <button type="button" onClick={() => { setCreating(false); setIssue(""); }}>{t("返回")}</button>
        <button type="submit" className="research-symbol-save">{t("保存并关联")}</button>
      </div>
    </form>}
    {(error || issue) && <p className="research-formula-error" role="alert">{localizeError(error || issue)}</p>}
  </div>;
}
