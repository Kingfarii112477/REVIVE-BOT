import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Badge, Empty, Segmented, useToast } from '../../components/ui.jsx';
import { Bars, Funnel, TimeChart } from '../../components/ads/charts.jsx';
import { AdsLink, audience, DataTable, Destination, Fact, fmt, Kpi, label, MAIN_COLUMNS, money, MORE_COLUMNS, niceDay, niceNumber, objective, profitState, ProfitTag, StatusTag, Tip, Unknown, useKeep, Val } from '../../components/ads/kit.jsx';
import { api } from '../../lib/api.js';
import { dateTime } from '../../lib/format.js';
import { Block, Loaded, useAds } from './shared.jsx';

const budget = (x) => (x.daily_budget ? `${money(x.daily_budget, x.currency)} / day` : x.lifetime_budget ? `${money(x.lifetime_budget, x.currency)} total` : null);

export function Picture({ ad, size = '' }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className={`ads-pic ${size}`}>
      {ad.image_url && !broken ? <img src={ad.image_url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} /> : <span className="faint small">No picture</span>}
      {ad.video_id && <b aria-label="Video">▶</b>}
    </span>
  );
}

function Filters({ rows, value, set, states, extra }) {
  return (
    <div className="toolbar ads-toolbar">
      <input className="input" type="search" placeholder="Search name or ID" aria-label="Search" value={value.q} onChange={(e) => set({ ...value, q: e.target.value })} />
      <select className="select" aria-label="Status" value={value.state} onChange={(e) => set({ ...value, state: e.target.value })}>
        <option value="">Every status ({rows.length})</option>
        {states.map((s) => <option key={s} value={s}>{label(s)} ({rows.filter((r) => (r.state || r.effective_status) === s).length})</option>)}
      </select>
      {extra}
      <select className="select" aria-label="Profit" value={value.profit} onChange={(e) => set({ ...value, profit: e.target.value })}>
        <option value="">Profit: all</option><option value="profit">Profitable</option><option value="loss">Loss</option><option value="incomplete">Incomplete</option><option value="waiting">No delivered order yet</option>
      </select>
      <label className="check-row ads-check"><input type="checkbox" checked={value.all} onChange={(e) => set({ ...value, all: e.target.checked })} /> All columns</label>
    </div>
  );
}
const START = { q: '', state: '', objective: '', profit: '', all: false };
const fits = (r, v) => (!v.q || `${r.name} ${r.id} ${r.campaign_name || ''}`.toLowerCase().includes(v.q.toLowerCase())) && (!v.state || (r.state || r.effective_status) === v.state) && (!v.objective || r.objective === v.objective) && (!v.profit || profitState(r) === v.profit);
const uniq = (rows, f) => [...new Set(rows.map(f).filter(Boolean))].sort();
const Name = ({ r, to, sub }) => <div className="ads-name"><AdsLink to={to}><strong>{r.name}</strong></AdsLink><div className="faint small">{sub || r.id}</div></div>;

const SAME = (r) => r.currency !== 'PKR' && r.spend_own ? <span className="faint small"> {money(r.spend_own, r.currency)}</span> : null;
const spend = { ...MAIN_COLUMNS[0], render: (r) => <><Val v={r.spend} f={fmt.rs} why="Set an exchange rate for this currency" />{SAME(r)}</> };
const results = [spend, ...MAIN_COLUMNS.slice(1)];

