import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Field, OrderStatus, useToast } from '../../components/ui.jsx';
import { Funnel, Ring, Share, TimeChart } from '../../components/ads/charts.jsx';
import { AdsLink, DataTable, Destination, fmt, Kpi, niceDay, StatusTag, Tip, today, Unknown, Val } from '../../components/ads/kit.jsx';
import { useAdmin } from '../../lib/admin.js';
import { api } from '../../lib/api.js';
import { can, dateTime, phone } from '../../lib/format.js';
import { useApi } from '../../lib/hooks.js';
import { AlertList, Coverage, originParts } from './Overview.jsx';
import { Block, Loaded, useAds } from './shared.jsx';

/* ---------------------------------------------------------------- WhatsApp numbers */

/** A number keeps its colour in every chart, whatever its rank. */
const byNumber = (numbers, key) => numbers.slice(0, 5).map((n, i) => ({ label: n.name, value: Number(n[key]), color: `var(--s${i + 1})` }));

export function Numbers({ filters }) {
  const state = useAds('/numbers', filters);
  return <Loaded state={state}>{(d) => (
    <>
      <Coverage c={d.coverage} />
      <Block wide title="Your WhatsApp numbers" tip="A customer belongs to an ad when Meta sent the ad's id with their message.">
        <DataTable sort={{ key: 'from_ads', dir: -1 }} rows={d.numbers} columns={[
          { key: 'name', label: 'Number', left: true, render: (n) => <div><strong>{n.name}</strong><div className="faint small">{n.phone || 'No number shown by Meta'}</div></div> },
          { key: 'customers', label: 'People who wrote' }, { key: 'from_ads', label: 'From ads' }, { key: 'organic', label: 'Organic', tip: 'New customers without an ad' },
          { key: 'unknown', label: 'Unknown', tip: 'Were customers before ads were recorded' }, { key: 'qualified_leads', label: 'Leads from ads' }, { key: 'confirmed_orders', label: 'Orders' }, { key: 'ad_orders', label: 'Orders from ads' },
          { key: 'revenue', label: 'Delivered', f: fmt.rs }, { key: 'ad_revenue', label: 'Delivered, from ads', f: fmt.rs },
        ]} />
      </Block>
      <div className="ads-grid">
        <Block title="People from ads, by number"><Share solid title="People from ads" parts={byNumber(d.numbers, 'from_ads')} /></Block>
        <Block title="Delivered revenue from ads, by number"><Share title="Delivered revenue from ads" parts={byNumber(d.numbers, 'ad_revenue')} f={fmt.rs} /></Block>
      </div>
      <Block wide title="Which ad opens which number" tip="A number is shown only with proof. The text of an ad is never taken as proof.">
        <DataTable rows={d.ads} sort={{ key: 'spend', dir: -1 }} empty="No running ads in this period." columns={[
          { key: 'name', label: 'Ad', left: true, render: (a) => <div className="ads-name"><AdsLink to={`/ads/ads/${a.id}`}><strong>{a.name}</strong></AdsLink><div className="faint small">{a.campaign_name}</div></div> },
          { key: 'effective_status', label: 'Status', left: true, render: (a) => <StatusTag s={a.effective_status} /> },
          { key: 'destination', label: 'Opens', left: true, value: (a) => a.destination?.phone || '', render: (a) => <Destination d={a.destination} /> },
          { key: 'spend', label: 'Spend', f: fmt.rs }, { key: 'conversations', label: 'Chats (Meta)' }, { key: 'chats', label: 'Wrote (app)' },
        ]} />
      </Block>
    </>
  )}</Loaded>;
}

