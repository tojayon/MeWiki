import { useLayoutEffect, useRef } from 'react';

export function useAiReviewSurface() {
  const rootRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const layout = rootRef.current?.closest<HTMLElement>('.research-notebook-layout');
    if (!layout) return;
    const covered = new Map<HTMLElement, boolean>();
    const restore = () => {
      for (const [element, inert] of covered) { element.inert = inert; element.removeAttribute('data-ai-review-covered'); }
      covered.clear();
    };
    const update = () => {
      restore();
      const selectors = '.research-reading-rail, .research-symbol-pane, .research-notebook-editor';
      for (const element of layout.querySelectorAll<HTMLElement>(selectors)) {
        covered.set(element, element.inert); element.inert = true; element.setAttribute('data-ai-review-covered', '');
      }
    };
    update();
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update); resize?.observe(layout);
    const chat = layout.querySelector('.mewiki-ai-floating-panel');
    const placement = new MutationObserver(update);
    if (chat) placement.observe(chat, { attributes: true, attributeFilter: ['data-placement'] });
    return () => { resize?.disconnect(); placement.disconnect(); restore(); };
  }, []);
  return rootRef;
}
