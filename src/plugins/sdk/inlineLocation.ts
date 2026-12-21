import { validatePluginOrigin } from './manifest.ts';

export interface InlineLocation {
  label: string;
  href: string;
  path: string;
}

// Only the selected location comes from the provider. The application's address
// comes from the verified session, and the display text never leaves MeWiki.
export function inlineLocation(origin: string, value: unknown, display: string): InlineLocation | null {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== 2 || !Object.hasOwn(value, 'label') || !Object.hasOwn(value, 'locator')) return null;
  const { label, locator } = value as Record<string, unknown>;
  if (typeof label !== 'string' || !label.trim() || label.length > 4096 ||
      typeof locator !== 'string' || locator.length > 30000) return null;
  const path = label.trim();
  const text = display.trim() || path;
  if ([text, path].some(part => Array.from(part).some(c => c.charCodeAt(0) < 32 || c === '\u007f'))) return null;
  try {
    if (validatePluginOrigin(origin, true) !== origin) return null;
    const target: unknown = JSON.parse(locator);
    if (!target || typeof target !== 'object' || Array.isArray(target) ||
        !('v' in target) || target.v !== 1 || !('kind' in target) || target.kind !== 'position' ||
        Object.keys(target).length < 3) return null;
    // Literal parentheses can terminate a Markdown link in the middle of a locator.
    const hash = encodeURIComponent(locator).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
    return { label: text, path, href: origin + '/?page=reference#' + hash };
  } catch { return null; }
}
