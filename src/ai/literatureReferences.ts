import { literatureReferenceMarkdown, literatureReferencesInMarkdown, type ResearchCitationItem } from '../domain/researchCitation.ts';
import type { ResearchNotebookState } from '../domain/researchNotebook.ts';
import type { AiProposal } from './proposals.ts';
import type { AiToolContext } from './tools.ts';

export function createsLiterature(proposal: AiProposal) {
  return proposal.kind === 'native' && proposal.target === 'literature' &&
    proposal.edit.action === 'literature-save' && !proposal.before;
}

/** Only the current batch can use a newly issued literature ID before approval.
 * This projection is for composing links, never for reading or editing the records. */
export function citationContext(ctx: AiToolContext): AiToolContext {
  const added: { id: string }[] = [];
  const removed = new Set<string>();
  for (const proposal of ctx.proposals) {
    if (proposal.kind !== 'native' || proposal.target !== 'literature' || proposal.libraryId !== ctx.libraryId) continue;
    if (createsLiterature(proposal)) added.push({ id: proposal.targetId });
    if (proposal.edit.action === 'literature-delete') removed.add(proposal.targetId);
  }
  if (!added.length && !removed.size) return ctx;
  const literature = (ctx.state.literature ?? []).filter(entry => !removed.has(entry.id)).concat(added);
  return { ...ctx, state: { ...ctx.state, literature } };
}

const missing = '引用的文献尚未入库或已删除。请核对文献 ID，新增题录需先批准或与正文一起批准。';

export function makeLiteratureReference(ctx: AiToolContext, items: ResearchCitationItem[]) {
  const ids = new Set(items.map(item => item.id));
  if (ids.size !== items.length) throw new Error('同一组文献角标中不能重复引用同一篇文献。');
  const { state } = citationContext(ctx);
  for (const { id } of state.literature ?? []) ids.delete(id);
  if (ids.size) throw new Error(missing);
  return { referenceMarkdown: literatureReferenceMarkdown(items), items };
}

/** Recheck on application, including after manual conflict resolution. A pre-existing
 * missing reference must not prevent editing other text in the same block. */
export function checkLiteratureReferences(state: ResearchNotebookState, text: string, previous?: () => string) {
  const references = literatureReferencesInMarkdown(text);
  if (!references.length) return;
  const available = new Set(state.literature?.map(entry => entry.id));
  const missingIds = references.flatMap(ref => ref.items).filter(item => !available.has(item.id));
  if (!missingIds.length) return;
  const counts = new Map<string, number>();
  for (const ref of literatureReferencesInMarkdown(previous?.() ?? '')) {
    for (const { id } of ref.items) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  for (const { id } of missingIds) {
    const count = counts.get(id);
    if (!count) throw new Error(missing);
    counts.set(id, count - 1);
  }
}
