import { useNavigate } from 'react-router-dom';
import { Badge, Empty } from '../../components/ui.jsx';
import { Funnel, Share, slices, TimeChart } from '../../components/ads/charts.jsx';
import { AdsLink, fmt, Kpi, label, Tip, useKeep, Val } from '../../components/ads/kit.jsx';
import { Block, Loaded, useAds } from './shared.jsx';
import { timeAgo } from '../../lib/format.js';

const SEVERITY = { critical: ['bad', '⛔'], warning: ['warn', '⚠️'], info: ['blue', 'ℹ️'] };
export function AlertList({ alerts, empty = 'No alerts. Everything Meta reported looks normal.' }) {
  if (!alerts.length) return <div className="empty small">{empty}</div>;
  return (
    <ul className="ads-alerts">{alerts.map((a) => (
      <li key={a.id}>
        <span aria-hidden="true">{SEVERITY[a.severity][1]}</span>
        <div className="grow"><strong>{a.title[0].toUpperCase() + a.title.slice(1)}</strong><div className="muted small">{a.body}</div><div className="faint small">{timeAgo(a.created_at)}{a.account_name ? ` · ${a.account_name}` : ''}</div></div>
        <Badge tone={SEVERITY[a.severity][0]} plain>{label(a.kind)}</Badge>
      </li>
    ))}</ul>
  );
}

export const ORIGINS = [
  ['AD', 'From an ad', 'var(--s1)', 'The customer tapped an ad we know before ordering.'],
  ['ORGANIC', 'Organic', 'var(--s2)', 'New customer who did not come from an ad.'],
  ['UNATTRIBUTED', 'Unattributed', 'var(--s3)', 'Came from an ad, but the ad is not in a connected account.'],
  ['UNKNOWN', 'Unknown', 'var(--faint)', 'Was already a customer before we started to record ads.'],
];
export const originParts = (origins, key) => ORIGINS.map(([k, text, color, hint]) => ({ label: text, color, hint, value: Number(origins[k]?.[key] || 0) }));

/** What the numbers of this period can and cannot say. */
export function Coverage({ c }) {
  const notes = [];
  if (c.meta === 'none') notes.push('No numbers from Meta for this period.');
  if (c.meta === 'partial') notes.push('Numbers from Meta cover only a part of this period. Fetch older months under Meta accounts.');
  if (c.tracking !== 'full') notes.push(`Orders are linked to ads only since ${c.tracking_since}. Earlier orders are "unknown", so ad revenue here is ${c.tracking === 'none' ? 'not known' : 'incomplete'}.`);
  if (c.missing_rates.length) notes.push(`${c.missing_rates.join(', ')} has no exchange rate, so its spend is not in the totals. Set it under Ads settings.`);
  return notes.length ? <div className="alert info ads-note">{notes.map((n) => <div key={n}>{n}</div>)}</div> : null;
}

