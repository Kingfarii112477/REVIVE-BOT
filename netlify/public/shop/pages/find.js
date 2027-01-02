// Ways to find a pair: ask in your own words, the matchmaker, size help, outfits and comparing. Loaded when one of them is opened.
import { $, S, api, choices, dot, find, grid, heart, icon, keep, link, photo, price, skeleton, ui, wa } from '../core.js';
import { allSizes, esc, hasSize, normSize, pkr, priceText, sizeLabel, sizeText, waLink } from '../lib.js';
import { STYLES, answer, diff, matchQuiz, outfitFor, shoesFor, sizeHelp } from '../smart.js';
import { track } from '../track.js';
import { COLOURS, KINDS, coloursOf, kindOf, suits } from '../traits.js';

const pairs = (html, n) => (S.products ? html() : S.failed ? '<div class="empty"><h2>Shoes could not load</h2><button class="btn solid" data-act="retry">Try again</button></div>' : skeleton(n || 2));
/** A pair in a list, with the reasons why it is there. */
const row = (p, why = [], miss = []) => `<article class="fit"><a href="#/p/${encodeURIComponent(p.sku)}">${photo(p.images[0], 300, '', 'loading="lazy"')}<span><b>${esc(p.name)}</b><strong>${price(p)}</strong>
  ${why.map((t) => `<small class="yes">${icon('check')}${esc(t)}</small>`).join('')}${miss.map((t) => `<small class="no">${icon('close')}${esc(t)}</small>`).join('')}</span></a>${heart(p)}</article>`;
const swatches = (act, on, list = Object.keys(COLOURS)) => choices(act, list.map((c) => [c, COLOURS[c][0], dot(COLOURS[c][1])]), on, { label: 'Colours' });
const flip = (list, v, max = 9) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v].slice(-max));

// ---------------------------------------------------------------- ask
const talk = []; // this visit only: { me, reply, skus, params, link, chat, wait }
const EXAMPLES = ['Black running shoes, size 42', 'Gym ke liye joote, 8 hazar tak', 'سفید جوتے ۴۳ نمبر', 'Cheapest pairs'];
const turnOf = (t, i) => `<li class="me"><p>${esc(t.me)}</p></li>${t.wait ? '<li class="you"><p class="dots" role="status" aria-label="Looking"><i></i><i></i><i></i></p></li>'
  : `<li class="you"><p dir="auto">${esc(t.reply)}</p>${t.skus.length ? `<div class="rail cards">${grid(t.skus.map(find).filter(Boolean)).replace(/^<div class="grid">|<\/div>$/g, '')}</div>` : ''}
      <div class="wrap">${t.params && Object.keys(t.params).length ? `<a class="pill" href="${esc(link(t.params))}">See all that fit</a>` : ''}${t.link ? `<a class="pill" href="${t.link}">Open</a>` : ''}
        ${t.chat || !t.skus.length ? `<button class="pill" data-act="askteam" data-i="${i}">${icon('chat')}Ask on WhatsApp</button>` : ''}</div></li>`}`;

async function askFor(text) {
  const turn = { me: text, wait: true, skus: [] };
  talk.push(turn);
  track('stylist');
  ui.refresh();
  const own = answer(text, S.products, { terms: S.terms, popular: S.popular });
  // What the phone understands needs no AI: it is quicker, works always, and keeps the free AI for harder questions.
  if ((!own.sure || text.length > 90) && S.features.stylist && !own.exact) {
    const before = talk.filter((t) => !t.wait).slice(-3).map((t) => ({ me: t.me, you: t.reply.slice(0, 600) }));
    const ai = await api('/stylist', { method: 'POST', timeout: 25000, body: { text, before } }).catch(() => null);
    Object.assign(turn, ai?.ai ? { reply: ai.reply, skus: ai.skus, chat: true } : own);
  } else Object.assign(turn, own);
  turn.wait = false;
  if (location.hash.startsWith('#/ask')) ui.refresh();
}