export function Leads({ filters }) {
  const state = useAds('/leads', filters);
  const admin = useAdmin();
  return <Loaded state={state}>{(d) => (
    <>
      <Coverage c={d.coverage} />
      <div className="ads-grid">
        <Block title="From chat to delivery">{d.funnel ? <Funnel steps={[{ label: 'Chats started', hint: 'Meta', value: d.funnel.conversations }, { label: 'Wrote to us', hint: 'app', value: d.funnel.chats }, { label: 'Qualified leads', value: d.funnel.qualified_leads }, { label: 'Confirmed orders', value: d.funnel.confirmed_orders }, { label: 'Delivered', value: d.funnel.delivered_orders }]} /> : <div className="empty small">No Meta numbers for this period.</div>}</Block>
        <Block title="Confirmed orders, by origin" sub="Whole business"><Share parts={originParts(d.origins, 'confirmed_orders')} /></Block>
      </div>
      <Block wide title="People who came from ads" sub={`${d.leads.length}${d.leads.length === 200 ? ' newest' : ''}`}>
        <DataTable rows={d.leads.map((l) => ({ ...l, id: `${l.customer_id}-${l.touched_at}` }))} empty="Nobody who tapped an ad has written in this period." columns={[
          { key: 'touched_at', label: 'When', left: true, render: (l) => <span className="nowrap">{dateTime(l.touched_at)}</span> },
          { key: 'customer_name', label: 'Customer', left: true, value: (l) => l.customer_name || '', render: (l) => (l.customer_id ? <div><strong>{l.customer_name || phone(l.phone)}</strong>{l.returning && <> <Badge tone="violet" plain>Returning</Badge></>}<div className="faint small">{l.customer_name ? phone(l.phone) : ''}</div></div> : <span className="faint">Hidden</span>) },
          { key: 'ad_name', label: 'Last ad', left: true, value: (l) => l.ad_name || '', render: (l) => (l.ad_name ? <div className="ads-name"><AdsLink to={`/ads/ads/${l.ad_id}`}>{l.ad_name}</AdsLink><div className="faint small">{l.campaign_name}</div></div> : l.unattributed ? <span title={`Ad ${l.ad_id} is not in a connected account`}><Badge tone="warn" plain>UNATTRIBUTED</Badge></span> : <span className="muted">{l.source_type === 'post' ? 'A post, not an ad' : 'Meta sent no ad id'}</span>) },
          { key: 'first_ad_id', label: 'First ad', left: true, value: (l) => l.first_ad_id || '', render: (l) => (!l.first_ad_id ? <span className="faint">–</span> : l.first_ad_id === l.ad_id ? <span className="muted">same</span> : <AdsLink to={`/ads/ads/${l.first_ad_id}`}><u>another ad</u></AdsLink>) },
          { key: 'number_name', label: 'Arrived on', left: true },
          { key: 'last_order', label: 'Result', left: true, value: (l) => l.last_order?.value || 0, render: (l) => (l.last_order ? <div><OrderStatus status={l.last_order.status} /> <span className="small">{l.last_order.number} · {fmt.rs(l.last_order.value)}</span></div> : l.wholesale ? <Badge tone="violet" plain>Wholesale enquiry</Badge> : <span className="faint">No order yet</span>) },
        ]} />
        {!can(admin, 'customers') && <p className="faint small">Names and numbers are shown to team members with the customers permission.</p>}
      </Block>
    </>
  )}</Loaded>;
}

/* ---------------------------------------------------------------- sales, profit, expenses */

function MissingCosts({ rows, reload }) {
  const toast = useToast();
  const allowed = can(useAdmin(), 'pricing');
  const [costs, setCosts] = useState({});
  if (!rows.length) return null;
  const save = async (sku) => {
    try { const r = await api.post('/ads/costs', { sku, cost: costs[sku] }); toast(`Saved for ${r.updated} sold item${r.updated === 1 ? '' : 's'}`); reload(); } catch (e) { toast(e.message, 'err'); }
  };
  return (
    <Block wide title="Purchase prices missing" sub="Without them profit is incomplete">
      {!allowed && <p className="muted small">Only team members with the pricing permission can enter them.</p>}
      <div className="table-wrap"><table><tbody>{rows.map((r) => (
        <tr key={r.sku}><td><strong>{r.product_name}</strong><div className="faint small">{r.sku} · {r.orders} delivered</div></td>
          <td>{allowed && <form className="row" style={{ justifyContent: 'flex-end' }} onSubmit={(e) => { e.preventDefault(); save(r.sku); }}><input className="input" style={{ width: 130 }} type="number" min="1" step="any" placeholder="You paid, Rs" aria-label={`Purchase price of ${r.product_name}`} value={costs[r.sku] || ''} onChange={(e) => setCosts({ ...costs, [r.sku]: e.target.value })} /><button className="btn sm" disabled={!costs[r.sku]}>Save</button></form>}</td></tr>
      ))}</tbody></table></div>
      <p className="faint small">For new products, fill in "purchase price" in the inventory; it is then copied into each order by itself.</p>
    </Block>
  );
}