export function Campaigns({ filters }) {
  const state = useAds('/campaigns', filters);
  const [v, set] = useState(START);
  const navigate = useNavigate();
  const keep = useKeep();
  return <Loaded state={state}>{(rows) => {
    const columns = [
      { key: 'name', label: 'Campaign', left: true, render: (r) => <Name r={r} to={`/ads/campaigns/${r.id}`} sub={`${objective(r.objective)} · ${r.account_name || r.account_id}`} /> },
      { key: 'state', label: 'Status', left: true, render: (r) => <StatusTag s={r.state} /> },
      { key: 'budget', label: 'Budget', value: (r) => r.daily_budget || r.lifetime_budget, render: (r) => budget(r) || <span className="faint" title="The budget is set on the ad sets">On ad sets</span> },
      ...results, { key: 'profit', label: 'Verdict', left: true, value: (r) => profitState(r), render: (r) => <ProfitTag m={r} /> },
      ...(v.all ? MORE_COLUMNS : []),
    ];
    const list = rows.filter((r) => fits(r, v));
    return (
      <>
        <Filters rows={rows} value={v} set={set} states={uniq(rows, (r) => r.state)} extra={
          <select className="select" aria-label="Objective" value={v.objective} onChange={(e) => set({ ...v, objective: e.target.value })}><option value="">Every objective</option>{uniq(rows, (r) => r.objective).map((o) => <option key={o} value={o}>{objective(o)}</option>)}</select>} />
        <div className="card pad0"><DataTable columns={columns} rows={list} sort={{ key: 'spend', dir: -1 }} onRow={(r) => navigate(keep(`/ads/campaigns/${r.id}`))} empty={rows.length ? 'No campaign fits these filters.' : 'No campaigns yet. Connect an ad account under Meta accounts.'} /></div>
        {list.some((r) => r.spend > 0) && <div className="ads-grid" style={{ marginTop: 14 }}>
          <Block title="Profit after ads, by campaign" tip="Only campaigns with known purchase prices."><Bars rows={list.filter((r) => r.spend > 0 && r.delivered_orders).sort((a, b) => b.net_profit - a.net_profit).slice(0, 10)} value="net_profit" f={fmt.rs} onPick={(r) => navigate(keep(`/ads/campaigns/${r.id}`))} empty="No delivered orders from ads with known purchase prices in this period." /></Block>
          <Block title="Cost per chat, by campaign" sub="Lower is better"><Bars rows={list.filter((r) => r.conversations > 0).sort((a, b) => a.cost_per_conversation - b.cost_per_conversation).slice(0, 10)} value="cost_per_conversation" f={fmt.rs} onPick={(r) => navigate(keep(`/ads/campaigns/${r.id}`))} /></Block>
        </div>}
      </>
    );
  }}</Loaded>;
}

const trend = (r) => (r.learning_stage === 'LEARNING' ? <Badge tone="warn" plain>Learning</Badge> : r.learning_stage === 'FAIL' ? <Badge tone="warn" plain>Learning limited</Badge> : null);
export function AdSets({ filters }) {
  const state = useAds('/ad-sets', filters);
  const [v, set] = useState(START);
  const navigate = useNavigate();
  const keep = useKeep();
  return <Loaded state={state}>{(rows) => {
    const text = (key, title) => ({ key, label: title, left: true, value: (r) => audience(r.targeting)?.[key] || '', render: (r) => <span className="ads-clip" title={audience(r.targeting)?.[key] || ''}>{audience(r.targeting)?.[key] || <Unknown />}</span> });
    const columns = [
      { key: 'name', label: 'Ad set', left: true, render: (r) => <Name r={r} to={`/ads/ad-sets/${r.id}`} sub={r.campaign_name} /> },
      { key: 'state', label: 'Status', left: true, render: (r) => <><StatusTag s={r.state} /> {trend(r)}</> },
      text('location', 'Location'), text('age', 'Age'), text('gender', 'Gender'),
      { key: 'optimization_goal', label: 'Optimised for', left: true, render: (r) => label(r.optimization_goal) },
      { key: 'budget', label: 'Budget', value: (r) => r.daily_budget || r.lifetime_budget, render: (r) => budget(r) || <span className="faint">On campaign</span> },
      ...results, ...(v.all ? [text('placements', 'Placements'), ...MORE_COLUMNS] : []),
    ];
    return (
      <>
        <Filters rows={rows} value={v} set={set} states={uniq(rows, (r) => r.state)} />
        <div className="card pad0"><DataTable columns={columns} rows={rows.filter((r) => fits(r, v))} sort={{ key: 'spend', dir: -1 }} onRow={(r) => navigate(keep(`/ads/ad-sets/${r.id}`))} /></div>
      </>
    );
  }}</Loaded>;
}

