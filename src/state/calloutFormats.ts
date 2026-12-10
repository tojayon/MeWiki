import { useCallback, useMemo, useSyncExternalStore } from "react";
import { normalizeCalloutAppearance, normalizeCalloutSubtitle, type ResearchCalloutBlock } from "../domain/researchCallout.ts";

export interface CalloutFormat extends Pick<ResearchCalloutBlock, "title" | "subtitle" | "text" | "appearance"> {
  id: string;
  name: string;
}

export const CALLOUT_FORMAT_NAME_LIMIT = 80;
const formatLimit = 100;
const storageKey = (libraryId: string) => "mewiki:library:" + encodeURIComponent(libraryId) + ":callout-formats:v1";

export const calloutFormatNameKey = (name: string) => name.trim().toLowerCase();

function readFormats(raw: string | null): CalloutFormat[] {
  try {
    const items: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(items)) return [];
    return items.filter((item): item is CalloutFormat => item && typeof item.id === "string" &&
      typeof item.name === "string" && !!item.name.trim() && typeof item.title === "string" && typeof item.text === "string")
      .map(item => {
        const subtitle = normalizeCalloutSubtitle(item.subtitle);
        return { id: item.id, name: item.name, title: item.title, ...(subtitle ? { subtitle } : {}), text: item.text, appearance: normalizeCalloutAppearance(item.appearance) };
      });
  } catch {
    return [];
  }
}

export function useCalloutFormats(libraryId: string) {
  const key = storageKey(libraryId);
  const subscribe = useCallback((notify: () => void) => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === key || event.key === null) notify();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [key]);
  const snapshot = useCallback(() => {
    try { return localStorage.getItem(key); } catch { return null; }
  }, [key]);
  const raw = useSyncExternalStore(subscribe, snapshot, () => null);
  const formats = useMemo(() => readFormats(raw), [raw]);
  const write = (next: CalloutFormat[]) => {
    localStorage.setItem(key, JSON.stringify(next));
    window.dispatchEvent(new StorageEvent("storage", { key }));
  };

  const save = (name: string, block: ResearchCalloutBlock, includeText: boolean, replaceId?: string) => {
    const current = readFormats(localStorage.getItem(key));
    const label = name.trim();
    const existing = current.find(item => calloutFormatNameKey(item.name) === calloutFormatNameKey(label));
    if (!label || label.length > CALLOUT_FORMAT_NAME_LIMIT || existing?.id !== replaceId) return "收藏格式已有变更，请重新确认名称。";
    if (!existing && current.length >= formatLimit) return "收藏格式已达上限，请先移除一个收藏。";
    const format: CalloutFormat = {
      id: existing?.id ?? crypto.randomUUID(),
      name: label,
      title: block.title,
      ...(block.subtitle ? { subtitle: { ...block.subtitle } } : {}),
      text: includeText ? block.text : "",
      appearance: normalizeCalloutAppearance(block.appearance),
    };
    write(existing ? current.map(item => item.id === existing.id ? format : item) : [...current, format]);
  };
  const remove = (id: string) => {
    const current = readFormats(localStorage.getItem(key));
    const next = current.filter(item => item.id !== id);
    if (next.length !== current.length) write(next);
  };
  return { formats, save, remove };
}
