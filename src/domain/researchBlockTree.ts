import type { ResearchNotebookBlock } from "./researchNotebook.ts";

export interface ResearchExampleContainer {
  exampleBlockId: string;
  tabId: string;
}

export type ResearchBlockContainer = ResearchExampleContainer | { calloutBlockId: string };

export function researchContainerId(container: ResearchBlockContainer): string {
  return "calloutBlockId" in container ? container.calloutBlockId : container.exampleBlockId;
}

export interface ResearchBlockLocation {
  block: ResearchNotebookBlock;
  index: number;
  siblings: ResearchNotebookBlock[];
  container?: ResearchBlockContainer;
  path: ResearchBlockContainer[];
}

function childLists(block: ResearchNotebookBlock): { container: ResearchBlockContainer; blocks: ResearchNotebookBlock[] }[] {
  if (block.type === "callout") return [{ container: { calloutBlockId: block.id }, blocks: block.blocks ?? [] }];
  if (block.type === "examples") return block.tabs.map(tab => ({
    container: { exampleBlockId: block.id, tabId: tab.id },
    blocks: tab.blocks,
  }));
  return [];
}

/** Preorder includes all nested blocks, including tabs currently hidden. */
export function flattenResearchBlocks(
  blocks: ResearchNotebookBlock[],
): ResearchNotebookBlock[] {
  return blocks.flatMap(block => [block, ...childLists(block).flatMap(child => flattenResearchBlocks(child.blocks))]);
}

export function findResearchBlock(
  blocks: ResearchNotebookBlock[],
  id: string,
): ResearchBlockLocation | undefined {
  const find = (
    siblings: ResearchNotebookBlock[],
    path: ResearchBlockContainer[],
  ): ResearchBlockLocation | undefined => {
    for (const [index, block] of siblings.entries()) {
      if (block.id === id)
        return {
          block,
          index,
          siblings,
          ...(path.length ? { container: path.at(-1) } : {}),
          path,
        };
      for (const child of childLists(block)) {
        const result = find(child.blocks, [...path, child.container]);
        if (result) return result;
      }
    }
    return undefined;
  };
  return find(blocks, []);
}

function withCalloutBlocks(block: Extract<ResearchNotebookBlock, { type: "callout" }>, blocks: ResearchNotebookBlock[]): ResearchNotebookBlock {
  if (blocks.length) return { ...block, blocks };
  const { blocks: _blocks, ...empty } = block;
  return empty;
}

function mapChildLists(
  block: ResearchNotebookBlock,
  map: (blocks: ResearchNotebookBlock[]) => ResearchNotebookBlock[],
): ResearchNotebookBlock {
  if (block.type === "callout" && block.blocks?.length) {
    const blocks = map(block.blocks);
    return blocks === block.blocks ? block : withCalloutBlocks(block, blocks);
  }
  if (block.type === "examples") {
    const tabs = block.tabs.map(tab => {
      const blocks = map(tab.blocks);
      return blocks === tab.blocks ? tab : { ...tab, blocks };
    });
    if (tabs.some((tab, index) => tab !== block.tabs[index])) return { ...block, tabs };
  }
  return block;
}

export function mapResearchBlocks(
  blocks: ResearchNotebookBlock[],
  transform: (block: ResearchNotebookBlock) => ResearchNotebookBlock,
): ResearchNotebookBlock[] {
  let changed = false;
  const result = blocks.map((block) => {
    const updated = transform(mapChildLists(block, children => mapResearchBlocks(children, transform)));
    if (updated !== block) changed = true;
    return updated;
  });
  return changed ? result : blocks;
}

export function updateResearchBlockTree(
  blocks: ResearchNotebookBlock[],
  id: string,
  transform: (block: ResearchNotebookBlock) => ResearchNotebookBlock | null,
): ResearchNotebookBlock[] {
  let changed = false;
  const result = blocks.flatMap((block) => {
    if (block.id === id) {
      const replacement = transform(block);
      if (replacement !== block) changed = true;
      return replacement ? [replacement] : [];
    }
    const updated = mapChildLists(block, children => updateResearchBlockTree(children, id, transform));
    if (updated !== block) changed = true;
    return [updated];
  });
  return changed ? result : blocks;
}

export function getResearchBlockContainer(
  blocks: ResearchNotebookBlock[],
  container?: ResearchBlockContainer,
): ResearchNotebookBlock[] | undefined {
  if (!container) return blocks;
  const group = findResearchBlock(blocks, researchContainerId(container))?.block;
  if ("calloutBlockId" in container) return group?.type === "callout" ? group.blocks ?? [] : undefined;
  return group?.type === "examples"
    ? group.tabs.find((tab) => tab.id === container.tabId)?.blocks
    : undefined;
}

export function replaceResearchBlockContainer(
  blocks: ResearchNotebookBlock[],
  container: ResearchBlockContainer | undefined,
  newBlocks: ResearchNotebookBlock[],
): ResearchNotebookBlock[] {
  if (!container) return newBlocks;
  return updateResearchBlockTree(blocks, researchContainerId(container), (block) => {
    if ("calloutBlockId" in container) {
      return block.type === "callout" && block.blocks !== newBlocks ? withCalloutBlocks(block, newBlocks) : block;
    }
    if (block.type !== "examples") return block;
    const tab = block.tabs.find((tab) => tab.id === container.tabId);
    if (!tab || tab.blocks === newBlocks) return block;
    return {
      ...block,
      tabs: block.tabs.map((tab) =>
        tab.id === container.tabId ? { ...tab, blocks: newBlocks } : tab,
      ),
    };
  });
}