const adColumns = (all) => [
  { key: 'name', label: 'Ad', left: true, render: (r) => <div className="row"><Picture ad={r} size="sm" /><Name r={r} to={`/ads/ads/${r.id}`} sub={r.campaign_name} /></div> },
  { key: 'effective_status', label: 'Status', left: true, render: (r) => <StatusTag s={r.effective_status} /> },
  { key: 'destination', label: 'WhatsApp number', left: true, value: (r) => r.destination?.name || r.destination?.phone || '', render: (r) => <Destination d={r.destination} /> },
  ...results, ...(all ? MORE_COLUMNS : []),
];
export function Ads({ filters }) {
  const state = useAds('/ads', filters);
  const [v, set] = useState(START);
  const navigate = useNavigate();
  const keep = useKeep();
  return <Loaded state={state}>{(rows) => (
    <>
      <Filters rows={rows} value={v} set={set} states={uniq(rows, (r) => r.effective_status)} />
      <div className="card pad0"><DataTable columns={adColumns(v.all)} rows={rows.filter((r) => fits(r, v))} sort={{ key: 'spend', dir: -1 }} onRow={(r) => navigate(keep(`/ads/ads/${r.id}`))} /></div>
    </>
  )}</Loaded>;
}

/* ---------------------------------------------------------------- one campaign, ad set or ad */

const PARENT = { campaigns: ['Campaigns', 'campaign'], 'ad-sets': ['Ad sets', 'ad set'], ads: ['Ads', 'ad'] };

export function Finding({ f }) {
  return (
    <div className="ads-finding">
      <div className="spread"><strong>{f.issue}</strong><Badge tone={f.confidence === 'high' ? 'good' : 'blue'} plain>{f.confidence} confidence</Badge></div>
      <p>{f.evidence}</p>
      <p className="small muted"><b>Maybe why:</b> {f.possible_cause}. <b>Try:</b> {f.improvement}.</p>
    </div>
  );
}

function NumberForm({ ad, reload }) {
  const toast = useToast();
  const [phone, setPhone] = useState(ad.destination?.source === 'owner' ? ad.destination.phone : '');
  const save = async (value) => {
    try { await api.put(`/ads/ads/${ad.id}/number`, { phone: value }); toast(value ? 'Number saved' : 'Number removed'); reload(); } catch (e) { toast(e.message, 'err'); }
  };
  if (ad.destination && !['unknown', 'owner'].includes(ad.destination.source)) return null;
  return (
    <form className="row wrap" style={{ marginTop: 10 }} onSubmit={(e) => { e.preventDefault(); save(phone); }}>
      <input className="input" style={{ width: 190 }} inputMode="tel" placeholder="923001234567" aria-label="WhatsApp number of this ad" value={phone} onChange={(e) => setPhone(e.target.value)} />
      <button className="btn sm" disabled={!phone.trim()}>Save number</button>
      {ad.destination?.source === 'owner' && <button type="button" className="btn ghost sm" onClick={() => save(null)}>Remove</button>}
      <span className="faint small">Only if you have seen it in Ads Manager. It will be marked "entered by hand".</span>
    </form>
  );
}

