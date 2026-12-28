import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, qs } from '../lib/api.js';
import { useApi } from '../lib/hooks.js';
import { duration, fileSize, thumb } from '../lib/media.js';
import { ConfirmDialog, Empty, ErrorBox, Modal, PageHead, SalesBadge, Segmented, Skeleton, useToast } from '../components/ui.jsx';
import { still } from '../../../netlify/public/shop/lib.js';

const TYPES = [{ value: 'all', label: 'All' }, { value: 'image', label: 'Photos' }, { value: 'video', label: 'Videos' }];
const PAGE = 60;

export default function MediaLibrary() {
  const toast = useToast();
  const [type, setType] = useState('all');
  const [q, setQ] = useState('');
  const [items, setItems] = useState([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const { data: stats, reload: reloadStats } = useApi('/inventory/stats');

  const load = async (from = 0) => {
    setLoading(true);
    setError(null);
    try {
      const r = await api.get(`/inventory/media${qs({ type, q, limit: PAGE, offset: from })}`);
      setItems((x) => (from ? [...x, ...r.items] : r.items));
      setHasMore(r.has_more);
      setOffset(from);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    const t = setTimeout(() => load(0), q ? 250 : 0);
    return () => clearTimeout(t);
  }, [type, q]); // eslint-disable-line react-hooks/exhaustive-deps

  const remove = async () => {
    const m = deleting;
    try {
      await api.del(`/products/${m.product_id}/${m.kind === 'video' ? 'videos' : 'images'}/${m.id}`);
      setItems((x) => x.filter((i) => !(i.kind === m.kind && i.id === m.id)));
      setDeleting(null);
      setOpen(null);
      reloadStats();
      toast(m.kind === 'video' ? 'Video deleted' : 'Photo deleted');
    } catch (e) {
      toast(e.message, 'err');
    }
  };

  return (
    <>
      <PageHead title="Media library" sub="Every product photo and video. These are what the WhatsApp AI sends when a customer asks to see a pair." />
      <div className="stat-chips" style={{ marginBottom: 14 }}>
        <div className="stat-chip"><span className="faint small">Photos</span><b>{stats?.photos ?? '—'}</b></div>
        <div className="stat-chip"><span className="faint small">Videos</span><b>{stats?.videos ?? '—'}</b></div>
        <Link className="stat-chip" to="/products?missing_photos=true" style={{ color: 'inherit' }}>
          <span className="faint small">Products without photos</span><b style={{ color: stats?.missing_photos ? 'var(--warn)' : undefined }}>{stats?.missing_photos ?? '—'}</b>
        </Link>
      </div>
      <div className="toolbar">
        <Segmented value={type} onChange={setType} options={TYPES} />
        <input className="input" placeholder="Search by product name or SKU…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <ErrorBox error={error} />
      {loading && !items.length ? <Skeleton rows={4} /> : items.length === 0 ? (
        <div className="card"><Empty icon="🖼️">No media yet. Open a product in Inventory and upload photos or a video.</Empty></div>
      ) : (
        <div className="media-grid">
          {items.map((m) => (
            <div key={`${m.kind}-${m.id}`} className="media-tile">
              <div className="frame" onClick={() => setOpen(m)}>
                {m.kind === 'video'
                  ? (m.thumbnail_url ? <img src={still(m.thumbnail_url)} alt="" loading="lazy" /> : <video src={m.url} preload="metadata" muted playsInline />)
                  : <img src={thumb(m.url, 300)} alt="" loading="lazy" />}
                {m.kind === 'video' && <div className="play">▶</div>}
                {m.kind === 'image' && m.position === 0 && <span className="badge b-blue plain primary-flag">Main</span>}
              </div>
              <div className="info">
                <div className="ellipsis"><strong>{m.name}</strong></div>
                <div className="faint">{m.sku}{m.kind === 'video' && m.duration_sec ? ` · ${duration(m.duration_sec)}` : ''}{!m.active ? ' · hidden' : ''}</div>
              </div>
            </div>
          ))}
        </div>
      )}
      {hasMore && <div style={{ marginTop: 14 }}><button className="btn" disabled={loading} onClick={() => load(offset + PAGE)}>{loading ? 'Loading…' : 'Load more'}</button></div>}

      {open && (
        <Modal wide title={`${open.sku} · ${open.name}`} onClose={() => setOpen(null)}
          footer={<>
            <button className="btn danger" style={{ marginRight: 'auto' }} onClick={() => setDeleting(open)}>Delete</button>
            <a className="btn" href={open.url} target="_blank" rel="noreferrer">Open original</a>
            <Link className="btn primary" to={`/products?edit=${open.product_id}`}>Open product</Link>
          </>}>
          <div className="stack lightbox">
            {open.kind === 'video' ? <video src={open.url} poster={still(open.thumbnail_url) || undefined} controls autoPlay playsInline /> : <img src={open.url} alt="" />}
            <div className="row wrap small"><SalesBadge product={open} />
              <span className="faint">{open.kind === 'video' ? [duration(open.duration_sec), fileSize(open.bytes)].filter(Boolean).join(' · ') : open.position === 0 ? 'Main photo' : `Photo ${open.position + 1}`}</span>
            </div>
          </div>
        </Modal>
      )}
      {deleting && (
        <ConfirmDialog title={`Delete this ${deleting.kind === 'video' ? 'video' : 'photo'}?`} danger confirmLabel="Delete" onCancel={() => setDeleting(null)} onConfirm={remove}>
          <p>It is removed from {deleting.sku} and from Cloudinary. Customers will no longer receive it.</p>
        </ConfirmDialog>
      )}
    </>
  );
}
