import { useContext } from "react";
import { ArrowDownUp, ArrowLeftRight, Grip } from "lucide-react";
import { t } from "../i18n/locale.ts";
import { useLocale } from "../i18n/react.ts";

import { ResearchTableSwapContext } from "./ResearchTableSwapContext.ts";

export function ResearchTableSwapControls({ header }: { header: boolean }) {
  useLocale();
  const options = useContext(ResearchTableSwapContext);
  if (!options) return null;
  return <span className="research-table-swap-grips">
    {header && options.columns && <button type="button" data-table-swap="column" aria-label={t("交换列")} title={t("交换列")}><ArrowLeftRight size={13} aria-hidden="true" /></button>}
    {!header && options.rows && <button type="button" data-table-swap="row" aria-label={t("交换行")} title={t("交换行")}><ArrowDownUp size={13} aria-hidden="true" /></button>}
    <button type="button" data-table-swap="cell" aria-label={t("交换单元格内容")} title={t("交换单元格内容")}><Grip size={13} aria-hidden="true" /></button>
  </span>;
}
