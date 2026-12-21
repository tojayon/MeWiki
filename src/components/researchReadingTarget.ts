import type { ResearchNoteAtomAddress } from '../domain/researchNoteAtoms.ts';

export interface ReadingContentTarget { blockId: string; headingId?: string; atom?: ResearchNoteAtomAddress }

export function readingTargetElement(block: HTMLElement | undefined, target: Pick<ReadingContentTarget, 'headingId' | 'atom'>) {
  if (target.headingId) return block?.querySelector<HTMLElement>(`[data-outline-id="${CSS.escape(target.headingId)}"]`);
  if (target.atom?.kind === 'flow-step') return block?.querySelector<HTMLElement>(`[data-flow-step="${CSS.escape(target.atom.childId!)}"]`);
  if (target.atom?.kind === 'tab') return block?.querySelector<HTMLElement>(`[data-research-example-tab][data-research-example-tab-id="${CSS.escape(target.atom.childId!)}"]`);
  if (target.atom?.kind === 'table') return block?.querySelector<HTMLElement>('.research-markdown > .research-markdown-table') ?? block;
  return block;
}

// Rich blocks render their nested targets after their component has loaded.
export function whenReadingTargetIsReady(container: HTMLElement, locate: () => boolean) {
  if (locate()) return;
  const observer = new MutationObserver(() => { if (locate()) observer.disconnect(); });
  observer.observe(container, { childList: true, subtree: true });
  // A direct link can mount before the typography provider releases #root.
  // That transition only changes an ancestor attribute, not the content tree.
  const loading = container.closest("[data-mewiki-font-loading]");
  if (loading) observer.observe(loading, { attributes: true, attributeFilter: ["inert"] });
  return () => observer.disconnect();
}
