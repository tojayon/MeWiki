import type { ResolvedAppearance } from '../state/appearance.ts';

const palettes = {
  light: { background: '#ffffff', primaryColor: '#f0f3f7', primaryTextColor: '#24282e', primaryBorderColor: '#809abe', lineColor: '#0076aa', secondaryColor: '#edf8dd', tertiaryColor: '#d9f2fd' },
  dark: { background: '#1d2024', primaryColor: '#002a3d', primaryTextColor: '#d7dce5', primaryBorderColor: '#00a9f3', lineColor: '#80d4f9', secondaryColor: '#223408', tertiaryColor: '#24282e', darkMode: true },
};

let pending: Promise<unknown> = Promise.resolve();

export function renderMermaidDiagram(id: string, source: string, appearance: ResolvedAppearance | 'paper', signal?: AbortSignal) {
  const result = pending.then(async () => {
    signal?.throwIfAborted();
    const { default: mermaid } = await import('mermaid');
    signal?.throwIfAborted();
    const paper = appearance === 'paper';
    const fontFamily = paper ? 'Noto Sans SC Variable, sans-serif' : 'system-ui, sans-serif';
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, htmlLabels: false,
      fontFamily, theme: 'base', flowchart: { htmlLabels: false, useMaxWidth: !paper }, sequence: { useMaxWidth: !paper },
      themeVariables: paper ? undefined : { ...palettes[appearance], fontFamily } });
    try { return await mermaid.render(id, source); }
    finally { document.getElementById(`d${id}`)?.remove(); }
  });
  pending = result.catch(() => {});
  return result;
}
