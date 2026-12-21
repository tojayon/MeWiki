import type { ExternalContent } from "../../integrations/externalContent.ts";
import { validatePluginOrigin } from "./manifest.ts";

export interface SavedTable {
  columns: string[];
  rows: string[][];
  total: number;
  offset: number;
  heat?: (number | null)[][];
}
export interface LocalPreview {
  table?: SavedTable;
  image?: string;
  caption?: string;
  legend?: string[];
}
export interface LocalData {
  origin: string;
  locator: string;
  preview: LocalPreview;
}

export interface ComparedRow {
  path: string;
  label: string;
  previous?: string;
  current?: string;
  beforeDetails?: string;
  afterDetails?: string;
}

// The provider sends the current rows only. Never send previous values or the
// note to a provider. Keys are stable even when labels or row order change.
export function compareLocalRows(saved: SavedTable, current: unknown): ComparedRow[] {
  if (!current || typeof current !== "object" || saved.offset || saved.total !== saved.rows.length) invalid();
  const { key, value, label, rows } = current as { key: number; value: number; label: number; rows: unknown };
  const slots = [key, value, label];
  const width = saved.columns.length;
  if (slots.some(n => !Number.isInteger(n) || n < 0 || n >= width) || new Set(slots).size !== slots.length ||
      !Array.isArray(rows) || rows.length > 3000) invalid();
  const index = (items: unknown[]) => {
    const map = new Map<string, string[]>();
    for (const row of items) {
      if (!strings(row, width) || row.length !== width || !row[key] || map.has(row[key])) invalid();
      map.set(row[key], row);
    }
    return map;
  };
  const before = index(saved.rows), after = index(rows);
  const result: ComparedRow[] = [];
  for (const path of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(path), b = after.get(path);
    if (a && b && a.every((cell, i) => b[i] === cell)) continue;
    const details = (cells?: string[]) => cells?.filter((_, i) =>
      i !== key && i !== value && a && b && a[i] !== b[i]).join(" · ");
    result.push({ path, label: (b ?? a!)[label], previous: a?.[value], current: b?.[value],
      beforeDetails: details(a), afterDetails: details(b) });
  }
  return result;
}

function invalid(): never { throw Error("无法读取这份本机引用，请核对来源和版本。"); }
function strings(value: unknown, max: number): value is string[] {
  return Array.isArray(value) && value.length <= max && value.every(item => typeof item === 'string');
}

// Only non-executable text, rectangular tables and locally produced raster images.
// The locator is opaque to the notebook and is never treated as a URL.
export function localData(content: ExternalContent): LocalData {
  const data = content.data as unknown as LocalData;
  if (validatePluginOrigin(data.origin, true) !== data.origin ||
      typeof data.locator !== "string" || !data.locator.trim() || data.locator.length > 30000) invalid();
  const p = data.preview;
  if (!p || typeof p !== 'object' || Array.isArray(p) ||
      (!p.image && !p.table) || (p.caption !== undefined && typeof p.caption !== "string") ||
      (p.legend !== undefined && !strings(p.legend, 32))) invalid();
  if (p.image !== undefined && (typeof p.image !== 'string' ||
      !/^data:image\/(?:png|webp|jpeg);base64,[a-zA-Z0-9+/]+={0,2}$/.test(p.image))) invalid();
  if (p.table !== undefined) {
    const t = p.table;
    if (!t || !strings(t.columns, 512) || !t.columns.length || !Array.isArray(t.rows) ||
        !t.rows.length || t.rows.length > 3000 || !Number.isSafeInteger(t.total) ||
        !Number.isSafeInteger(t.offset) || t.offset < 0 || t.total < t.offset + t.rows.length ||
        t.rows.some(row => !strings(row, t.columns.length) || row.length !== t.columns.length)) invalid();
    if (t.heat !== undefined && (!Array.isArray(t.heat) || t.heat.length !== t.rows.length ||
        t.heat.some(row => !Array.isArray(row) || row.length !== t.columns.length ||
          row.some(v => v !== null && !(typeof v === "number" && v >= 0 && v <= 1))))) invalid();
  }
  return data;
}
