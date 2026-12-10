import { t } from '../i18n/locale.ts';
import { findResearchBlock, type ResearchBlockContainer } from './researchBlockTree.ts';
import { researchTabsTitle } from './researchExamples.ts';
import { calloutTitleText } from './researchCallout.ts';
import { flowStepName, numberedFlowStepName } from './researchFlow.ts';
import type { ResearchNotebookBlock } from './researchNotebook.ts';
import { parseResearchTable } from './researchTable.ts';

export const researchNoteAtomLabels = {
  heading: '标题', flow: '流程块', 'flow-step': '流程步骤', table: '表格',
  diagram: '流程图／草图', dataset: '数据与图表', callout: 'Callout 提示框', examples: '标签页组', tab: '标签页',
  formula: '公式', image: '图片', audio: '音频', video: '视频', pdf: 'PDF 文档', file: '附件',
  bookmark: '网页链接', citation: '文献引用', external: '外部内容',
} as const;

export type ResearchNoteAtomKind = keyof typeof researchNoteAtomLabels;
export interface ResearchNoteAtomAddress { blockId: string; kind: ResearchNoteAtomKind; childId?: string }
export interface ResearchNoteAtom extends ResearchNoteAtomAddress {
  title: string;
  path: ResearchBlockContainer[];
  parentTitles: string[];
}

export function validResearchLinkId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !Array.from(value).some(char => char.codePointAt(0)! < 32 || char.codePointAt(0) === 127);
}

export function readResearchNoteAtomAddress(value: unknown): ResearchNoteAtomAddress | undefined {
  if (!value || typeof value !== 'object') return;
  const { blockId, kind, childId } = value as Partial<ResearchNoteAtomAddress>;
  if (!validResearchLinkId(blockId) || typeof kind !== 'string' || !Object.hasOwn(researchNoteAtomLabels, kind)) return;
  if (kind === 'tab' || kind === 'flow-step') {
    return validResearchLinkId(childId) ? { blockId, kind, childId } : undefined;
  }
  return childId === undefined ? { blockId, kind } : undefined;
}

function blockAtoms(block: ResearchNotebookBlock, path: ResearchBlockContainer[], parentTitles: string[]): ResearchNoteAtom[] {
  const atom = (kind: ResearchNoteAtomKind, title?: string, childId?: string): ResearchNoteAtom => ({
    blockId: block.id, kind, ...(childId === undefined ? {} : { childId }),
    title: title?.replace(/\s+/g, ' ').trim().slice(0, 180) || t(researchNoteAtomLabels[kind]), path, parentTitles,
  });
  switch (block.type) {
    case 'heading': return [atom('heading', block.text)];
    case 'paragraph': case 'markdown': {
      const table = block.text.includes('|') ? parseResearchTable(block.text) : null;
      if (!table && !(block.type === 'markdown' && block.kind === 'table')) return [];
      return [atom('table', table?.rows[0].filter(Boolean).slice(0, 4).join(' · '))];
    }
    case 'media': return [atom(block.kind, block.caption || block.alt)];
    case 'formula': return [atom('formula', block.caption)];
    case 'flow': {
      const group = atom('flow', block.title);
      return [group, ...block.steps.map((step, index) => ({
        ...atom('flow-step', numberedFlowStepName(step, flowStepName(step, index, t('步骤'))), step.id), parentTitles: [...parentTitles, group.title],
      }))];
    }
    case 'examples': {
      const group = atom('examples', researchTabsTitle(block));
      return [group, ...block.tabs.map(tab => ({
        ...atom('tab', tab.title, tab.id), parentTitles: [...parentTitles, group.title],
        path: [...path, { exampleBlockId: block.id, tabId: tab.id }],
      }))];
    }
    case 'callout': return [atom('callout', calloutTitleText(block))];
    case 'diagram': case 'dataset': case 'bookmark': case 'citation': case 'external':
      return [atom(block.type, block.title)];
    default: return [];
  }
}

export function listResearchNoteAtoms(blocks: ResearchNotebookBlock[], path: ResearchBlockContainer[] = [], parentTitles: string[] = []): ResearchNoteAtom[] {
  return blocks.flatMap(block => {
    const atoms = blockAtoms(block, path, parentTitles);
    if (block.type === 'callout' && block.blocks?.length) return [
      ...atoms,
      ...listResearchNoteAtoms(block.blocks, [...path, { calloutBlockId: block.id }], [...parentTitles, atoms[0].title]),
    ];
    if (block.type !== 'examples') return atoms;
    return [atoms[0], ...block.tabs.flatMap((tab, index) => {
      const atom = atoms[index + 1];
      return [atom, ...listResearchNoteAtoms(tab.blocks, atom.path, [...atom.parentTitles, atom.title])];
    })];
  });
}

export function resolveResearchNoteAtom(blocks: ResearchNotebookBlock[], address: ResearchNoteAtomAddress): ResearchNoteAtom | undefined {
  const location = findResearchBlock(blocks, address.blockId);
  return location && blockAtoms(location.block, location.path, []).find(atom => atom.kind === address.kind && atom.childId === address.childId);
}

export const researchNoteAtomKey = (atom: ResearchNoteAtomAddress) => JSON.stringify([atom.blockId, atom.kind, atom.childId]);
