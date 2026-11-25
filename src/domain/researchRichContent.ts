import { citationText, normalizeCitationBlock, serializeCitationMarkdown, type ResearchCitationBlock } from "./researchCitation.ts";
import { datasetText, normalizeDatasetBlock, serializeDatasetMarkdown, type ResearchDatasetBlock } from "./researchDataset.ts";
import { diagramText, normalizeDiagramBlock, serializeDiagramMarkdown, type ResearchDiagramBlock } from "./researchDiagram.ts";

import { normalizeResearchFlow, researchFlowText, serializeResearchFlowMarkdown, type ResearchFlowBlock } from "./researchFlow.ts";

export type ResearchRichContentBlock = ResearchCitationBlock | ResearchDatasetBlock | ResearchDiagramBlock | ResearchFlowBlock;
export const richContentTypes = ["citation", "dataset", "diagram", "flow"] as const;
export function isResearchRichBlock(value: { type: string }): value is ResearchRichContentBlock {
  return richContentTypes.some(type => type === value.type);
}
export function normalizeResearchRichBlock(value: unknown): ResearchRichContentBlock {
  switch ((value as { type?: string } | null)?.type) {
    case "citation": return normalizeCitationBlock(value);
    case "dataset": return normalizeDatasetBlock(value);
    case "diagram": return normalizeDiagramBlock(value);
    case "flow": return normalizeResearchFlow(value);
    default: throw new Error("不支持此研究内容类型。");
  }
}
export function serializeResearchRichMarkdown(block: ResearchRichContentBlock): string {
  switch (block.type) {
    case "citation": return serializeCitationMarkdown(block);
    case "dataset": return serializeDatasetMarkdown(block);
    case "diagram": return serializeDiagramMarkdown(block);
    case "flow": return serializeResearchFlowMarkdown(block);
  }
}
export function researchRichText(block: ResearchRichContentBlock): string {
  switch (block.type) {
    case "citation": return citationText(block);
    case "dataset": return datasetText(block);
    case "diagram": return diagramText(block);
    case "flow": return researchFlowText(block);
  }
}
