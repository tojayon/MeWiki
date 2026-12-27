import type { ResearchNoteAtomKind } from '../domain/researchNoteAtoms.ts';

export const noteReferenceIconPaths: Record<ResearchNoteAtomKind | 'note' | 'blocks', string> = {
  blocks: 'M3 3h18v7H3z M3 14h18v7H3z M7 6.5h8 M7 17.5h5',
  note: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2v6h6 M8 13h8 M8 17h6',
  heading: 'M4 5v14m9-14v14M4 12h9m3-2 2-2h2v10',
  flow: 'M3 3h7v7H3z M14 14h7v7h-7z M10 6h7v8',
  'flow-step': 'M8.5 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z M12 10h9m-9 4h6',
  table: 'M3 4h18v16H3z M3 10h18M3 15h18M9 4v16M15 4v16',
  diagram: 'M4 19 14 9m0 0 4-4 3 3-4 4z M3 4h7m-7 4h3m12 10h3m-6 3h6',
  dataset: 'M3 3v18h18 M7 16l4-5 4 2 5-7',
  callout: 'M3 4h18v13H9l-6 4z M7 8h10M7 12h7',
  examples: 'M3 6h18v14H3z M3 11h18M9 6v5M15 6v5',
  tab: 'M3 8h5V4h9v4h4v12H3z M3 12h18',
  formula: 'M18 4H6l7 8-7 8h12',
  image: 'M3 4h18v16H3z M3 17l5-5 4 4 3-3 6 6 M16 9h.01',
  audio: 'M3 10v4m4-7v10m5-14v18m5-14v10m4-7v4',
  video: 'M3 5h18v14H3z M10 9l5 3-5 3z',
  pdf: 'M5 3h9l5 5v13H5z M14 3v5h5 M8 13h8m-8 4h6',
  file: 'M8 12l6-6a3 3 0 0 1 4 4l-8 8a4 4 0 0 1-6-6l8-8',
  bookmark: 'M6 3h12v18l-6-4-6 4z',
  citation: 'M4 6h6v7l-4 5m8-12h6v7l-4 5',
  external: 'M14 3h7v7m0-7L9 15 M11 5H3v16h16v-8',
};

const attributes = { viewBox: '0 0 24 24', width: '14', height: '14', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' };

export function createNoteReferenceIcon(kind: keyof typeof noteReferenceIconPaths = 'note') {
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [name, value] of Object.entries(attributes)) icon.setAttribute(name, value);
  icon.setAttribute('data-note-reference-icon', kind);
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', noteReferenceIconPaths[kind]);
  icon.append(path);
  return icon;
}