function MoneyShare({ b, spend }) {
  if (b.true_net === null) return <div className="empty small"><Unknown>Not known yet</Unknown><p>Needs purchase prices and the ad spend of every day.</p></div>;
  const parts = [{ label: 'Purchase prices', value: b.known_cost, color: 'var(--s1)' }, { label: 'Meta ads', value: spend || 0, color: 'var(--s3)' }, { label: 'Other expenses', value: b.other_expenses, color: 'var(--s4)' }, ...(b.true_net >= 0 ? [{ label: 'Net profit', value: b.true_net, color: 'var(--s2)' }] : [])];
  return <>{b.true_net < 0 && <p className="small ads-bad">⛔ Costs were {fmt.rs(-b.true_net)} higher than sales, so there is no profit slice. The donut shows the costs.</p>}<Share title="Where the sales money went" parts={parts} f={fmt.rs} /></>;
}

export function Profit({ filters }) {
  const state = useAds('/profit', filters);
  return <Loaded state={state}>{(d) => {
    const b = d.now.business;
    const old = d.previous.business;
    const none = 'Purchase prices are missing';
    const net = b.gross_profit === null ? none : d.now.ads?.spend_incomplete ? 'Set the exchange rate first' : 'Ad spend is not known for all days';
    const row = (sign, text, v, tip, strong) => <tr className={strong ? 'sum' : ''}><td>{sign}</td><td>{text} {tip && <Tip text={tip} />}</td><td className="right nowrap"><Val v={v} f={fmt.rs} /></td></tr>;
    return (
      <>
        <Coverage c={d.now.coverage} />
        <section className="ads-kpis top">
          <Kpi hero label="Delivered revenue" value={b.revenue} before={old.revenue} f={fmt.rs} spark={d.days.map((x) => x.revenue_all)} tip="Products of all delivered orders, with and without ads. Delivery charges are not in it." />
          <Kpi hero label="Gross profit" value={b.gross_profit} before={old.gross_profit} f={fmt.rs} why={none} tip="Delivered revenue minus purchase prices." />
          <Kpi hero label="After ads" value={b.net_after_ads} before={old.net_after_ads} f={fmt.rs} why={net} tip="Gross profit minus all ad spend." />
          <Kpi hero label="True net profit" value={b.true_net} before={old.true_net} f={fmt.rs} why={net} tip="After ads and all expenses you entered. Expenses that nobody entered are not in it." />
        </section>
        {b.cost_missing > 0 && <div className="alert warn ads-note">{b.cost_missing} of {b.delivered_orders} delivered orders have no purchase price. They are left out of profit, so it is incomplete.</div>}
        <div className="ads-grid">
          <Block wide title="Sales and ad spend per day" sub="Whole business"><TimeChart kind="bar" title="Delivered sales and ad spend per day" rows={d.days} f={fmt.rs} series={[{ key: 'spend', label: 'Ad spend', color: 'var(--s1)' }, { key: 'revenue_all', label: 'Delivered sales', color: 'var(--s2)' }]} /></Block>
          <Block title="How the profit is made up">
            <table className="ads-ledger"><tbody>
              {row('', 'Delivered revenue', b.revenue)}
              {b.cost_missing > 0 && row('−', 'of orders without purchase price', b.revenue - b.known_revenue, 'Left out until the purchase price is known.')}
              {row('−', 'Purchase prices', b.known_cost)}
              {row('=', 'Gross profit', b.gross_profit, null, true)}
              {row('−', 'Ad spend', d.now.ads ? d.now.ads.spend : null, 'From Meta.')}
              {row('−', 'Other expenses', b.other_expenses, 'Only what you entered below.')}
              {row('=', 'True net profit', b.true_net, null, true)}
            </tbody></table>
            <dl className="kv"><dt>Profit margin</dt><dd><Val v={b.margin} f={fmt.pct} /></dd><dt>Delivery charges received</dt><dd>{fmt.rs(b.delivery_collected)} <Tip text="Advance delivery charges of confirmed orders. Kept apart: they are not revenue. If the courier costs more or less, enter the courier bill as an expense." /></dd><dt>Wholesale received</dt><dd>{fmt.rs(b.wholesale_received)} <Tip text="Token and balance payments of wholesale buyers. Not in revenue or profit, because the purchase price of a lot is not recorded." /></dd></dl>
          </Block>
          <Block title="Where the sales money went" sub="Orders with a known purchase price"><MoneyShare b={b} spend={d.now.ads?.spend} /></Block>
          <Block wide title="Advertising per month" sub="Last 12 months"><TimeChart kind="bar" title="Ad spend per month" rows={d.months} x={(m) => new Date(`${m.month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' })} f={fmt.rs} series={[{ key: 'spend', label: 'Ad spend', color: 'var(--s1)' }]} /></Block>
        </div>
        <MissingCosts rows={d.missing_costs} reload={state.reload} />
      </>
    );
  }}</Loaded>;
}

const CATEGORIES = ['Packing', 'Courier', 'Salaries', 'Rent', 'Photos & video', 'Software', 'Repairs', 'Other'];
const PERIOD = { daily: 'Today', weekly: 'This week', monthly: 'This month' };
export function Budget({ filters }) {
  const state = useAds('/profit', filters);
  const settings = useApi('/ads/settings', { interval: 60000 });
  const toast = useToast();
  const blank = { day: today(), category: 'Packing', amount: '', note: '' };
  const [e, setE] = useState(blank);
  const act = async (work, text) => { try { await work(); toast(text); state.reload(); return true; } catch (x) { toast(x.message, 'err'); return false; } };
  const add = async (ev) => { ev.preventDefault(); if (await act(() => api.post('/ads/expenses', { ...e, note: e.note || null }), 'Expense added')) setE(blank); };
  const limit = settings.data?.settings.daily_limit;
  return (
    <>
      <div className="ads-grid three">{(settings.data?.budgets || []).map((b) => (
        <Block key={b.period} title={PERIOD[b.period]} sub={b.from === today() ? niceDay(b.from) : `since ${niceDay(b.from)}`}>
          {b.limit ? <div className="row ads-budget"><Ring percent={b.percent} label={PERIOD[b.period]} tone={b.percent >= 100 ? 'bad' : b.percent >= 75 ? 'warn' : 'good'} /><div><strong>{fmt.rs(b.spent)}</strong><div className="muted small">of {fmt.rs(b.limit)}</div><div className="small">{b.percent >= 100 ? <span className="ads-bad">⛔ {fmt.rs(b.spent - b.limit)} over</span> : `${fmt.rs(b.limit - b.spent)} left`}</div></div></div>
            : <div><strong>{fmt.rs(b.spent)}</strong> <span className="muted small">spent</span><p className="faint small">No budget set. <AdsLink to="/ads/settings"><u>Set one →</u></AdsLink></p></div>}
        </Block>
      ))}</div>
      <p className="faint small">These budgets only warn you. They never stop or change an ad; that is done in Ads Manager.</p>
      <Loaded state={state}>{(d) => (
        <>
          <Coverage c={d.now.coverage} />
          <div className="ads-grid">
            <Block title="Ad spend per day" sub={limit ? `Dashed line: daily limit ${fmt.rs(limit)}` : undefined}><TimeChart kind="bar" title="Ad spend per day" rows={d.days} f={fmt.rs} series={[{ key: 'spend', label: 'Ad spend', color: 'var(--s1)' }]} line={limit ? { value: limit, label: 'Daily limit' } : undefined} /></Block>
            <Block title="Alerts"><AlertList alerts={(settings.data?.alerts || []).slice(0, 30)} /></Block>
          </div>
          <Block wide title="Other expenses" sub={`${fmt.rs(d.now.business.other_expenses)} in this period`}>
            <form className="ads-expense" onSubmit={add}>
              <Field label="Day"><input className="input" type="date" required max={today()} value={e.day} onChange={(x) => setE({ ...e, day: x.target.value })} /></Field>
              <Field label="For what"><input className="input" list="ads-cats" required maxLength="60" value={e.category} onChange={(x) => setE({ ...e, category: x.target.value })} /><datalist id="ads-cats">{CATEGORIES.map((c) => <option key={c} value={c} />)}</datalist></Field>
              <Field label="Amount, Rs"><input className="input" type="number" min="1" step="any" required value={e.amount} onChange={(x) => setE({ ...e, amount: x.target.value })} /></Field>
              <Field label="Note"><input className="input" maxLength="300" value={e.note} onChange={(x) => setE({ ...e, note: x.target.value })} /></Field>
              <button className="btn primary">Add</button>
            </form>
            <DataTable rows={d.expenses} empty="No expenses entered for this period. Do not enter ad spend here: it comes from Meta." columns={[
              { key: 'day', label: 'Day', left: true, render: (x) => niceDay(x.day, true) }, { key: 'category', label: 'For what', left: true }, { key: 'note', label: 'Note', left: true, render: (x) => x.note || <span className="faint">–</span> }, { key: 'amount', label: 'Amount', f: fmt.rs },
              { key: 'x', label: '', value: () => 0, render: (x) => <button className="btn ghost sm" aria-label={`Delete ${x.category}`} onClick={() => window.confirm(`Delete ${x.category}, ${fmt.rs(x.amount)}?`) && act(() => api.del(`/ads/expenses/${x.id}`), 'Deleted')}>Delete</button> },
            ]} />
          </Block>
        </>
      )}</Loaded>
    </>
  );
}

/* ---------------------------------------------------------------- settings */

const FIELDS = [
  ['daily_limit', 'Daily limit, Rs', 'Empty = no limit'], ['weekly_budget', 'Weekly budget, Rs', 'Monday to Sunday'], ['monthly_budget', 'Monthly budget, Rs', 'Warns at 50, 75, 90 and 100%'],
  ['cost_increase_percent', 'Warn when costs rise by, %', 'Last 3 days against the 3 before'], ['no_result_spend', 'Warn after this much without a chat, Rs', 'In 3 days, per campaign'],
  ['touch_window_days', 'An order belongs to an ad for, days', 'After the customer tapped it'], ['sync_minutes', 'Fetch from Meta every, minutes', 'At least 30'],
];
export function AdsSettings() {
  const state = useApi('/ads/settings');
  const [form, setForm] = useState(null);
  const [rate, setRate] = useState({});
  const toast = useToast();
  return <Loaded state={state}>{(d) => {
    const v = form || d.settings;
    const save = async (patch, text = 'Saved') => { try { await api.put('/ads/settings', patch); toast(text); setForm(null); state.reload(); } catch (e) { toast(e.message, 'err'); } };
    const foreign = d.currencies.filter((c) => c !== 'PKR');
    return (
      <div className="ads-grid">
        <Block wide title="Budgets, warnings and attribution">
          <form onSubmit={(e) => { e.preventDefault(); save(Object.fromEntries([...FIELDS.map(([k]) => [k, v[k] === '' || v[k] === null ? null : Number(v[k])]), ['auto_reports', v.auto_reports]])); }}>
            <div className="form-grid">{FIELDS.map(([k, label, hint], i) => <Field key={k} label={label} hint={hint}><input className="input" type="number" min="1" step="any" required={i > 2} value={v[k] ?? ''} onChange={(e) => setForm({ ...v, [k]: e.target.value })} /></Field>)}</div>
            <label className="check-row" style={{ margin: '14px 0' }}><input type="checkbox" checked={v.auto_reports} onChange={(e) => setForm({ ...v, auto_reports: e.target.checked })} /> Write a report every morning, every Monday and on the 1st (uses your free Gemini quota)</label>
            <button className="btn primary" disabled={!form}>Save</button>
          </form>
        </Block>
        <Block title="Exchange rates" tip="Orders are in rupees. Spend in another currency is converted with your rate and never mixed in silently.">
          {foreign.length ? foreign.map((c) => { const r = d.settings.rates[c]; return (
            <form key={c} className="row wrap" onSubmit={(e) => { e.preventDefault(); save({ rate: { currency: c, value: Number(rate[c]) } }, `Rate for ${c} saved`); }}>
              <span>1 {c} = Rs</span><input className="input" style={{ width: 110 }} type="number" min="0.0001" step="any" aria-label={`Rupees for 1 ${c}`} value={rate[c] ?? r?.rate ?? ''} onChange={(e) => setRate({ ...rate, [c]: e.target.value })} /><button className="btn sm" disabled={!rate[c]}>Save</button>
              <span className="faint small">{r ? `set ${dateTime(r.set_at)}` : <Unknown>not set</Unknown>}</span>
            </form>); }) : <div className="muted small">All your ad accounts are in rupees. Nothing to set.</div>}
        </Block>
        <Block title="Integrations">
          <dl className="kv"><dt>Meta Marketing API</dt><dd>{d.api_version}, read only</dd><dt>Ads recorded since</dt><dd>{dateTime(d.settings.tracking_started_at)}</dd><dt>Last changed</dt><dd>{d.settings.updated_by ? `${d.settings.updated_by}, ${dateTime(d.settings.updated_at)}` : 'Never'}</dd></dl>
          <p className="small"><AdsLink to="/ads/accounts"><u>Meta logins and ad accounts →</u></AdsLink></p>
          <p className="small"><Link to="/settings/whatsapp"><u>WhatsApp numbers →</u></Link></p>
        </Block>
        <Block wide title="Alert history" sub={`${d.alerts.length}`}><AlertList alerts={d.alerts} /></Block>
      </div>
    );
  }}</Loaded>;
}
