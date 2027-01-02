import { useEffect, useMemo, useState } from 'react';
import { filterProducts, sectionProducts } from '../../../../netlify/public/shop/lib.js';
import { api } from '../../lib/api.js';
import { timeAgo } from '../../lib/format.js';
import { ConfirmDialog, Field, Modal, Segmented, Switch, useToast } from '../ui.jsx';
import { LinkPicker } from './LinkPicker.jsx';
import { MediaPicker } from './MediaPicker.jsx';
import { PairPicker } from './PairPicker.jsx';

const MAX_SECTIONS = 20;
const MAX_PICKED = 24;
const NAMES = {
  trust: ['✅', 'Four promises', 'A-Grade checked, delivery, Cash on Delivery'], sizes: ['📏', 'Shop by size', 'All sizes in stock'],
  brands: ['🏷️', 'Shop by brand', 'All brands in stock'], videos: ['🎬', 'Videos', 'From “Videos & channel”, with the Follow button of your channel'], arrivals: ['🆕', 'New arrivals', 'The newest pairs'],
  discover: ['🧭', 'Find your pair', 'Ask, photo search, matchmaker, battle and size help'], kinds: ['🏃', 'Shop by type', 'Running, casual, trail and so on, from your stock'],
  popular: ['🔥', 'Popular now', 'Only when enough customers looked at pairs this week'], foryou: ['✨', 'For you', 'Different for every customer, from what they looked at and saved'],
  recent: ['🕘', 'Seen last', 'Only for customers who looked at pairs before'], reviews: ['⭐', 'Customer reviews', 'Only when you have shown a review'],
  wholesale: ['📦', 'Wholesale banner', 'Numbers come from your payment settings'], products: ['👟', 'Shoes', ''], banner: ['🖼️', 'Banner', ''], text: ['📝', 'Text', ''],
};
const NEW = {
  products: { title: '', source: 'filter', skus: [], gender: '', brand: '', size: '', max: null, limit: 8 },
  banner: { media: null, title: '', text: '', button: '', link: '' },
  text: { title: '', text: '' },
};
const CHOICES = [
  ['products', 'Shoes', 'A row of shoes: pairs you pick, or by brand, size or price. For example “Under 5,000” or “Eid picks”.'],
  ['banner', 'Banner', 'A photo or video with a heading, text and a button. Good for a sale or an announcement.'],
  ['text', 'Text', 'A heading and some text.'],
];
const isBuiltIn = (s) => !NEW[s.type];