export default function Overview({ filters }) {
  const state = useAds('/overview', filters);
  const reach = useAds('/reach', filters, 0);
  const navigate = useNavigate();
  const keep = useKeep();
  return (
    <Loaded state={state}>{(d) => {
      const none = Number(d.freshness.accounts) === 0;
      const a = d.now.ads || {};
      const b = d.previous.ads || {};
      const biz = d.now.business;
      const old = d.previous.business;
      const why = none ? 'Connect a Meta ad account' : a.spend_incomplete ? 'Set the exchange rate first' : 'No Meta numbers for this period';
      const noTrack = d.now.coverage.tracking === 'none' ? 'Ads were not recorded yet' : null;
      const line = (k) => d.days.map((x) => x[k]);
      const reached = reach.data?.length === 1 ? reach.data[0].reach : null;
      const adValue = (v) => (d.now.ads && !noTrack ? v : null);
      let [spend, revenue] = [0, 0];
      const roas = d.days.map((x) => { spend += x.spend || 0; revenue += x.revenue; return { day: x.day, roas: spend && !noTrack && !a.spend_incomplete ? revenue / spend : null }; });
      return (
        <>
          {none && <div className="card ads-start"><Empty icon="📊"><h2>No ad account connected yet</h2><p>Connect Meta once. Spend, chats and results of every ad then arrive here by themselves, about once an hour.</p><AdsLink className="btn primary" to="/ads/accounts">Connect Meta ads</AdsLink></Empty></div>}
          {!none && <Coverage c={d.now.coverage} />}
          <section className="ads-kpis top" aria-label="Main numbers">
            <Kpi hero label="Ad spend" value={a.spend} before={b.spend} good={null} f={fmt.rs} why={why} spark={line('spend')} tip="Money Meta charged for showing your ads, in rupees." />
            <Kpi hero label="Revenue from ads" value={adValue(a.revenue)} before={b.revenue} f={fmt.rs} why={noTrack || why} spark={line('revenue')} tip="Products of delivered orders whose customer tapped an ad first. Delivery charges, cancelled, returned and refunded orders are not in it." />
            <Kpi hero label="Gross profit from ads" value={adValue(a.gross_profit)} before={b.gross_profit} f={fmt.rs} why={noTrack || (a.cost_missing ? 'Purchase prices are missing' : why)} tip={`Delivered revenue minus purchase prices.${a.cost_missing ? ` ${a.cost_missing} delivered orders have no purchase price and are left out, so this is incomplete.` : ''}`} />
            <Kpi hero label="Net profit after ads" value={adValue(a.net_profit)} before={b.net_profit} f={fmt.rs} why={noTrack || (a.gross_profit === null && a.cost_missing ? 'Purchase prices are missing' : why)} tip="Gross profit from ads minus ad spend." />
          </section>
          {a.cost_missing > 0 && <div className="alert warn ads-note">Profit is incomplete: {a.cost_missing} delivered {a.cost_missing === 1 ? 'order has' : 'orders have'} no purchase price. <AdsLink to="/ads/profit">Enter it →</AdsLink></div>}

          <section className="ads-kpis" aria-label="Results">
            <Kpi label="Chats started" value={a.conversations} before={b.conversations} why={why} spark={line('conversations')} tip="WhatsApp conversations started, as Meta counts them (within 7 days of a tap)." />
            <Kpi label="Qualified leads" value={adValue(a.qualified_leads)} before={b.qualified_leads} why={noTrack || why} spark={line('qualified_leads')} tip="People from an ad who gave order details or asked for wholesale. Counted in our own app." />
            <Kpi label="Confirmed orders" value={adValue(a.confirmed_orders)} before={b.confirmed_orders} why={noTrack || why} spark={line('confirmed_orders')} tip="Orders confirmed by customers who tapped an ad first." />
            <Kpi label="Delivered orders" value={adValue(a.delivered_orders)} before={b.delivered_orders} why={noTrack || why} tip="Only delivered orders count as revenue." />
            <Kpi label="ROAS" value={adValue(a.roas)} before={b.roas} f={fmt.x} why={noTrack || (a.spend === 0 ? 'No spend' : why)} tip="Delivered revenue from ads ÷ ad spend. 1× means revenue equals spend; it is not profit yet." />
            <Kpi label="Cost per chat" value={a.cost_per_conversation} before={b.cost_per_conversation} good="down" f={fmt.rs} why={a.conversations === 0 ? 'No chats' : why} tip="Ad spend ÷ chats started." />
            <Kpi label="Cost per lead" value={adValue(a.cost_per_lead)} before={b.cost_per_lead} good="down" f={fmt.rs} why={noTrack || (a.qualified_leads === 0 ? 'No qualified leads' : why)} tip="Ad spend ÷ qualified leads." />
            <Kpi label="Cost per confirmed order" value={adValue(a.cost_per_order)} before={b.cost_per_order} good="down" f={fmt.rs} why={noTrack || (a.confirmed_orders === 0 ? 'No confirmed orders' : why)} tip="Ad spend ÷ confirmed orders from ads." />
            <Kpi label="Impressions" value={a.impressions} before={b.impressions} why={why} spark={line('impressions')} tip="How often your ads were on a screen." />
            <Kpi label="Reach" value={reached} before={null} good={null} why={reach.loading ? 'Asking Meta…' : reach.data?.length > 1 ? 'Choose one ad account' : reach.data?.[0]?.error || why} tip="Different people who saw an ad. Reach of days or accounts cannot be added up, so it is asked from Meta for the whole period." />
            <Kpi label="Clicks" value={a.clicks} before={b.clicks} why={why} spark={line('clicks')} tip="All clicks on your ads." />
            <Kpi label="Click rate" value={a.link_ctr} before={b.link_ctr} f={fmt.pct} why={why} tip="Clicks on the button or link ÷ impressions." />
          </section>

          {!none && <div className="ads-counts small">
            <AdsLink to="/ads/campaigns"><b>{d.counts.campaigns}</b> campaigns</AdsLink><span><b>{d.counts.campaigns_active}</b> active</span><span><b>{d.counts.campaigns_paused}</b> paused</span>
            <AdsLink to="/ads/ad-sets"><b>{d.counts.ad_sets}</b> ad sets</AdsLink><AdsLink to="/ads/ads"><b>{d.counts.ads_active}</b> ads running now</AdsLink>
          </div>}

          <div className="ads-grid">
            <Block wide title="Ad spend and revenue from ads" sub="Revenue on the day of delivery"><TimeChart kind="bar" title="Ad spend and delivered revenue from ads per day" rows={d.days} f={fmt.rs} series={[{ key: 'spend', label: 'Ad spend', color: 'var(--s1)' }, { key: 'revenue', label: 'Revenue from ads', color: 'var(--s2)' }]} /></Block>
            <Block title="From chat to delivery" tip="Chats are counted by Meta, the rest by our app. Orders may belong to people who wrote before this period.">
              {d.now.ads ? <Funnel steps={[{ label: 'Chats started', hint: 'Meta', value: a.conversations }, { label: 'Wrote to us', hint: 'app', value: adValue(a.chats) }, { label: 'Qualified leads', value: adValue(a.qualified_leads) }, { label: 'Confirmed orders', value: adValue(a.confirmed_orders) }, { label: 'Delivered', value: adValue(a.delivered_orders) }]} /> : <div className="empty small">{why}.</div>}
            </Block>
            <Block title="Chats per day"><TimeChart kind="bar" title="Chats started per day" rows={d.days} series={[{ key: 'conversations', label: 'Chats started', color: 'var(--s4)' }]} /></Block>
            <Block title="ROAS so far" tip="Running total since the first day of the period: delivered revenue ÷ spend. Single days would jump, because delivery comes days after the ad."><TimeChart title="ROAS since the first day" rows={roas} f={fmt.x} series={[{ key: 'roas', label: 'ROAS', color: 'var(--s2)' }]} empty="Not known for this period." /></Block>
            <Block title="Where delivered revenue came from" sub="Whole business"><Share parts={originParts(d.now.origins, 'revenue')} f={fmt.rs} /></Block>
            <Block title="Spend by campaign" sub="Tap to open"><Share solid title="Spend by campaign" parts={slices(d.top_campaigns, 'spend', a.spend)} f={fmt.rs} onPick={(c) => navigate(keep(`/ads/campaigns/${c.id}`))} /></Block>
            <Block title="Whole business" sub="All orders, with and without ads">
              <dl className="kv">
                <dt>Delivered revenue</dt><dd><strong>{fmt.rs(biz.revenue)}</strong> <span className="faint small">{fmt.rs(old.revenue)} before</span></dd>
                <dt>Gross profit</dt><dd><Val v={biz.gross_profit} f={fmt.rs} why="Purchase prices are missing" />{biz.cost_missing > 0 && biz.gross_profit !== null && <span className="ads-unknown small"> incomplete</span>}</dd>
                <dt>After ads</dt><dd><Val v={biz.net_after_ads} f={fmt.rs} why="Spend or purchase prices are not known" /></dd>
                <dt>After all expenses</dt><dd><Val v={biz.true_net} f={fmt.rs} why="Spend or purchase prices are not known" /></dd>
                <dt>Wholesale received</dt><dd>{fmt.rs(biz.wholesale_received)} <Tip text="Token and balance payments of wholesale buyers. Shown on its own: it is not in revenue or profit, because purchase prices of lots are not recorded." /></dd>
              </dl>
              <AdsLink className="small" to="/ads/profit"><u>Sales & profit →</u></AdsLink>
            </Block>
            <Block wide title="Alerts"><AlertList alerts={d.alerts} /></Block>
          </div>
        </>
      );
    }}</Loaded>
  );
}
