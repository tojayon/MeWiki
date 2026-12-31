import { useContext } from "react";
import { t } from "../i18n/locale.ts";
import { formatTermReference, resolveTermReferenceSymbol, type ResearchTermEntry, type TermReferenceSelection } from "../domain/researchTerms.ts";
import { Formula } from "./Formula.tsx";
import { ResearchNoteLinkContext } from "./ResearchNoteLinkContext.ts";
import "./ResearchTermReferenceSymbol.css";
import "./ResearchReferenceActions.css";

export function ResearchTermReferenceSymbolToggle({ term, symbolId, onChange }: {
  term: ResearchTermEntry;
  symbolId?: string;
  onChange: (symbolId: string | undefined) => void;
}) {
  const symbols = useContext(ResearchNoteLinkContext)?.symbols ?? [];
  const linked = resolveTermReferenceSymbol({ form: "name", symbolId: term.symbolId, symbolBindings: term.symbolBindings }, symbols);
  if (!linked && !symbolId) return null;
  return <label className="research-reference-action" title={t("附带关联符号")}>
    <input type="checkbox" aria-label={t("附带关联符号")} checked={!!symbolId} onChange={event => onChange(event.target.checked ? linked?.entry.id : undefined)} />
    {t("附带符号")}
  </label>;
}

export function ResearchTermReferenceSymbolPreview({ term, selection, symbolId }: {
  term: ResearchTermEntry;
  selection: TermReferenceSelection;
  symbolId?: string;
}) {
  const symbols = useContext(ResearchNoteLinkContext)?.symbols ?? [];
  const attached = resolveTermReferenceSymbol({ form: "name", symbolId, symbolBindings: selection.symbolBindings ?? (symbolId === term.symbolId ? term.symbolBindings : undefined) }, symbols);
  return <>
    <p className="research-reference-preview" aria-label={t("本次引用预览")}>
      {formatTermReference(term, selection)}{attached && <> <Formula tex={attached.tex} /></>}
    </p>
    {symbolId && !attached && <p role="status">{t("词典符号已移除")}</p>}
  </>;
}

export function ResearchTermSymbolLink({ symbol, onOpen }: {
  symbol: NonNullable<ReturnType<typeof resolveTermReferenceSymbol>>;
  onOpen: () => void;
}) {
  return <button type="button" className="research-reference-source-action research-term-symbol-link" aria-label={symbol.entry.name} onClick={onOpen}>
    <Formula tex={symbol.tex} /><span>{symbol.entry.name}</span>
  </button>;
}
