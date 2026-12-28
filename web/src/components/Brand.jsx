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
  return (
    <section className="banner" aria-label="REVIVE PK">
      <img src={shoe} alt="" width="848" height="520" />
      <Mark className="metal" />
      <div className="banner-text">
        <Wordmark />
        <p>Premium Imported Pre-loved Fashion &amp; Footwear</p>
      </div>
    </section>
  );
}
