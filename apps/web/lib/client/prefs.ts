'use client';
// Display preferences kept in the browser and mirrored to a cookie (read before first paint by the root layout).

export const THEME_KEY = 'k-theme-v2';
export const DENSITY_KEY = 'k-density';

/** Applies a theme. "system" follows the operating system's light or dark setting. */
export function applyTheme(t: string) {
  try { localStorage.setItem(THEME_KEY, t); } catch { /* private mode */ }
  document.cookie = `k-theme2=${t}; path=/; max-age=31536000; samesite=lax`;
  const resolved = t === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : t;
  document.documentElement.dataset.theme = resolved;
  window.dispatchEvent(new CustomEvent('kestrel:theme', { detail: t }));
}

export type Density = 'comfortable' | 'compact';
export function currentDensity(): Density {
  try { return localStorage.getItem(DENSITY_KEY) === 'compact' ? 'compact' : 'comfortable'; } catch { return 'comfortable'; }
}
export function applyDensity(d: Density) {
  try { localStorage.setItem(DENSITY_KEY, d); } catch { /* private mode */ }
  document.documentElement.dataset.density = d;
  window.dispatchEvent(new CustomEvent('kestrel:density', { detail: d }));
}
