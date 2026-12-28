import { useEffect, useState } from 'react';

/** Day / night mode. Until the user picks one it follows the phone or computer setting. */
const KEY = 'revive-theme';
const media = window.matchMedia?.('(prefers-color-scheme: light)');
const listeners = new Set();

function stored() {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : null;
  } catch {
    return null;
  }
}

export const currentTheme = () => stored() || (media?.matches ? 'light' : 'dark');

export function applyTheme() {
  const theme = currentTheme();
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#ffffff' : '#050508');
  listeners.forEach((fn) => fn(theme));
  return theme;
}

export function setTheme(theme) {
  try {
    localStorage.setItem(KEY, theme);
  } catch { /* private mode: still switch for this visit */ }
  applyTheme();
}

media?.addEventListener?.('change', () => { if (!stored()) applyTheme(); });

export function useTheme() {
  const [theme, set] = useState(currentTheme);
  useEffect(() => {
    listeners.add(set);
    return () => listeners.delete(set);
  }, []);
  return [theme, setTheme];
}