/** Hero and sections of the shop's home page. Changes stay here until Save. */
export function HomeEditor({ data, onReload }) {
  const toast = useToast();
  const [home, setHome] = useState(data.home);
  const [open, setOpen] = useState(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState(null);
  const [saving, setSaving] = useState(false);
  const [uploads, setUploads] = useState(0);
  const dirty = JSON.stringify(home) !== JSON.stringify(data.home);
  const brands = useMemo(() => [...new Set(data.products.map((p) => p.brand).filter(Boolean))].sort(), [data.products]);
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const onBusy = (b) => setUploads((n) => n + (b ? 1 : -1));
  const setHero = (patch) => setHome((h) => ({ ...h, hero: { ...h.hero, ...patch } }));
  const setSection = (id, patch) => setHome((h) => ({ ...h, sections: h.sections.map((s) => (s.id === id ? { ...s, ...patch } : s)) }));
  const move = (i, by) => setHome((h) => {
    const l = [...h.sections];
    [l[i], l[i + by]] = [l[i + by], l[i]];
    return { ...h, sections: l };
  });
  const add = (type) => {
    const id = `s-${Date.now().toString(36)}`;
    setHome((h) => ({ ...h, sections: [{ id, type, hidden: false, ...structuredClone(NEW[type]) }, ...h.sections] }));
    setOpen(id);
    setAdding(false);
  };
  const save = async () => {
    setSaving(true);
    try {
      await api.put('/shop-admin/home', { home, version: data.version });
      toast('Saved. Customers see it within about 2 minutes.');
      await onReload();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setSaving(false);
    }
  };
  const preview = () => {
    try {
      const { hero, sections } = home;
      localStorage.setItem('revive.preview', JSON.stringify({ hero, sections: sections.filter((s) => !s.hidden) }));
    } catch {
      toast('This browser does not allow the preview', 'err');
      return;
    }
    window.open('/shop/?preview#/', 'revive-shop-preview');
  };
  const h = home.hero;

  return (
    <div className="stack shop-editor">
      <section className="card stack">
        <div><h2>Hero</h2><p className="faint small">The first thing customers see. Without your own photo or video it is the 3D shoe that turns by touch.</p></div>
        <div className="shop-hero">
          <MediaPicker use="hero" value={h.media} onChange={(media) => setHero({ media })} onBusy={onBusy} removeLabel="Use the 3D shoe"
            empty={<img src="/shop/img/hero.webp" alt="3D shoe" />} />
          <div className="stack">
            <Field label="Small line above"><input className="input" maxLength={40} value={h.eyebrow} onChange={(e) => setHero({ eyebrow: e.target.value })} /></Field>
            <Field label="Main heading" hint="Press Enter for a second line"><textarea className="textarea" rows={2} style={{ minHeight: 0 }} maxLength={80} value={h.title} onChange={(e) => setHero({ title: e.target.value })} /></Field>
            <Field label="Text below"><input className="input" maxLength={200} value={h.text} onChange={(e) => setHero({ text: e.target.value })} /></Field>
            <div className="form-grid">
              <Field label="First button"><input className="input" maxLength={24} value={h.button} onChange={(e) => setHero({ button: e.target.value })} /></Field>
              <Field label="It opens"><LinkPicker label="First button opens" brands={brands} value={h.link} onChange={(link) => setHero({ link })} /></Field>
              <Field label="Second button"><input className="input" maxLength={24} value={h.button2} onChange={(e) => setHero({ button2: e.target.value })} /></Field>
              <Field label="It opens"><LinkPicker label="Second button opens" brands={brands} value={h.link2} onChange={(link2) => setHero({ link2 })} /></Field>
            </div>
          </div>
        </div>
        <p className="faint small">A hero video plays without sound, in a loop, up to 30 seconds. Short videos open faster on mobile data.</p>
      </section>

      <div className="spread wrap">
        <div><h2>Sections</h2><p className="faint small">In this order, below the hero.</p></div>
        <button className="btn primary" disabled={home.sections.length >= MAX_SECTIONS} onClick={() => setAdding(true)}>+ Add section</button>
      </div>
      {home.sections.map((s, i) => {
        const [icon, name, note] = NAMES[s.type] || ['•', s.type, ''];
        const editable = !['trust', 'wholesale'].includes(s.type);
        return (
          <section key={s.id} className={`card shop-section ${s.hidden ? 'off' : ''}`}>
            <div className="shop-section-head">
              <span aria-hidden="true">{icon}</span>
              <div className="grow"><strong>{s.title || name}</strong><div className="faint small">{isBuiltIn(s) ? note : name}{s.type === 'products' ? ` · ${sectionProducts(data.products, s).length} in stock` : ''}</div></div>
              <Switch checked={!s.hidden} onChange={(v) => setSection(s.id, { hidden: !v })} label={s.hidden ? 'Hidden' : 'Shown'} />
              <div className="row shop-section-tools">
                <button className="btn sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${s.title || name} up`}>↑</button>
                <button className="btn sm" disabled={i === home.sections.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${s.title || name} down`}>↓</button>
                {editable && <button className="btn sm" aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? null : s.id)}>{open === s.id ? 'Close' : 'Edit'}</button>}
                {!isBuiltIn(s) && <button className="btn sm danger" onClick={() => setRemoving(s)}>Delete</button>}
              </div>
            </div>
            {editable && open === s.id && <SectionForm s={s} set={(patch) => setSection(s.id, patch)} products={data.products} brands={brands} onBusy={onBusy} />}
          </section>
        );
      })}

      <div className="shop-save">
        <span className="grow small muted">{uploads > 0 ? 'Uploading…' : dirty ? 'You have changes that are not saved' : data.updated_at ? `Saved ${timeAgo(data.updated_at)}${data.updated_by ? ` by ${data.updated_by}` : ''}` : 'Standard home page'}</span>
        {dirty && <button className="btn ghost" disabled={saving || uploads > 0} onClick={() => { setHome(data.home); setOpen(null); }}>Undo</button>}
        <button className="btn" onClick={preview}>Preview</button>
        <button className="btn primary" disabled={!dirty || saving || uploads > 0} onClick={save}>{saving ? 'Saving…' : 'Save'}</button>
      </div>

      {adding && (
        <Modal title="Add a section" onClose={() => setAdding(false)}>
          <div className="stack">
            {CHOICES.map(([type, title, about]) => (
              <button key={type} className="shop-choice" onClick={() => add(type)}><span className="big" aria-hidden="true">{NAMES[type][0]}</span><span><strong>{title}</strong><span className="muted small">{about}</span></span></button>
            ))}
          </div>
        </Modal>
      )}
      {removing && (
        <ConfirmDialog title="Delete this section?" danger confirmLabel="Delete" onCancel={() => setRemoving(null)}
          onConfirm={() => { setHome((x) => ({ ...x, sections: x.sections.filter((s) => s.id !== removing.id) })); setRemoving(null); }}>
          <p>“{removing.title || NAMES[removing.type][1]}” leaves the home page when you press Save. The shoes in it stay in your inventory.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

function SectionForm({ s, set, products, brands, onBusy }) {
  const [picking, setPicking] = useState(false);
  const title = (max, hint) => <Field label="Heading" hint={hint}><input className="input" maxLength={max} value={s.title} onChange={(e) => set({ title: e.target.value })} /></Field>;
  const limit = <Field label="How many pairs"><select className="select" value={s.limit} onChange={(e) => set({ limit: Number(e.target.value) })}>{[4, 6, 8, 12, 16, 24].map((n) => <option key={n}>{n}</option>)}</select></Field>;
  if (['sizes', 'brands', 'videos', 'discover', 'kinds', 'popular', 'foryou', 'recent', 'reviews'].includes(s.type)) return <div className="form-grid">{title(60)}</div>;
  if (s.type === 'arrivals') return <div className="form-grid">{title(60)}{limit}</div>;
  if (s.type === 'text') {
    return <div className="stack">{title(80)}<Field label="Text"><textarea className="textarea" rows={5} maxLength={2000} value={s.text} onChange={(e) => set({ text: e.target.value })} /></Field></div>;
  }
  if (s.type === 'banner') {
    return (
      <div className="shop-hero">
        <MediaPicker use="section" value={s.media} onChange={(media) => set({ media })} onBusy={onBusy} empty={<span className="faint small">No photo or video yet</span>} />
        <div className="stack">
          {title(80)}
          <Field label="Text"><textarea className="textarea" rows={3} style={{ minHeight: 0 }} maxLength={400} value={s.text} onChange={(e) => set({ text: e.target.value })} /></Field>
          <div className="form-grid">
            <Field label="Button"><input className="input" maxLength={24} placeholder="Shop now" value={s.button} onChange={(e) => set({ button: e.target.value })} /></Field>
            <Field label="It opens"><LinkPicker label="Button opens" brands={brands} value={s.link} onChange={(link) => set({ link })} /></Field>
          </div>
          <p className="faint small">Everything is optional. The button shows when it has a text and a place to open.</p>
        </div>
      </div>
    );
  }
  const shown = sectionProducts(products, s);
  const sizes = [...new Set(products.flatMap((p) => p.sizes))].sort((a, b) => parseFloat(a.replace(/^\D+/, '')) - parseFloat(b.replace(/^\D+/, '')));
  return (
    <div className="stack">
      {title(60, 'For example: Eid picks, Under PKR 5,000')}
      <Segmented value={s.source} onChange={(source) => set({ source })} options={[{ value: 'filter', label: 'By brand, size, price' }, { value: 'pick', label: 'I pick the pairs' }]} />
      {s.source === 'pick' ? (
        <div className="row wrap"><button className="btn" onClick={() => setPicking(true)}>Choose pairs</button><span className="small muted">{s.skus.length} picked, {shown.length} in stock. Sold pairs disappear by themselves.</span></div>
      ) : (
        <>
          <div className="form-grid">
            <Field label="For"><select className="select" value={s.gender} onChange={(e) => set({ gender: e.target.value })}><option value="">Everyone</option><option value="men">Men</option><option value="women">Women</option><option value="new">New arrivals</option></select></Field>
            <Field label="Brand"><select className="select" value={s.brand} onChange={(e) => set({ brand: e.target.value })}><option value="">All brands</option>{[...new Set([s.brand, ...brands])].filter(Boolean).map((b) => <option key={b}>{b}</option>)}</select></Field>
            <Field label="Size"><select className="select" value={s.size} onChange={(e) => set({ size: e.target.value })}><option value="">All sizes</option>{[...new Set([s.size, ...sizes])].filter(Boolean).map((x) => <option key={x}>{x}</option>)}</select></Field>
            <Field label="Highest price (PKR)"><input className="input" type="number" min="0" inputMode="numeric" placeholder="No limit" value={s.max ?? ''} onChange={(e) => set({ max: e.target.value ? Number(e.target.value) : null })} /></Field>
            {limit}
          </div>
          <p className="small muted">{filterProducts(products, s).length} pairs in stock match, {shown.length} are shown.</p>
        </>
      )}
      {!shown.length && <div className="alert warn">No pair in stock matches, so customers do not see this section.</div>}
      {picking && <PairPicker products={products} value={s.skus} max={MAX_PICKED} onClose={() => setPicking(false)} onDone={(skus) => { set({ skus }); setPicking(false); }} />}
    </div>
  );
}
