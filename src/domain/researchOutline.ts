import type { ResearchNotebookBlock } from "./researchNotebook.ts";
import { flattenResearchBlocks } from "./researchBlockTree.ts";
import { researchMarkdownHeadings } from "./researchMarkdown.ts";

export interface ResearchOutlineHeading {
  id: string;
  blockId: string;
  text: string;
  level: number;
  depth: number;
  offset: number;
  number: string;
}

// Only syntax is local to the block. Identity and numbering depend on its
// current owner and position, so they are always derived in the outline pass.
const parsedHeadings = new WeakMap<ResearchNotebookBlock, {
  source: string;
  headings: ReturnType<typeof researchMarkdownHeadings>;
}>();

function localHeadings(block: ResearchNotebookBlock, source: string) {
  const cached = parsedHeadings.get(block);
  if (cached?.source === source) return cached.headings;
  // CommonMark headings require either a # or a Setext underline on another line.
  const headings = source.includes("#") || /[\r\n]/.test(source) && /[-=]/.test(source)
    ? researchMarkdownHeadings(source) : [];
  parsedHeadings.set(block, { source, headings });
  return headings;
}

export function buildResearchOutline(blocks: ResearchNotebookBlock[]): ResearchOutlineHeading[] {
  const headings = flattenResearchBlocks(blocks).flatMap(block => {
    const source = block.type === "heading" ? `${"#".repeat(block.level)} ${block.text}`
      : block.type === "paragraph" || block.type === "markdown" ? block.text : undefined;
    return source === undefined ? [] : localHeadings(block, source).map(heading => ({
      ...heading, blockId: block.id, id: `${block.id}:${heading.offset}`,
    }));
  });
  const base = headings.reduce((minimum, heading) => Math.min(minimum, heading.level), 6);
  const counters: number[] = [];
  return headings.map(heading => {
    const depth = heading.level - base;
    counters.length = Math.min(counters.length, depth + 1);
    while (counters.length < depth) counters.push(1);
    counters[depth] = (counters[depth] ?? 0) + 1;
    return { ...heading, depth, number: `${counters.join(".")}.` };
  });
}

export function groupResearchHeadings(outline: readonly ResearchOutlineHeading[]): Map<string, ResearchOutlineHeading[]> {
  const groups = new Map<string, ResearchOutlineHeading[]>();
  for (const heading of outline) {
    const group = groups.get(heading.blockId);
    if (group) group.push(heading);
    else groups.set(heading.blockId, [heading]);
  }
  return groups;
}
