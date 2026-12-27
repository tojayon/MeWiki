import { SaxesParser, type SaxesTagNS } from 'saxes';

export const SVG_MIME = 'image/svg+xml';
export const MAX_SVG_BYTES = 100_000_000;
export class SvgImageError extends Error {}
const svgNamespace = 'http://www.w3.org/2000/svg';
const units: Record<string, number> = { '': 1, px: 1, pt: 96 / 72, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4 };
const invalid = () => new SvgImageError('SVG 文件无效，请选择完整的 UTF-8 SVG 图片。');
const active = () => new SvgImageError('请导出为静态 SVG，移除脚本、交互内容和外部资源后重试。');

function pixels(value?: string) {
  const match = /^(\d*\.?\d+(?:e[+-]?\d+)?)\s*(px|pt|pc|in|cm|mm)?$/i.exec(value?.trim() ?? '');
  return match ? Number(match[1]) * units[match[2]?.toLowerCase() ?? ''] : undefined;
}

function dimensions(tag: SaxesTagNS) {
  const { width, height, viewBox } = tag.attributes;
  const box = viewBox?.value.trim().split(/[\s,]+/).map(Number);
  const ratio = box?.length === 4 && box[2] > 0 && box[3] > 0 ? box[2] / box[3] : undefined;
  let w = pixels(width?.value), h = pixels(height?.value);
  if (ratio) {
    w ??= h === undefined ? box![2] : h * ratio;
    h ??= w / ratio;
  }
  if (w === undefined || h === undefined) return {};
  if (!(w > 0 && h > 0 && Number.isSafeInteger(Math.round(w)) && Number.isSafeInteger(Math.round(h)))) throw invalid();
  return { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) };
}

// SVG remains an image resource. Never insert imported XML into the host document.
function checkStyle(value: string) {
  if (/@import\b/i.test(value)) throw active();
  for (const match of value.matchAll(/url\s*\(\s*['"]?([^)'"]*)/gi)) {
    if (!match[1].trim().startsWith('#')) throw active();
  }
}

export function svgImageInfo(bytes: Uint8Array) {
  let size: { width?: number; height?: number } | undefined;
  let stylesheet: string | undefined;
  const parser = new SaxesParser({ xmlns: true });
  parser.on('error', () => { throw invalid(); });
  parser.on('xmldecl', ({ encoding }) => {
    if (encoding && !/^utf-?8$/i.test(encoding)) throw invalid();
  });
  // Common drawing programs emit an SVG 1.1 public identifier. Saxes does not resolve it.
  parser.on('doctype', value => { if (!/^\s*svg\b/.test(value) || value.includes('[')) throw active(); });
  parser.on('processinginstruction', ({ target }) => { if (target.toLowerCase() === 'xml-stylesheet') throw active(); });
  parser.on('opentag', tag => {
    if (!size) {
      if (tag.local !== 'svg' || tag.uri !== svgNamespace) throw invalid();
      size = dimensions(tag);
    }
    if (/^(?:script|foreignObject|iframe|object|embed|animate\w*|set|discard|handler|listener)$/i.test(tag.local)) throw active();
    if (tag.local === 'style') stylesheet = '';
    for (const attribute of Object.values(tag.attributes)) {
      const name = attribute.local.toLowerCase(), value = attribute.value.trim();
      if (attribute.uri === 'http://www.w3.org/2000/xmlns/') continue;
      if (name.startsWith('on') || attribute.name === 'xml:base') throw active();
      if (name === 'href' || name === 'src') {
        if (value && !value.startsWith('#') && !/^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(value)) throw active();
      } else if (name === 'style' || value.includes('(')) checkStyle(value);
    }
  });
  const append = (value: string) => { if (stylesheet !== undefined) stylesheet += value; };
  parser.on('text', append);
  parser.on('cdata', append);
  parser.on('closetag', tag => {
    if (tag.local === 'style') { checkStyle(stylesheet ?? ''); stylesheet = undefined; }
  });
  let source: string;
  try { source = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw invalid(); }
  parser.write(source).close();
  if (!size) throw invalid();
  return { mimeType: SVG_MIME, ...size };
}
