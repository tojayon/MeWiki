import type { ResearchNotebookBlock } from "./researchNotebook.ts";

const newId = () => globalThis.crypto?.randomUUID?.() ?? `block-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

/** Copies one complete content block and gives all nested editable objects fresh identities. */
export function cloneResearchBlock(block: ResearchNotebookBlock): ResearchNotebookBlock {
  const id = newId;
  const source = structuredClone(block);
  switch (source.type) {
    case "callout":
      return { ...source, id: id(), blocks: source.blocks?.map(cloneResearchBlock) };
    case "examples":
      return { ...source, id: id(), tabs: source.tabs.map(tab => ({ ...tab, id: id(), blocks: tab.blocks.map(cloneResearchBlock) })) };
    case "flow": {
      const steps = new Map(source.steps.map(step => [step.id, id()]));
      return {
        ...source,
        id: id(),
        steps: source.steps.map(step => ({ ...step, id: steps.get(step.id)! })),
        layout: source.layout?.map(part => "stepId" in part ? { stepId: steps.get(part.stepId)! } : part),
        edges: source.edges.map(edge => ({ ...edge, id: id(), source: steps.get(edge.source)!, target: steps.get(edge.target)! })),
      };
    }
    case "diagram":
      return { ...source, id: id(), strokes: source.strokes.map(stroke => ({ ...stroke, id: id() })) };
    default:
      return { ...source, id: id() };
  }
}