// ---------------------------------------------------------------- matchmaker
const USES = { running: 'Running', casual: 'Every day', trail: 'Hiking and trails', training: 'Gym', walking: 'Long walks', sport: 'Cricket, turf or golf', formal: 'Office and events' };
const MISS = { size: 'Another size', gender: 'Made for others', price: 'Outside your budget', kind: 'Another type', colour: 'Another colour', brand: 'Another brand' };
let step = null; // null: start or results; 0 to 4: a question
const QUESTIONS = [
  ['Who are they for?', () => choices('quiz', [['men', 'Men'], ['women', 'Women'], ['', 'Anyone']], S.prefs.gender ?? null)],
  ['What will you use them for?', () => choices('quiz', [...Object.keys(USES).filter((k) => S.products.some((p) => kindOf(p) === k)).map((k) => [k, USES[k]]), ['', 'A bit of everything']], S.prefs.kind ?? null)],
  ['Which colours do you like?', () => `<p class="muted">Choose up to three</p>${swatches('quizcolour', S.prefs.colours || [], Object.keys(COLOURS).filter((c) => S.products.some((p) => coloursOf(p).includes(c))))}`],
  ['What is your budget?', () => choices('quiz', [...[7000, 9000, 12000, 16000].map((n) => [String(n), `Up to ${pkr(n)}`]), ['', 'Any price']], S.prefs.max == null ? null : String(S.prefs.max || ''))],
  ['What is your size?', () => `${choices('quiz', [...allSizes(S.products.filter((p) => suits(p, S.prefs.gender))).map((s) => [s, s]), ['', 'Not sure']], S.prefs.size ?? null, { cls: 'chip' })}<p class="muted small">EUR unless it says UK. Not sure? <a href="#/size">Find your size</a></p>`],
];
const KEYS = ['gender', 'kind', 'colours', 'max', 'size'];
const next = () => { step = step >= 4 ? null : step + 1; if (step === null) { S.prefs.done = true; track('quiz'); } keep('prefs'); ui.render(); scrollTo({ top: 0, behavior: 'instant' }); };

// ---------------------------------------------------------------- size help
const help = { by: 'cm', gender: 'men', fit: 'normal', system: 'UK', value: '' };
function sizeAnswer() {
  const n = Number(String(help.value).replace(',', '.'));
  if (!n) return '';
  const r = sizeHelp({ gender: help.gender, fit: help.fit, ...(help.by === 'cm' ? { cm: n } : { size: `${help.system === 'EUR' ? '' : `${help.system} `}${n}` }) });
  if (!r) return `<div class="empty"><h2>Not in our chart</h2><p>${help.by === 'cm' ? 'Please measure again. Most feet are between 21 and 31 cm long.' : 'Please check the number, or measure your foot.'}</p>${wa('Assalam o Alaikum! Mujhe apna shoe size samajhna hai.', 'Ask on WhatsApp', 'solid')}</div>`;
  const here = S.products?.filter((p) => suits(p, help.gender) && (hasSize(p, `${r.eu}`) || hasSize(p, `UK ${r.uk}`) || hasSize(p, `US ${r.us}`))) || [];
  return `<section role="status"><h2>Your size is about EUR ${r.eu}</h2><dl class="facts"><div><dt>EUR</dt><dd>${r.eu}</dd></div><div><dt>UK</dt><dd>${r.uk}</dd></div><div><dt>US</dt><dd>${r.us}</dd></div><div><dt>Length of the foot</dt><dd>up to ${r.cm} cm</dd></div></dl>
    <p class="note">${icon('help')}<span>Every brand is a little different, so this is a good guess and no promise. Ask us on WhatsApp for the length of the insole of a pair before you order.</span></p>
    <div class="pair">${S.prefs.size === `${r.eu}` ? '<button class="btn line" disabled>Size remembered</button>' : `<button class="btn line" data-act="mysize" data-v="${r.eu}">Remember my size</button>`}<a class="btn solid" href="${esc(link({ size: `${r.eu}`, gender: help.gender }))}">${here.length ? `See ${here.length} ${here.length === 1 ? 'pair' : 'pairs'}` : 'See shoes'}</a></div></section>`;
}