export function Detail({ kind, id, filters }) {
  const state = useAds(`/${kind}/${id}`, filters);
  const reach = useAds(kind === 'campaigns' ? `/reach?campaign=${id}` : null, filters, 0);
  const navigate = useNavigate();
  const keep = useKeep();
  return (
    <>
      <AdsLink className="small muted" to={`/ads/${kind}`}>← {PARENT[kind][0]}</AdsLink>
      <Loaded state={state}>{({ item: x, previous: p, days, ads, ad_sets: sets, findings, recommendations }) => {
        const who = audience(x.targeting);
        const r = reach.data?.[0];
        const cost = days.map((d) => ({ ...d, cost: d.conversations && d.spend !== null ? d.spend / d.conversations : null, ctr: d.impressions ? (d.clicks / d.impressions) * 100 : null }));
        return (
          <>
            <div className="ads-detail-head">
              {kind === 'ads' && <Picture ad={x} size="lg" />}
              <div className="grow">
                <div className="row wrap"><h1>{x.name}</h1><StatusTag s={x.state || x.effective_status} /><ProfitTag m={x} /></div>
                <div className="muted small">{PARENT[kind][1]} {x.id} · {x.account_name || x.account_id}{x.campaign_name && <> · <AdsLink to={`/ads/campaigns/${x.campaign_id}`}><u>{x.campaign_name}</u></AdsLink></>}{x.ad_set_name && <> · <AdsLink to={`/ads/ad-sets/${x.ad_set_id}`}><u>{x.ad_set_name}</u></AdsLink></>}</div>
                {(x.issues || []).map((i) => <div key={i.code || i.summary} className="alert err" style={{ marginTop: 8 }}>{i.summary}{i.message ? `: ${i.message}` : ''}</div>)}
                {kind === 'ads' && (x.headline || x.body) && <blockquote>{x.headline && <strong>{x.headline}</strong>}{x.body && <p>{x.body}</p>}</blockquote>}
                {x.preview_url && <a className="btn sm" href={x.preview_url} target="_blank" rel="noreferrer">See the ad on Facebook ↗</a>}
              </div>
            </div>
            <section className="ads-kpis">
              <Kpi label="Spend" value={x.spend} before={p.spend} good={null} f={fmt.rs} spark={days.map((d) => d.spend)} why="No exchange rate" />
              <Kpi label="Chats started" value={x.conversations} before={p.conversations} spark={days.map((d) => d.conversations)} tip="As Meta counts them." />
              <Kpi label="Cost per chat" value={x.cost_per_conversation} before={p.cost_per_conversation} good="down" f={fmt.rs} why="No chats" />
              <Kpi label="Qualified leads" value={x.qualified_leads} before={p.qualified_leads} />
              <Kpi label="Confirmed orders" value={x.confirmed_orders} before={p.confirmed_orders} />
              <Kpi label="Delivered revenue" value={x.revenue} before={p.revenue} f={fmt.rs} />
              <Kpi label="ROAS" value={x.roas} before={p.roas} f={fmt.x} why="No spend" />
              <Kpi label="Profit after ads" value={x.net_profit} before={p.net_profit} f={fmt.rs} why="Purchase prices are missing" tip={x.cost_missing ? `${x.cost_missing} delivered orders have no purchase price and are left out.` : 'Delivered revenue minus purchase prices minus spend.'} />
            </section>
            <div className="ads-grid">
              <Block title="Spend and revenue"><TimeChart kind="bar" title="Spend and revenue per day" rows={days} f={fmt.rs} series={[{ key: 'spend', label: 'Spend', color: 'var(--s1)' }, { key: 'revenue', label: 'Delivered revenue', color: 'var(--s2)' }]} /></Block>
              <Block title="Chats per day"><TimeChart kind="bar" title="Chats per day" rows={days} series={[{ key: 'conversations', label: 'Chats started', color: 'var(--s4)' }]} /></Block>
              <Block title="Cost per chat"><TimeChart title="Cost per chat per day" rows={cost} f={fmt.rs} series={[{ key: 'cost', label: 'Cost per chat', color: 'var(--s5)' }]} empty="No chats in this period." /></Block>
              <Block title="Views"><TimeChart kind="bar" title="Views per day" rows={days} series={[{ key: 'impressions', label: 'Views', color: 'var(--s1)' }]} /></Block>
              <Block title="Clicks"><TimeChart kind="bar" title="Clicks per day" rows={days} series={[{ key: 'clicks', label: 'Clicks', color: 'var(--s5)' }]} /></Block>
              <Block title="From view to delivery"><Funnel steps={[{ label: 'Clicks', value: x.clicks }, { label: 'Chats started', hint: 'Meta', value: x.conversations }, { label: 'Wrote to us', hint: 'app', value: x.chats }, { label: 'Qualified leads', value: x.qualified_leads }, { label: 'Confirmed orders', value: x.confirmed_orders }, { label: 'Delivered', value: x.delivered_orders }]} /></Block>
              <Block title="Details">
                <dl className="kv">
                  {kind === 'campaigns' && <><Fact k="Objective">{objective(x.objective)}</Fact><Fact k="Reach">{r?.reach ? `${fmt.num(r.reach)} people` : undefined}</Fact><Fact k="Frequency">{r?.frequency ? `${fmt.dec(r.frequency)} times per person` : undefined}</Fact>
                    <Fact k="WhatsApp numbers">{x.numbers.length ? <span className="stack" style={{ gap: 4 }}>{x.numbers.map((d) => <Destination key={`${d.phone}${d.source}`} d={d} />)}</span> : <Unknown>UNKNOWN</Unknown>}</Fact></>}
                  {kind !== 'ads' && <Fact k="Budget">{budget(x) || (kind === 'campaigns' ? 'Set on the ad sets' : 'Set on the campaign')}</Fact>}
                  {kind !== 'ads' && <Fact k="Runs">{x.start_time ? `${dateTime(x.start_time)} → ${x.stop_time || x.end_time ? dateTime(x.stop_time || x.end_time) : 'no end date'}` : undefined}</Fact>}
                  {kind === 'ad-sets' && <><Fact k="Optimised for">{label(x.optimization_goal)}</Fact><Fact k="Opens">{x.destination_type ? label(x.destination_type) : undefined}</Fact><Fact k="WhatsApp at Meta">{x.whatsapp_number ? niceNumber(x.whatsapp_number) : undefined}</Fact></>}
                  {who && <><Fact k="Location">{who.location || undefined}</Fact><Fact k="Age">{who.age || undefined}</Fact><Fact k="Gender">{who.gender}</Fact><Fact k="Interests">{who.interests || 'None chosen'}</Fact><Fact k="Placements">{who.placements}</Fact>{who.advantage && <Fact k="Audience">Meta may go wider than this (Advantage+)</Fact>}</>}
                  {kind === 'ads' && <><Fact k="Button">{x.call_to_action ? label(x.call_to_action) : undefined}</Fact><Fact k="Facebook page">{x.page_name || (x.page_id ? `ID ${x.page_id}` : undefined)}</Fact><Fact k="Instagram">{x.instagram_name || (x.instagram_user_id ? `ID ${x.instagram_user_id}` : undefined)}</Fact>
                    <Fact k="Link">{x.link_url ? <span style={{ wordBreak: 'break-all' }}>{x.link_url}</span> : undefined}</Fact><Fact k="Opens WhatsApp"><Destination d={x.destination} /></Fact>
                    <Fact k="Last 7 days">{x.reach_7d ? `${fmt.num(x.reach_7d)} people, ${fmt.dec(x.frequency_7d)} times each` : undefined}</Fact><Fact k="Created">{x.created_time ? dateTime(x.created_time) : undefined}</Fact></>}
                </dl>
                {kind === 'ads' && <NumberForm key={x.destination?.phone} ad={x} reload={state.reload} />}
              </Block>
              <Block title="What stands out" tip="Fixed rules on your own numbers. Nothing is concluded from too little data.">
                {findings.length ? <div className="stack">{findings.map((f) => <Finding key={f.code + f.id} f={f} />)}</div> : <div className="empty small">Nothing unusual, or not enough data yet.</div>}
                {recommendations.length > 0 && <p className="small"><AdsLink to="/ads/director"><u>{recommendations.length} suggestion{recommendations.length === 1 ? '' : 's'} in the AI director →</u></AdsLink></p>}
              </Block>
            </div>
            {sets.length > 0 && <Block wide title="Ad sets"><DataTable columns={[{ key: 'name', label: 'Ad set', left: true, render: (s) => <Name r={s} to={`/ads/ad-sets/${s.id}`} /> }, { key: 'state', label: 'Status', left: true, render: (s) => <StatusTag s={s.state} /> }, ...MAIN_COLUMNS]} rows={sets} /></Block>}
            {ads.length > 0 && <Block wide title="Ads"><DataTable columns={adColumns(false)} rows={ads} onRow={(a) => navigate(keep(`/ads/ads/${a.id}`))} /></Block>}
          </>
        );
      }}</Loaded>
    </>
  );
}

