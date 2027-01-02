import { useEffect, useRef } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { useApi } from '../lib/hooks.js';
import { useAdmin, useCan } from '../lib/admin.js';
import { phone } from '../lib/format.js';
import { ErrorBox, PageHead, Skeleton, Stat, useToast } from '../components/ui.jsx';
import { Battles } from '../components/shop/Battles.jsx';
import { Club } from '../components/shop/Club.jsx';
import { Features } from '../components/shop/Features.jsx';
import { HomeEditor } from '../components/shop/HomeEditor.jsx';
import { Insights } from '../components/shop/Insights.jsx';
import { Reviews } from '../components/shop/Reviews.jsx';
import { ShopProducts } from '../components/shop/ShopProducts.jsx';
import { VideoFeed } from '../components/shop/VideoFeed.jsx';

const PAGES = { products: ShopProducts, videos: VideoFeed, numbers: Insights, reviews: Reviews, battles: Battles, club: Club, features: Features };
const SHOP_URL = `${window.location.origin}/shop`;

/** Admin of the customer shop at /shop: its products, home page and links. Same login as the rest of the dashboard. */
export default function ShopAdmin() {
  const { tab = 'home' } = useParams();
  const inventory = useCan('inventory');
  const bar = useRef(null);
  // On a phone the tabs are wider than the screen: the open one must be in view.
  useEffect(() => { const on = bar.current?.querySelector('.active'); if (on) bar.current.scrollLeft = on.offsetLeft - bar.current.offsetLeft - 16; }, [tab]);
  const tabs = [['home', 'Home page'], ...(inventory ? [['products', 'Products']] : []), ['videos', 'Videos & channel'], ['numbers', 'Numbers'], ['reviews', 'Reviews'], ['battles', 'Battles'], ['club', 'Club'], ['features', 'Features'], ['info', 'Link & settings']];
  const { data, error, reload } = useApi('/shop-admin/home');
  if (!tabs.some(([k]) => k === tab)) return <Navigate to="/shop-admin" replace />;
  const Page = PAGES[tab];
  return (
    <>
      <PageHead title="Online shop" sub="Everything customers see at /shop. The shoes come from the same inventory the AI sells from.">
        <a className="btn" href="/shop" target="_blank" rel="noopener">Open the shop ↗</a>
      </PageHead>
      <div className="view-tabs" ref={bar}>
        {tabs.map(([k, label]) => <Link key={k} to={k === 'home' ? '/shop-admin' : `/shop-admin/${k}`} className={tab === k ? 'active' : ''}>{label}</Link>)}
      </div>
      {Page ? <Page /> : (
        <>
          <ErrorBox error={error} />
          {!data ? !error && <Skeleton rows={5} /> : tab === 'info' ? <Info data={data} /> : <HomeEditor key={data.version} data={data} onReload={reload} />}
        </>
      )}
    </>
  );
}

function Info({ data }) {
  const toast = useToast();
  const admin = useAdmin();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(SHOP_URL);
      toast('Link copied');
    } catch {
      toast('Copy did not work. Press and hold the link to copy it.', 'err');
    }
  };
  return (
    <div className="stack">
      <div className="grid stats">
        <Stat label="Pairs in the shop now" value={data.products.length} sub="In stock, for retail, with a photo" />
        <Stat label="Orders go to" value={<span style={{ fontSize: 18 }}>{phone(data.whatsapp)}</span>} sub="WhatsApp number of the shop" />
      </div>
      <div className="card stack">
        <h2>Shop link</h2>
        <div className="row wrap"><span className="mono" style={{ overflowWrap: 'anywhere' }}>{SHOP_URL}</span><button className="btn sm" onClick={copy}>Copy link</button></div>
        <p className="faint small">On a phone: open the link in the browser, then “Add to Home screen”. It opens like an app.</p>
      </div>
      <div className="card stack">
        <h2>Where to change the rest</h2>
        <p className="small"><Link to="/marketing"><u>Marketing agent</u></Link>: WhatsApp number of the shop</p>
        <p className="small"><Link to="/settings/payment"><u>Payments & orders</u></Link>: delivery charge, wholesale price, token and lot size</p>
        {admin.role === 'owner' && <p className="small"><Link to="/team"><u>Team & permissions</u></Link>: give someone a login for the shop only. Tick “Online shop”, “Inventory” and “Pricing”.</p>}
      </div>
    </div>
  );
}
