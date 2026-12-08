import { ArrowUpRight } from "lucide-react";
import type { ResearchTermEntry } from "../domain/researchTerms.ts";
import { t } from "../i18n/locale.ts";

export function ResearchLinkedTermButton({ term, onOpen }: { term: ResearchTermEntry; onOpen?: () => void }) {
  return <button type="button" className="research-reference-source-action" aria-label={t`关联术语：${term.name}`} onClick={() => {
    onOpen?.();
    window.dispatchEvent(new CustomEvent("research-dictionary-open", { detail: { kind: "term", id: term.id } }));
  }}><ArrowUpRight size={14} aria-hidden="true" />{term.name}</button>;
}