/* ---------------------------------------------------------------- creative lab */

const MEASURES = [
  { key: 'link_ctr', label: 'Click rate', f: fmt.pct, best: 1, need: (a) => a.impressions >= 1000, rule: 'at least 1,000 views' },
  { key: 'cpc', label: 'Cost per click', f: fmt.rs, best: -1, need: (a) => a.clicks >= 20, rule: 'at least 20 clicks' },
  { key: 'cost_per_conversation', label: 'Cost per chat', f: fmt.rs, best: -1, need: (a) => a.conversations >= 5, rule: 'at least 5 chats' },
  { key: 'lead_rate', label: 'Lead rate', f: fmt.pct, best: 1, need: (a) => a.chats >= 10, rule: 'at least 10 people who wrote' },
  { key: 'delivery_rate', label: 'Delivered / chats', f: fmt.pct, best: 1, need: (a) => a.chats >= 10, rule: 'at least 10 people who wrote' },
  { key: 'net_profit', label: 'Profit', f: fmt.rs, best: 1, need: (a) => a.known_orders > 0 && !a.cost_missing, rule: 'delivered orders with all purchase prices' },
];
const LANGS = [{ value: 'roman_urdu', label: 'Roman Urdu' }, { value: 'urdu', label: 'اردو' }, { value: 'english', label: 'English' }];

