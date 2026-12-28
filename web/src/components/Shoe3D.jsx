import { useEffect, useRef, useState } from 'react';
import { still } from '../lib/motion.js';

// The 3D shoe of the online shop. One stage for the whole visit: it moves into each new drawing of the start page.
const FILE = '/shop/shoe.js';
let stage = null;
let shoe = null;

function build() {
  stage = document.createElement('div');
  stage.className = 'shoe-stage';
  stage.innerHTML = '<div class="grab"></div><div class="hint"></div><button type="button" class="move" hidden></button>'; // the parts shoe.js works with
  const flat = () => stage.classList.add('flat');
  shoe = import(/* @vite-ignore */ FILE)
    .then((m) => m.start(stage, flat, { fit: [3.9, 3.7], nap: 40 }))
    .then((s) => { stage.classList.remove('flat'); s.begin(); return s; })
    .catch(() => { flat(); return null; });
}

/** Calls onLive(true) when the shoe can be seen. Without WebGL, or with data saver on, the photo below it stays. */
export function Shoe3D({ onLive }) {
  const place = useRef(null);
  const [wait, setWait] = useState(!stage);
  useEffect(() => {
    if (!wait) return undefined;
    if (navigator.connection?.saveData) return undefined;
    const timer = setTimeout(() => setWait(false), 700); // the figures of the page come first
    return () => clearTimeout(timer);
  }, [wait]);
  useEffect(() => {
    if (wait) return undefined;
    if (!stage) build();
    const box = place.current;
    box.append(stage);
    let here = true;
    const tell = () => here && onLive(!stage.classList.contains('flat') && stage.classList.contains('live'));
    const watch = new MutationObserver(tell);
    watch.observe(stage, { attributeFilter: ['class'] });
    tell();
    const look = (e) => {
      if (e.pointerType !== 'mouse' || still()) return;
      const b = banner.getBoundingClientRect();
      shoe?.then((s) => s?.look((e.clientX - b.left) / b.width * 2 - 1, (e.clientY - b.top) / b.height * 2 - 1));
    };
    const away = () => shoe?.then((s) => s?.look(0, 0));
    const banner = box.closest('.banner');
    banner.addEventListener('pointermove', look);
    banner.addEventListener('pointerleave', away);
    return () => { here = false; watch.disconnect(); banner.removeEventListener('pointermove', look); banner.removeEventListener('pointerleave', away); };
  }, [wait, onLive]);
  return <div ref={place} className="banner-3d" aria-hidden="true" />;
}
