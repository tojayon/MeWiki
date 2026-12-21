import { escapeResearchMarkdownLabel } from "./researchMarkdownReferences.ts";
import { findResearchSymbolMention } from "./researchSymbolMentions.ts";

/** Only a typed ampersand in editable prose should start a local picker. */
export function locationTrigger(before: string) {
  if (!/[&＆]$/.test(before)) return false;
  const prefix = before.slice(0, -1);
  if (/[&＆]$/.test(prefix) || /(?:https?:\/\/|www\.)[^\s<>]*$/i.test(prefix) ||
      /\]\([^)]*$/.test(prefix) || /(?:^|\s)<[^>]*$/.test(prefix)) return false;
  // Use the same code, escape and unfinished math boundaries as the symbol picker.
  return !!findResearchSymbolMention(prefix + "￥", prefix.length + 1);
}

/** Keep arbitrary external links as ordinary Markdown. Only a local, versioned
 * position locator is an editable reference. The provider resolves its payload. */
export function isLocationHref(href: string | undefined): boolean {
  if (!href || href.length > 360100 || !/^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\/\?page=reference#/i.test(href)) return false;
  try {
    const target = new URL(href);
    const raw = decodeURIComponent(target.hash.slice(1));
    if (raw.length > 30000) return false;
    const value = JSON.parse(raw);
    return value?.v === 1 && value.kind === "position";
  } catch {
    return false;
  }
}

export type LocationLink = { href: string; label: string; path: string };

export function locationMarkdown({ href, label, path }: LocationLink) {
  if (!isLocationHref(href) || !path.trim()) throw Error("无效的实验位置。");
  const destination = href.replace(/[\s()<>"\\]/g, char => "%" + char.charCodeAt(0).toString(16).padStart(2, "0"));
  const visible = escapeResearchMarkdownLabel(label.trim() || path).replaceAll("&", "&amp;");
  // Markdown titles keep a readable path even when the user supplies short text.
  const title = path.replace(/[\r\n]+/g, " ").replace(/[&"\\|<>]/g, c => "&#" + c.charCodeAt(0) + ";");
  return "[" + visible + "](" + destination + ' "' + title + '")';
}
