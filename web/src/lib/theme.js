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
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#e6e9ee' : '#0d1014');
  listeners.forEach((fn) => fn(theme));
  return theme;
}

/** from: the button that was pressed. The new mode opens as a circle around it, in browsers that can do that. */
export function setTheme(theme, from) {
  try {
    localStorage.setItem(KEY, theme);
  } catch { /* private mode: still switch for this visit */ }
  if (!from || !document.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    applyTheme();
    return;
  }
  const box = from.getBoundingClientRect();
  const root = document.documentElement;
  root.style.setProperty('--from-x', `${box.left + box.width / 2}px`);
  root.style.setProperty('--from-y', `${box.top + box.height / 2}px`);
  document.startViewTransition(() => { applyTheme(); });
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