export function CreativeLab({ filters }) {
  const state = useAds('/ads', filters);
  const toast = useToast();
  const [m, setM] = useState('cost_per_conversation');
  const [picked, setPicked] = useState([]);
  const [language, setLanguage] = useState('roman_urdu');
  const [ideas, setIdeas] = useState(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const keep = useKeep();
  const think = async () => {
    setBusy(true);
    try { setIdeas(await api.post('/ads/ideas', { language, from: filters.from, to: filters.to, account: filters.account === 'all' ? undefined : filters.account })); } catch (e) { toast(e.message, 'err'); }
    setBusy(false);
  };
  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p.slice(-3), id]));
  return <Loaded state={state}>{(raw) => {
    const rows = raw.map((a) => ({ ...a, lead_rate: a.chats ? (a.qualified_leads / a.chats) * 100 : null, delivery_rate: a.chats ? (a.delivered_orders / a.chats) * 100 : null }));
    const measure = MEASURES.find((x) => x.key === m);
    const ranked = rows.filter((a) => a[m] !== null && measure.need(a)).sort((a, b) => (b[m] - a[m]) * measure.best);
    const compare = picked.map((id) => rows.find((a) => a.id === id)).filter(Boolean);
    return (
      <>
        <div className="ads-grid">
          <Block title="Best ads" sub={`Only ads with ${measure.rule}`}>
            <div style={{ overflowX: 'auto', marginBottom: 10 }}><Segmented size="sm" value={m} onChange={setM} options={MEASURES.map((x) => ({ value: x.key, label: x.label }))} /></div>
            <Bars rows={ranked.slice(0, 8)} value={m} f={measure.f} onPick={(a) => navigate(keep(`/ads/ads/${a.id}`))} empty={`No ad has enough data for this yet (${measure.rule}).`} />
          </Block>
          <Block title="New ideas from your winners" tip="The AI sees only ads with proven results (an order, or 5 chats). Ideas are suggestions to test, not promises.">
            <div className="row wrap" style={{ marginBottom: 10 }}><Segmented size="sm" value={language} onChange={setLanguage} options={LANGS} /><button className="btn primary sm" onClick={think} disabled={busy}>{busy ? 'Thinking…' : 'Give me ideas'}</button></div>
            {ideas ? <div className="stack">{ideas.map((i) => <div key={i.hook} className="ads-finding"><div className="spread"><strong>{i.title}</strong><Badge plain>{i.format}</Badge></div><p dir="auto"><b>Hook:</b> {i.hook}</p><p dir="auto" className="pre">{i.script}</p><p className="small muted" dir="auto">{i.why}{i.based_on && ` · Based on: ${i.based_on}`}</p></div>)}{!ideas.length && <div className="empty small">No usable idea this time. Try again.</div>}</div>
              : <div className="empty small">Built only on ads that really worked.</div>}
          </Block>
        </div>
        {compare.length > 0 && <Block wide title={`Compare ${compare.length} of 4`} action={<button className="btn ghost sm" onClick={() => setPicked([])}>Clear</button>}>
          <div className="table-wrap ads-table"><table><thead><tr><th />{compare.map((a) => <th key={a.id}>{a.name}</th>)}</tr></thead><tbody>
            <tr><td>Creative</td>{compare.map((a) => <td key={a.id}><Picture ad={a} /></td>)}</tr>
            <tr><td>Type</td>{compare.map((a) => <td key={a.id}>{a.video_id ? 'Video' : 'Picture'}</td>)}</tr>
            <tr><td>Headline</td>{compare.map((a) => <td key={a.id}>{a.headline || <Unknown />}</td>)}</tr>
            <tr><td>First line (hook)</td>{compare.map((a) => <td key={a.id}>{a.body?.split('\n')[0].slice(0, 120) || <Unknown />}</td>)}</tr>
            <tr><td>Text length</td>{compare.map((a) => <td key={a.id}>{a.body ? `${a.body.length} letters` : <Unknown />}</td>)}</tr>
            <tr><td>Button</td>{compare.map((a) => <td key={a.id}>{a.call_to_action ? label(a.call_to_action) : <Unknown />}</td>)}</tr>
            <tr><td>Ad set</td>{compare.map((a) => <td key={a.id}>{a.ad_set_name}</td>)}</tr>
            {[['Spend', 'spend', fmt.rs], ['Click rate', 'link_ctr', fmt.pct], ['Cost per click', 'cpc', fmt.rs], ['Chats', 'conversations', fmt.num], ['Cost per chat', 'cost_per_conversation', fmt.rs], ['Lead rate', 'lead_rate', fmt.pct], ['Orders', 'confirmed_orders', fmt.num], ['ROAS', 'roas', fmt.x], ['Profit', 'net_profit', fmt.rs]].map(([t, k, f]) => <tr key={k}><td>{t}</td>{compare.map((a) => <td key={a.id}><Val v={a[k]} f={f} /></td>)}</tr>)}
          </tbody></table></div>
        </Block>}
        <div className="ads-gallery">{rows.filter((a) => a.effective_status !== 'DELETED' || a.spend).map((a) => (
          <article key={a.id} className="card pad0">
            <AdsLink to={`/ads/ads/${a.id}`}><Picture ad={a} size="full" /></AdsLink>
            <div className="body">
              <div className="spread"><strong className="ellipsis" title={a.name}>{a.name}</strong><StatusTag s={a.effective_status} /></div>
              <div className="muted small two-lines">{a.headline || a.body || 'No text from Meta'}</div>
              <dl><div><dt>Spend</dt><dd><Val v={a.spend} f={fmt.rs} /></dd></div><div><dt>Cost / chat</dt><dd>{a.conversations ? <Val v={a.cost_per_conversation} f={fmt.rs} /> : 'No chats'}</dd></div><div><dt>Orders</dt><dd>{a.confirmed_orders}</dd></div></dl>
              <label className="check-row small"><input type="checkbox" checked={picked.includes(a.id)} onChange={() => toggle(a.id)} /> Compare</label>
            </div>
          </article>
        ))}</div>
        {!rows.length && <Empty icon="🎬">No ads yet.</Empty>}
      </>
    );
  }}</Loaded>;
}