// ---------------------------------------------------------------- outfits
const look = { style: 'casual', clothes: ['black'] };
const styles = () => choices('style', Object.entries(STYLES).map(([k, s]) => [k, s.label]), look.style, { label: 'Style' });
const wishesAnd = () => [...new Set([...S.wish, ...S.bag.map((b) => b.sku), ...S.recent.map((r) => r.sku)])].map(find).filter(Boolean);

export const pages = {
  ask() {
    return { html: pairs(() => `<div class="ask">${talk.length ? `<ol class="talk" role="log" aria-live="polite">${talk.map(turnOf).join('')}</ol>` : `<h1 class="title">What are you looking for?</h1>
        <p class="muted">Write it the way you would say it: size, colour, budget, or what the shoes are for.</p><div class="wrap">${EXAMPLES.map((t) => `<button class="pill" data-act="example" data-v="${esc(t)}" dir="auto">${esc(t)}</button>`).join('')}</div>`}
      <form class="say" data-form="ask"><label class="away" for="say">Your question</label><input id="say" name="text" maxlength="300" autocomplete="off" dir="auto" placeholder="Black shoes, size 42, under 9000" ${talk.at(-1)?.wait ? 'disabled' : ''}><button class="btn solid" ${talk.at(-1)?.wait ? 'disabled' : ''}>Ask</button></form>
      <p class="muted small">Photos, prices and sizes come from our stock.${S.features.stylist ? ' Harder questions are answered by Google Gemini, an AI that can be wrong. Do not write your number or address here.' : ''}</p></div>`),
    ready() { const last = [...document.querySelectorAll('.talk .me')].at(-1); if (last && last.textContent !== pages.ask.seen) { pages.ask.seen = last.textContent; last.scrollIntoView({ block: 'start', behavior: 'instant' }); } } };
  },

  match() {
    if (S.products && step !== null) {
      const [title, body] = QUESTIONS[step];
      return { html: `<div class="narrow"><p class="muted">Question ${step + 1} of ${QUESTIONS.length}</p><span class="meter" data-part="${(step + 1) / QUESTIONS.length}"><i></i></span><h1 class="title">${title}</h1>${body()}
        <div class="pair foot2"><button class="btn line" data-act="quizback">Back</button>${step === 2 ? `<button class="btn solid" data-act="quiznext">${S.prefs.colours?.length ? 'Next' : 'Any colour'}</button>` : '<span></span>'}</div></div>` };
    }
    if (!S.prefs.done) return { html: `<div class="narrow mid"><h1 class="title">Find your match</h1><p class="muted">Five short questions. Then you see the pairs in stock that fit your answers, and why.</p><button class="btn solid wide" data-act="quizstart">Start</button><p class="muted small">Your answers stay on this phone.</p></div>` };
    return { html: pairs(() => {
      const list = matchQuiz(S.products, S.prefs, S.popular);
      const full = list.filter((x) => !x.miss.length).length;
      return `<h1 class="title">Your match</h1><p class="muted">${full ? `${full === 1 ? 'One pair fits' : `${full} pairs fit`} all your answers` : list.length ? 'Nothing fits every answer today. These come closest' : 'Nothing in stock comes close today'}</p>
        ${list.map((x) => row(x.p, x.why, x.miss.map((k) => MISS[k]))).join('')}
        <div class="pair foot2"><button class="btn line" data-act="quizstart">Change answers</button>${wa('Assalam o Alaikum! Mujhe shoes choose karne mein madad chahiye.', 'Ask our team', 'solid')}</div>`;
    }) };
  },

  size(_, f) {
    if (f.gender && f.gender !== pages.size.from) { pages.size.from = f.gender; help.gender = f.gender; }
    return { html: `<div class="narrow"><h1 class="title">Find your size</h1>
      ${choices('help', [['by:cm', 'I measured my foot'], ['by:size', 'I know a size I wear']], `by:${help.by}`)}
      <h2 class="label">Shoes for</h2>${choices('help', [['gender:men', 'Men'], ['gender:women', 'Women']], `gender:${help.gender}`)}
      <form data-form="sizehelp" novalidate>${help.by === 'cm' ? `<label class="field"><span>Length of your longer foot in cm</span><input name="value" inputmode="decimal" value="${esc(help.value)}" placeholder="27.5" maxlength="5"></label>`
        : `<h2 class="label">A size that fits you</h2>${choices('help', [['system:UK', 'UK'], ['system:US', 'US'], ['system:EUR', 'EUR']], `system:${help.system}`)}<label class="field"><span>Number</span><input name="value" inputmode="decimal" value="${esc(help.value)}" placeholder="${{ UK: '8.5', US: '9.5', EUR: '43' }[help.system]}" maxlength="5"></label>`}
      <h2 class="label">How do you like the fit?</h2>${choices('help', [['fit:normal', 'Normal'], ['fit:roomy', 'Roomy, or wide feet']], `fit:${help.fit}`)}
      <button class="btn solid wide">Show my size</button></form>${sizeAnswer()}
      ${help.by === 'cm' ? `<h2 class="label">How to measure</h2><ol class="steps"><li><div><b>Put paper on the floor against a wall</b></div></li><li><div><b>Stand on it with your heel at the wall</b><small>In the evening, when feet are largest. With the socks you will wear.</small></div></li>
        <li><div><b>Mark the tip of your longest toe</b></div></li><li><div><b>Measure from the wall to the mark</b><small>Do both feet and take the longer one.</small></div></li></ol>` : ''}</div>` };
  },

  outfit(_, f) {
    const p = f.sku && find(f.sku);
    return { html: pairs(() => (p ? (() => { const o = outfitFor(p, look.style); return `<div class="narrow"><h1 class="title">Style this pair</h1>${row(p, [sizeLabel(p.sizes)])}<h2 class="label">For which look?</h2>${styles()}
        <dl class="facts"><div><dt>On top</dt><dd>${esc(o.top)}</dd></div><div><dt>Below</dt><dd>${esc(o.bottom)}</dd></div><div><dt>To finish</dt><dd>${esc(o.extra)}</dd></div></dl>
        <p class="note">${icon('shirt')}<span>${esc(o.why)}${o.usual ? '' : ' This type of shoe is unusual for this look, so keep the clothes simple.'}</span></p>
        <p class="muted small">Ideas for clothes you already have. REVIVE PK sells shoes only.</p><a class="btn line wide" href="#/outfit">Start from my clothes instead</a></div>`; })()
      : `<h1 class="title">Shoes for your outfit</h1><p class="muted">Tell us about your clothes. We show shoes in stock that go with them.</p>
        <h2 class="label">The look</h2>${styles()}<h2 class="label">Colours of your clothes</h2>${swatches('clothes', look.clothes)}
        ${S.prefs.size ? `<div class="wrap"><button class="pill ${look.mine ? 'on' : ''}" aria-pressed="${Boolean(look.mine)}" data-act="onlymine">Only my size, EUR ${esc(S.prefs.size)}</button></div>` : ''}
        ${(() => { const list = shoesFor(S.products, { clothes: look.clothes, style: look.style, gender: S.prefs.gender, size: look.mine ? S.prefs.size : null }); return `<section><h2>These go with it</h2>${list.length ? grid(list) : '<p class="muted">Nothing in stock fits this look today. Try another colour or look.</p>'}</section>`; })()}
        ${wishesAnd().length ? `<section><h2>Or start from a pair you like</h2><div class="rail picks">${wishesAnd().slice(0, 8).map((x) => `<a href="#/outfit?sku=${encodeURIComponent(x.sku)}" aria-label="Style ${esc(x.name)}">${photo(x.images[0], 200, '', 'loading="lazy"')}</a>`).join('')}</div></section>` : ''}
        <p class="muted small">Advice from simple colour rules. REVIVE PK sells shoes only.</p>`)) };
  },

  compare() {
    return { html: pairs(() => {
      const list = S.compare.map(find).filter(Boolean);
      const gone = S.compare.length - list.length;
      const more = wishesAnd().filter((p) => !list.includes(p)).slice(0, 8);
      const add = list.length < 3 && more.length ? `<section><h2>${list.length ? 'Add a pair' : 'Choose two pairs'}</h2><p class="muted">From the ones you saved or looked at</p><div class="rail picks">${more.map((p) => `<button data-act="compare" data-sku="${esc(p.sku)}" aria-label="Add ${esc(p.name)}">${photo(p.images[0], 200, '', 'loading="lazy"')}</button>`).join('')}</div></section>` : '';
      if (!list.length) return `${add ? '<h1 class="title">Compare pairs</h1>' : ''}${add || '<div class="empty"><h2>Nothing to compare yet</h2><p>Open a pair and tap Compare. Do it with a second one and see both side by side here.</p><a class="btn solid" href="#/shop">See all shoes</a></div>'}`;
      const rows = list.length > 1 ? diff(list).filter((r) => r.values.some((v) => v !== 'Not stated')) : [];
      return `<h1 class="title">Compare pairs</h1>${gone ? `<p class="note">${icon('help')}<span>${gone === 1 ? 'One pair was sold and is' : `${gone} pairs were sold and are`} not shown.</span></p>` : ''}
        <table class="versus"><thead><tr>${list.map((p) => `<th scope="col"><a href="#/p/${encodeURIComponent(p.sku)}">${photo(p.images[0], 300, '')}<b>${esc(p.name)}</b></a><button class="icon" data-act="compare" data-sku="${esc(p.sku)}" aria-label="Remove ${esc(p.name)}">${icon('close')}</button></th>`).join('')}</tr></thead>
        ${rows.map((r) => `<tbody class="${r.differs ? '' : 'same'}"><tr><th scope="rowgroup" colspan="${list.length}">${r.label}${r.differs ? '' : ': the same'}</th></tr><tr>${r.values.map((v) => `<td>${esc(v)}</td>`).join('')}</tr></tbody>`).join('')}</table>
        ${list.length === 1 ? '<p class="muted">Add a second pair to see what is different.</p>' : ''}${add}`;
    }) };
  },
};

