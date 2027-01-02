import { useLayoutEffect, useRef } from 'react';
import { countFrame, numberIn } from './count.js';

const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
export const still = () => calm.matches;

/** Ref for an element that shows one figure: it counts up from the figure shown before. */
export function useCounting(text) {
  const ref = useRef(null);
  const shown = useRef(0);
  useLayoutEffect(() => {
    const node = ref.current?.firstChild;
    const to = numberIn(text);
    const from = shown.current;
    if (to === null || to === from || !node || still() || document.hidden) {
      shown.current = to ?? 0;
      if (node) node.nodeValue = String(text); // a count that was still running may have left another figure
      return undefined;
    }
    let frame = 0;
    let start = 0;
    const step = (now) => {
      start ||= now;
      const t = (now - start) / 750;
      node.nodeValue = countFrame(String(text), from, t);
      shown.current = t < 1 ? numberIn(node.nodeValue) : to;
      if (t < 1) frame = requestAnimationFrame(step);
    };
    node.nodeValue = countFrame(String(text), from, 0);
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [text]);
  return ref;
}

/** Cards with the class "tilt" lean towards a mouse. A finger has no hover, so phones skip this. */
export function startTilt() {
  if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
  let card = null;
  let frame = 0;
  const flat = () => { card?.style.removeProperty('--rx'); card?.style.removeProperty('--ry'); card = null; };
  document.addEventListener('pointermove', (e) => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const over = still() ? null : e.target.closest?.('.tilt');
      if (over !== card) flat();
      if (!over) return;
      card = over;
      const box = over.getBoundingClientRect();
      over.style.setProperty('--rx', `${((0.5 - (e.clientY - box.top) / box.height) * 9).toFixed(2)}deg`);
      over.style.setProperty('--ry', `${(((e.clientX - box.left) / box.width - 0.5) * 11).toFixed(2)}deg`);
    });
  }, { passive: true });
  document.documentElement.addEventListener('pointerleave', flat);
}
