import { useSyncExternalStore } from 'react';

export type Appearance = 'system' | 'light' | 'dark';
export type ResolvedAppearance = Exclude<Appearance, 'system'>;
const storageKey = 'mewiki:appearance';
const listeners = new Set<() => void>();
let preference: Appearance = 'system';
let resolved: ResolvedAppearance = 'light';
let media: MediaQueryList | undefined;

function readPreference(): Appearance {
  try {
    const value = window.localStorage.getItem(storageKey);
    return value === 'dark' || value === 'light' ? value : 'system';
  } catch { return 'system'; }
}

function applyAppearance(next: Appearance) {
  const scheme = next === 'system' ? (media?.matches ? 'dark' : 'light') : next;
  const changed = preference !== next || resolved !== scheme;
  preference = next;
  resolved = scheme;
  const root = document.documentElement;
  if (root.dataset.mewikiTheme !== scheme) {
    root.dataset.mewikiTheme = scheme;
    const chromeColor = getComputedStyle(root).getPropertyValue('--mewiki-ui-canvas').trim();
    if (chromeColor) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', chromeColor);
  }
  if (changed) listeners.forEach(listener => listener());
}

export function initializeAppearance() {
  if (media) return;
  media = window.matchMedia('(prefers-color-scheme: dark)');
  media.addEventListener('change', () => { if (preference === 'system') applyAppearance(preference); });
  window.addEventListener('storage', event => { if (event.key === storageKey || event.key === null) applyAppearance(readPreference()); });
  applyAppearance(readPreference());
}

export function setAppearance(next: Appearance) {
  try { window.localStorage.setItem(storageKey, next); } catch { }
  applyAppearance(next);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useAppearance() { return useSyncExternalStore(subscribe, () => preference, () => 'system' as const); }
export function useResolvedAppearance() { return useSyncExternalStore(subscribe, () => resolved, () => 'light' as const); }
