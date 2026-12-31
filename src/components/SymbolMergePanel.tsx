import { useMemo, useState } from "react";
import { Check, X } from "lucide-react";
import { t, localizeError } from "../i18n/locale.ts";
import { planSymbolMerge } from "../domain/symbolMerge.ts";
import { resolveSymbolEntry, type ResearchSymbolEntry } from "../domain/researchDictionary.ts";
import { termSymbolBindings } from "../domain/researchTerms.ts";
import type { ResearchNotebookState } from "../domain/researchNotebook.ts";
import { Formula } from "./Formula.tsx";
import ResearchSelectionField from "./ResearchSelectionField.tsx";
import { researchSymbolChoice } from "./researchChoices.ts";

export function SymbolMergePanel({ state, target, onClose, onApply }: {
  state: ResearchNotebookState;
  target: ResearchSymbolEntry;
  onClose: () => void;
  onApply: (next: ResearchNotebookState) => void;
}) {
  const choices = useMemo(() => state.symbols.filter(item => item.id !== target.id && item.notation === target.notation)
    .map(researchSymbolChoice), [state.symbols, target]);
  const [source, setSource] = useState(choices[0]?.id ?? "");
  const [name, setName] = useState(target.name);
  const plan = useMemo(() => planSymbolMerge(state, source, target.id), [state, source, target.id]);
  const preview = plan.state?.symbols.find(item => item.id === target.id);
  const [error, setError] = useState("");
  return <section className="research-symbol-edit symbol-merge" aria-label={t("合并符号词条")}>
    <h3>{t("合并到当前词条")} · {target.name}</h3>
    <ResearchSelectionField label={t("并入的符号")} choices={choices} value={source}
      onChange={id => { setSource(id); setError(""); }} storageKey="mewiki:merge-symbol-folds" />
    <label>{t("合并后名称")}<input value={name} onChange={event => { setName(event.target.value); setError(""); }} /></label>
    {preview && <>
      <div>{t("受影响笔记")} {plan.noteCount}　{t("关联术语")} {plan.termCount}　{t("理论地图卡片")} {plan.cardCount}</div>
      {plan.state?.terms?.filter(term => term.symbolId === target.id).map(term => <div key={term.id}>
        <Formula tex={resolveSymbolEntry(preview, termSymbolBindings(preview, term.symbolBindings)).tex} />　{term.name}
      </div>)}
      <p>{t("确认后将迁移引用，保留原名称为别名，并移除并入的符号词条。")}</p>
    </>}
    {(plan.error || error) && <p className="research-symbol-error" role="alert">{localizeError(plan.error || error)}</p>}
    <div className="research-formula-inline-editor-actions">
      <button type="button" onClick={onClose}><X size={14} /> {t("取消")}</button>
      <button type="button" className="research-symbol-save" disabled={!preview || !name.trim()} onClick={() => {
        const result = planSymbolMerge(state, source, target.id, name);
        if (!result.state) { setError(result.error ?? ""); return; }
        onApply(result.state);
      }}><Check size={14} /> {t("确认合并")}</button>
    </div>
  </section>;
}