export const acts = {
  example({ v }) { askFor(v); },
  askteam({ i }) { ui.openChat(`Assalam o Alaikum! ${talk[i].me}`); },
  quizstart() { step = 0; S.prefs = { ...S.prefs, done: false }; ui.render(); },
  quizback() { if (step === 0) { step = null; S.prefs.done = Boolean(S.prefs.size !== undefined); } else step -= 1; ui.render(); },
  quiznext() { S.prefs.colours ??= []; next(); },
  quiz({ v }) { S.prefs[KEYS[step]] = KEYS[step] === 'max' ? Number(v) || 0 : v; next(); },
  quizcolour({ v }) { S.prefs.colours = flip(S.prefs.colours || [], v, 3); ui.refresh(); },
  help({ v }) { const [k, x] = v.split(':'); if (k === 'by' || k === 'system') help.value = ''; else help.value = $('[name="value"]')?.value ?? help.value; help[k] = x; ui.refresh(); },
  mysize({ v }) { S.prefs.size = normSize(v); S.prefs.gender ||= help.gender; keep('prefs'); ui.refresh(); ui.toast(`We remember ${sizeText(v)} on this phone`); },
  style({ v }) { look.style = v; track('outfit'); ui.refresh(); },
  clothes({ v }) { const now = flip(look.clothes, v, 4); if (now.length) look.clothes = now; track('outfit'); ui.refresh(); },
  onlymine() { look.mine = !look.mine; ui.refresh(); },
};
export const forms = {
  ask(form, v) { const t = v('text'); if (t.length > 1) { form.reset(); askFor(t); } },
  sizehelp(_, v) { help.value = v('value'); if (!Number(help.value.replace(',', '.'))) { ui.toast(help.by === 'cm' ? 'Write the length, for example 27.5' : 'Write the number of the size'); return; } track('size_help'); document.activeElement?.blur(); ui.refresh(); $('.narrow section')?.scrollIntoView({ block: 'center' }); },
};
