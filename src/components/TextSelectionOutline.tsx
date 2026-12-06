import { useEffect } from 'react';

type Bounds = { left: number; right: number; top: number; bottom: number };

function intersection(a: Bounds, b: Bounds): Bounds {
  return { left: Math.max(a.left, b.left), right: Math.min(a.right, b.right), top: Math.max(a.top, b.top), bottom: Math.min(a.bottom, b.bottom) };
}

function selectedLines(range: Range, viewport: Bounds): Bounds[] {
  const root = range.commonAncestorContainer;
  const boxes: Bounds[] = [], clips = new Map<Element, Bounds>();
  const clipFor = (element: Element | null): Bounds => {
    if (!element) return viewport;
    const cached = clips.get(element);
    if (cached) return cached;
    const parent = clipFor(element.parentElement);
    const style = getComputedStyle(element);
    const clipsX = style.overflowX !== 'visible', clipsY = style.overflowY !== 'visible';
    let result = parent;
    if ((clipsX || clipsY) && element.clientWidth && element.clientHeight) {
      const rect = element.getBoundingClientRect();
      result = intersection(parent, {
        left: clipsX ? rect.left + element.clientLeft : parent.left,
        right: clipsX ? rect.left + element.clientLeft + element.clientWidth : parent.right,
        top: clipsY ? rect.top + element.clientTop : parent.top,
        bottom: clipsY ? rect.top + element.clientTop + element.clientHeight : parent.bottom,
      });
    }
    clips.set(element, result);
    return result;
  };
  const collect = (text: Text) => {
    const parent = text.parentElement;
    if (!parent || parent.closest('.katex-mathml, .visually-hidden, [inert]') || getComputedStyle(parent).userSelect === 'none') return;
    const slice = document.createRange();
    slice.setStart(text, text === range.startContainer ? range.startOffset : 0);
    slice.setEnd(text, text === range.endContainer ? range.endOffset : text.length);
    for (const rect of slice.getClientRects()) {
      const box = intersection(rect, clipFor(parent));
      if (box.right > box.left && box.bottom > box.top) boxes.push(box);
    }
  };
  if (root instanceof Text) collect(root);
  else {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, node => !range.intersectsNode(node) ? NodeFilter.FILTER_REJECT
      : node instanceof Text ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) collect(node as Text);
  }

  // Adjacent rich-text runs on one visual line share a border. Preserve real gaps such as table columns.
  const lines: Bounds[] = [];
  for (const box of boxes.sort((a, b) => (a.top + a.bottom) - (b.top + b.bottom))) {
    const line = lines.findLast(line => box.top < line.bottom && box.bottom > line.top
      && Math.abs((line.top + line.bottom) - (box.top + box.bottom)) <= Math.min(line.bottom - line.top, box.bottom - box.top)
      && box.left <= line.right + 1 && box.right >= line.left - 1);
    if (!line) lines.push(box);
    else {
      line.left = Math.min(line.left, box.left); line.right = Math.max(line.right, box.right);
      line.top = Math.min(line.top, box.top); line.bottom = Math.max(line.bottom, box.bottom);
    }
  }
  return lines;
}

/** Outline native DOM selections without changing their contents, positions or clipboard behavior. */
export default function TextSelectionOutline() {
  useEffect(() => {
    const layer = document.createElement('div');
    layer.className = 'mewiki-text-selection-outline';
    layer.setAttribute('aria-hidden', 'true');
    let frame = 0;
    const paint = () => {
      const selection = document.getSelection();
      if (!selection || selection.isCollapsed || !selection.rangeCount || document.activeElement?.matches('input, textarea')) { layer.remove(); return; }
      const range = selection.getRangeAt(0), common = range.commonAncestorContainer;
      const origin = common instanceof Element ? common : common.parentElement;
      if (!origin || !document.body.contains(origin)) { layer.remove(); return; }
      const host = origin.closest(':popover-open, dialog:modal, :fullscreen') ?? document.body;
      layer.toggleAttribute('data-floating-chat', !!origin.closest('.mewiki-ai-floating-panel[data-placement="floating"]'));
      const viewport = { left: 0, top: 0, right: document.documentElement.clientWidth, bottom: document.documentElement.clientHeight };
      const boxes = selectedLines(range, viewport);
      if (!boxes.length) { layer.remove(); return; }
      const marks = boxes.map(box => {
        const mark = document.createElement('span');
        mark.className = 'mewiki-text-selection-rect';
        mark.style.cssText = `left:${box.left}px;top:${box.top}px;width:${box.right - box.left}px;height:${box.bottom - box.top}px`;
        return mark;
      });
      if (layer.parentElement !== host) host.append(layer);
      layer.replaceChildren(...marks);
    };
    const update = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(paint); };
    document.addEventListener('selectionchange', update);
    document.addEventListener('focusin', update);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      cancelAnimationFrame(frame);
      layer.remove();
      document.removeEventListener('selectionchange', update);
      document.removeEventListener('focusin', update);
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, []);
  return null;
}
