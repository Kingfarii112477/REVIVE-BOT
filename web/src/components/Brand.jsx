import { useState } from 'react';
import { Shoe3D } from './Shoe3D.jsx';
import shoe from '../assets/banner-shoe.webp';

/** The R mark, drawn as a mask so it takes the text colour or a metal finish. */
export const Mark = ({ className = '' }) => <span className={`mark ${className}`} aria-hidden="true" />;

export const Wordmark = ({ className = '' }) => <span className={`wordmark ${className}`}>REVIVE PK</span>;

export function Brand({ tag = 'Give Quality a Second Life! ♻\uFE0E' }) {
  return (
    <div className="brand">
      <Mark />
      <Wordmark />
      <span className="brand-tag">{tag}</span>
    </div>
  );
}

export function Banner() {
  const [live, setLive] = useState(false);
  return (
    <section className={`banner ${live ? 'is-3d' : ''}`} aria-label="REVIVE PK">
      <img src={shoe} alt="" width="848" height="520" />
      <Mark className="metal" />
      <Shoe3D onLive={setLive} />
      <div className="banner-text">
        <Wordmark />
        <p>Premium Imported Pre-loved Fashion &amp; Footwear</p>
      </div>
    </section>
  );
}
