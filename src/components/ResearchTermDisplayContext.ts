import { createContext } from "react";
import { researchReferenceTokens } from "../domain/researchReferenceEditor.ts";

export const ResearchTermDisplayContext = createContext<((target: HTMLElement, replacement: string) => boolean) | null>(null);

export function replaceRenderedTermReference(owner: HTMLElement, target: HTMLElement, source: string, replacement: string): string | null {
  const href = target.dataset.referenceHref;
  if (!href || !owner.contains(target)) return null;
  const rendered = [...owner.querySelectorAll<HTMLElement>("[data-reference-href]")].filter(element => element.dataset.referenceHref === href);
  const references = researchReferenceTokens(source).filter(reference => reference.kind === "term" && reference.href === href);
  const reference = references[rendered.indexOf(target)];
  if (!reference || references.length !== rendered.length) return null;
  return source.slice(0, reference.start) + replacement + source.slice(reference.end);
}
