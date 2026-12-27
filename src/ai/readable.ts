import { renderedFormulaTex, type ResearchNote, type ResearchNotebookBlock } from '../domain/researchNotebook.ts';
import type { ResearchSymbolEntry } from '../domain/researchDictionary.ts';
import { normalizeSpacerHeight } from '../domain/researchDecoration.ts';
import { expandNoteEmbedBlocks } from '../domain/researchNoteEmbed.ts';
import { externalContentText } from '../integrations/externalContent.ts';
import { researchRichText, isResearchRichBlock } from '../domain/researchRichContent.ts';
import { renderLiteratureMarkdown, type ResearchLiteratureEntry } from '../domain/researchCitation.ts';

/** A readable projection, deliberately independent of lossless backup serialization. */
export function readableAiNote(note: ResearchNote, allowedNotes: ResearchNote[], symbols: ResearchSymbolEntry[] = [], literature: readonly ResearchLiteratureEntry[] = []): string {
  const render = (block: ResearchNotebookBlock): string => {
    if (block.type === 'paragraph' || block.type === 'heading' || block.type === 'markdown') return block.text;
    if (block.type === 'external') return externalContentText(block);
    if (block.type === 'examples') return [block.title, ...block.tabs.map(tab => [tab.title, ...tab.blocks.map(render)].join('\n\n'))].filter(Boolean).join('\n\n');
    if (block.type === 'callout') {
      const label = [block.title, block.subtitle?.text, block.text].filter(Boolean).join('\n');
      return [label, ...(block.blocks ?? []).map(render)].filter(Boolean).join('\n\n');
    }
    if (block.type === 'list') return block.items.map(item => `- ${item}`).join('\n');
    if (block.type === 'decoration') return block.kind === 'pageBreak' ? '【分页符】' : '【空白块 ' + normalizeSpacerHeight(block.height) + ' px】';
    if (block.type === 'formula') {
      const references = block.derivationReferences?.map(reference => '推导依据：' + reference.title) ?? [];
      return [...references, `$$${renderedFormulaTex(block, symbols).tex}$$`, block.caption, block.conditions].filter(Boolean).join('\n');
    }
    if (block.type === 'media') return [block.kind, block.alt, block.caption].filter(Boolean).join(' · ');
    if (block.type === 'bookmark') return [block.title, block.description, block.url].filter(Boolean).join('\n');
    if (isResearchRichBlock(block)) return researchRichText(block);
    if (block.type === 'evidence') return [block.runTitle, `t = ${block.time}`, block.eventLabel, block.note].filter(Boolean).join('\n');
    if (block.type === 'noteEmbed') return '引用内容不在本次授权范围内。';
    const exhaustive: never = block;
    return exhaustive;
  };
  const content = [note.title, ...expandNoteEmbedBlocks(allowedNotes, note.blocks, note.id).map(render)].join('\n\n');
  return renderLiteratureMarkdown(content, literature, '参考文献', false).replace(/<!--[\s\S]*?-->/g, '').replace(/data:[^\s)"'<>]+/gi, '[内联附件已省略]');
}
