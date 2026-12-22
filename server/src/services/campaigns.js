/**
 * WhatsApp campaigns: one shared campaign (an approved template), sent through the chosen accounts.
 * Each customer hears from the number they wrote to. Meta's rules are built in: approved templates only,
 * consent, opt-outs, and nobody gets the same campaign twice.
 */
import { many, one, query, tx } from '../db/pool.js';
import { HttpError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { ACCOUNT_IDS, getAccount, isActive, listAccounts } from './accounts.js';
import { sendToCustomer } from './messaging.js';
import { clientFor } from './whatsapp.js';

/** The same template is not sent to the same person again within this many days. */
export const REPEAT_DAYS = 7;
const STUCK_MINUTES = 10;

const bodyOf = (t) => t.components?.find((c) => c.type === 'BODY')?.text || '';
const headerOf = (t) => t.components?.find((c) => c.type === 'HEADER') || null;

/** What a template needs, or why this system cannot send it. */
export function templateNeeds(t) {
  const vars = [...new Set([...bodyOf(t).matchAll(/\{\{\s*([^}]+?)\s*\}\}/g)].map((m) => m[1]))];
  const header = headerOf(t);
  let unsupported = null;
  if (vars.some((v, i) => v !== String(i + 1))) unsupported = 'uses named variables';
  else if (header && !['TEXT', 'IMAGE'].includes(header.format)) unsupported = `has a ${String(header.format).toLowerCase()} header`;
  else if (header?.format === 'TEXT' && /\{\{/.test(header.text || '')) unsupported = 'has a variable in the header';
  else if ((t.components?.find((c) => c.type === 'BUTTONS')?.buttons || []).some((b) => /\{\{/.test(b.url || '') || ['OTP', 'FLOW', 'CATALOG', 'MPM', 'COPY_CODE'].includes(b.type))) unsupported = 'has a button that needs its own value';
  return { params: vars.length, header_image: header?.format === 'IMAGE', unsupported };
}

/** Templates of the accounts, merged by name + language, with where each one is approved. */
export async function listCampaignTemplates(accountIds) {
  const accounts = (await listAccounts()).filter((a) => accountIds.includes(a.id));
  const problems = [];
  const merged = new Map();
  await Promise.all(accounts.map(async (a) => {
    if (!isActive(a)) return problems.push({ account_id: a.id, error: 'not connected or switched off' });
    try {
      for (const t of await clientFor(a).listTemplates()) {
        const key = `${t.name}|${t.language}`;
        const entry = merged.get(key) || { name: t.name, language: t.language, category: t.category, body: bodyOf(t), ...templateNeeds(t), accounts: {} };
        entry.accounts[a.id] = t.status;
        merged.set(key, entry);
      }
    } catch (err) {
      problems.push({ account_id: a.id, error: err.message });
    }
  }));
  return { templates: [...merged.values()].sort((x, y) => x.name.localeCompare(y.name)), problems };
}

/** The chosen template must be approved, with the same text, in every chosen account. */
async function checkTemplate({ template_name: name, template_language: language, template_params: params, header_image_url: image, account_ids: ids }) {
  let first = null;
  for (const id of ids) {
    const a = await getAccount(id);
    if (!isActive(a)) throw new HttpError(409, `${a.name} is not connected or is switched off. Remove it from the campaign or connect it.`);
    let list;
    try {
      list = await clientFor(a).listTemplates();
    } catch (err) {
      throw new HttpError(502, `The templates of ${a.name} could not be read: ${err.message}`);
    }
    const t = list.find((x) => x.name === name && x.language === language);
    if (!t) throw new HttpError(409, `The template "${name}" (${language}) does not exist in ${a.name}. Copy it there first and wait for Meta's approval.`);
    if (t.status !== 'APPROVED') throw new HttpError(409, `The template "${name}" is ${t.status} in ${a.name}. Only approved templates can be sent.`);
    const needs = templateNeeds(t);
    if (needs.unsupported) throw new HttpError(409, `The template "${name}" ${needs.unsupported}, which campaigns cannot send yet.`);
    if (needs.params !== params.length) throw new HttpError(400, `The template "${name}" needs ${needs.params} value(s), but ${params.length} were given.`);
    if (needs.header_image && !image) throw new HttpError(400, `The template "${name}" has a photo at the top: choose a photo.`);
    if (!needs.header_image && image) throw new HttpError(400, `The template "${name}" has no photo at the top: remove the photo.`);
    if (first !== null && first !== bodyOf(t)) throw new HttpError(409, `The template "${name}" has a different text in ${a.name}. Use the same text everywhere.`);
    first = bodyOf(t);
  }
  return first;
}

// ------------------------------------------------------------ audience
async function audienceRows({ account_ids: ids, audience: f = {}, template_name: template }) {
  return many(
    `select c.id, c.account_id, c.wa_id, c.last_inbound_at, c.marketing_opt_in_at is not null as consent,
            exists (select 1 from customers x where x.wa_id = c.wa_id and x.opted_out) as opted_out,
            exists (select 1 from campaign_recipients r join campaigns k on k.id = r.campaign_id
                     where r.wa_id = c.wa_id and r.status in ('sending', 'sent') and k.template_name = $6
                       and r.created_at > now() - make_interval(days => ${REPEAT_DAYS})) as recent
       from customers c
      where c.account_id = any($1::smallint[]) and c.last_inbound_at is not null
        and ($2::text is null or c.customer_type = $2)
        and ($3::text[] is null or c.tags && $3::text[])
        and ($4::text is null or lower(c.city) = lower($4))
        and ($5::int is null or c.last_inbound_at < now() - make_interval(days => $5))
        and ($7::text is null or ($7 = 'bought') = exists (select 1 from orders o where o.customer_id = c.id and o.confirmed_at is not null and o.status <> 'cancelled'))
      order by c.last_inbound_at desc, c.id`,
    [ids, f.customer_type || null, f.tags?.length ? f.tags : null, f.city || null, f.quiet_days || null, template, f.buyers && f.buyers !== 'any' ? f.buyers : null],
  );
}

/**
 * Who gets the campaign and who is left out, and why. An opt-out on any of our numbers counts everywhere.
 * A person who wrote to several numbers gets it once, from the number they used last.
 */
export async function planAudience(campaign) {
  const rows = await audienceRows(campaign);
  const out = { matched: rows.length, opted_out: 0, no_consent: 0, sent_recently: 0, on_another_number: 0 };
  const recipients = [];
  const seen = new Set();
  for (const r of rows) {
    if (r.opted_out) out.opted_out++;
    else if (campaign.audience?.consent !== 'all_contacts' && !r.consent) out.no_consent++;
    else if (r.recent) out.sent_recently++;
    else if (seen.has(r.wa_id)) out.on_another_number++;
    else {
      seen.add(r.wa_id);
      recipients.push(r);
    }
  }
  const byAccount = Object.fromEntries(campaign.account_ids.map((id) => [id, recipients.filter((r) => r.account_id === id).length]));
  return { recipients, summary: { ...out, recipients: recipients.length, by_account: byAccount } };
}

// ------------------------------------------------------------ campaigns
const STATS = `(select coalesce(json_agg(s order by s.account_id), '[]') from (
    select r.account_id, count(*)::int as total,
           count(*) filter (where r.status in ('pending', 'sending'))::int as waiting,
           count(*) filter (where r.status = 'sent')::int as sent,
           count(*) filter (where m.status in ('delivered', 'read'))::int as delivered,
           count(*) filter (where m.status = 'read')::int as read,
           count(*) filter (where r.status = 'failed' or (r.status = 'sent' and m.status = 'failed'))::int as failed,
           count(*) filter (where r.status = 'skipped')::int as skipped
      from campaign_recipients r left join messages m on m.id = r.message_id where r.campaign_id = k.id group by r.account_id) s) as results`;

/** accounts: a member with limited access sees only campaigns that stay inside those accounts. */
export function listCampaigns({ accounts = null } = {}) {
  return many(
    `select k.*, u.name as created_by_name, ${STATS} from campaigns k left join admin_users u on u.id = k.created_by
      where ($1::smallint[] is null or k.account_ids <@ $1::smallint[]) order by k.id desc limit 100`,
    [accounts],
  );
}

export async function getCampaign(id) {
  const k = await one(`select k.*, u.name as created_by_name, ${STATS} from campaigns k left join admin_users u on u.id = k.created_by where k.id = $1`, [id]);
  if (!k) throw new HttpError(404, 'Campaign not found');
  return k;
}

const FIELDS = ['name', 'template_name', 'template_language', 'template_params', 'header_image_url', 'account_ids', 'audience'];
const value = (k, v) => (['template_params', 'audience'].includes(k) ? JSON.stringify(v) : v ?? null);

export async function saveCampaign(data, { id, adminId } = {}) {
  data.account_ids = [...new Set(data.account_ids)].filter((n) => ACCOUNT_IDS.includes(n)).sort();
  if (!id) {
    const r = await one(
      `insert into campaigns (${FIELDS.join(', ')}, created_by) values (${FIELDS.map((_, i) => `$${i + 1}`).join(', ')}, $${FIELDS.length + 1}) returning id`,
      [...FIELDS.map((k) => value(k, data[k])), adminId || null],
    );
    return getCampaign(r.id);
  }
  const r = await one(
    `update campaigns set ${FIELDS.map((k, i) => `${k} = $${i + 2}`).join(', ')} where id = $1 and status = 'draft' returning id`,
    [id, ...FIELDS.map((k) => value(k, data[k]))],
  );
  if (!r) throw new HttpError(409, 'Only a draft can be changed');
  return getCampaign(id);
}

export async function deleteCampaign(id) {
  const r = await query(`delete from campaigns where id = $1 and status = 'draft'`, [id]);
  if (!r.rowCount) throw new HttpError(409, 'Only a draft can be deleted. A started campaign stays in the history.');
}

/** Fix the list of recipients and start. A second click (or a second person) cannot start it again. */
export async function launchCampaign(id, { adminId, consentNote }) {
  const campaign = await getCampaign(id);
  if (campaign.status !== 'draft') throw new HttpError(409, 'This campaign was already started');
  if (campaign.audience?.consent === 'all_contacts' && !consentNote) {
    throw new HttpError(400, 'Write how these customers agreed to receive offers. Meta requires their permission.');
  }
  const body = await checkTemplate(campaign);
  const { recipients } = await planAudience(campaign);
  if (!recipients.length) throw new HttpError(409, 'Nobody can receive this campaign right now. See the preview for the reasons.');
  await tx(async (c) => {
    // One launch at a time, so two campaigns with the same template cannot both pick the same people.
    await c.query('select pg_advisory_xact_lock(727276)');
    const started = await c.query(
      `update campaigns set status = 'sending', launched_at = now(), launched_by = $2, template_body = $3, consent_note = $4 where id = $1 and status = 'draft' returning id`,
      [id, adminId || null, body, consentNote || null],
    );
    if (!started.rowCount) throw new HttpError(409, 'This campaign was already started');
    await c.query(
      `insert into campaign_recipients (campaign_id, account_id, customer_id, wa_id)
       select $1, c.account_id, c.id, c.wa_id from customers c where c.id = any($2::bigint[])
          and not exists (select 1 from campaign_recipients r join campaigns k on k.id = r.campaign_id
                           where r.wa_id = c.wa_id and r.status in ('pending', 'sending', 'sent') and k.template_name = $3
                             and r.created_at > now() - make_interval(days => ${REPEAT_DAYS}))
       on conflict (campaign_id, wa_id) do nothing`,
      [id, recipients.map((r) => r.id), campaign.template_name],
    );
  });
  return getCampaign(id);
}

const MOVES = { pause: [['sending'], 'paused'], resume: [['paused'], 'sending'], cancel: [['sending', 'paused'], 'cancelled'] };

export async function changeCampaign(id, action) {
  const [from, to] = MOVES[action];
  const r = await one('update campaigns set status = $3 where id = $1 and status = any($2) returning id', [id, from, to]);
  if (!r) throw new HttpError(409, `This campaign cannot be ${to === 'sending' ? 'resumed' : to} now`);
  if (to === 'cancelled') await query(`update campaign_recipients set status = 'skipped', error = 'Campaign cancelled' where campaign_id = $1 and status = 'pending'`, [id]);
  return getCampaign(id);
}

export function listRecipients(id, { limit = 200 } = {}) {
  return many(
    `select r.id, r.account_id, r.wa_id, r.status, coalesce(r.error, m.error) as error, r.sent_at, m.status as delivery, c.name, c.profile_name, conv.id as conversation_id
       from campaign_recipients r left join messages m on m.id = r.message_id join customers c on c.id = r.customer_id
       left join conversations conv on conv.customer_id = c.id
      where r.campaign_id = $1 order by (r.status = 'failed') desc, r.id limit $2`,
    [id, Math.min(Number(limit) || 200, 1000)],
  );
}

// ------------------------------------------------------------ sending
function fill(params, customer) {
  const name = (customer.name || customer.profile_name || '').trim().split(/\s+/)[0] || 'Customer';
  return params.map((p) => String(p).replace(/\{name\}/gi, name).replace(/\{city\}/gi, customer.city || 'Pakistan'));
}
const render = (body, params) => String(body || '').replace(/\{\{\s*(\d+)\s*\}\}/g, (_, n) => params[n - 1] ?? '');

/** One account of one campaign, message by message, until the list is empty, time is up or the number has a problem. */
async function sendForAccount(campaign, accountId, deadline) {
  let sent = 0;
  while (Date.now() < deadline) {
    const account = await getAccount(accountId);
    if (!isActive(account)) return { account_id: accountId, sent, stopped: 'not connected or switched off' };
    if (account.rate_limited_until && new Date(account.rate_limited_until) > new Date()) return { account_id: accountId, sent, stopped: 'Meta asked to slow down; continues later' };
    // Claim one recipient. Another server instance working on the same campaign takes a different one.
    const r = await one(
      `update campaign_recipients set status = 'sending', claimed_at = now() where id = (
         select r.id from campaign_recipients r join campaigns k on k.id = r.campaign_id
          where r.campaign_id = $1 and r.account_id = $2 and r.status = 'pending' and k.status = 'sending'
          order by r.id limit 1 for update of r skip locked) returning *`,
      [campaign.id, accountId],
    );
    if (!r) return { account_id: accountId, sent };
    const customer = await one('select * from customers where id = $1', [r.customer_id]);
    const conversation = await one('select * from conversations where customer_id = $1', [r.customer_id]);
    const optedOut = await one('select 1 from customers where wa_id = $1 and opted_out limit 1', [r.wa_id]);
    if (optedOut || !conversation) {
      await query(`update campaign_recipients set status = 'skipped', error = $2 where id = $1`, [r.id, optedOut ? 'Opted out' : 'No conversation']);
      continue;
    }
    const params = fill(campaign.template_params, customer);
    const res = await sendToCustomer({
      conversation, customer, sender: 'system', kind: 'template',
      template: {
        name: campaign.template_name, language: campaign.template_language, params, headerImage: campaign.header_image_url || undefined,
        rendered: render(campaign.template_body, params),
      },
      metadata: { campaign_id: campaign.id, template: campaign.template_name },
    });
    if (res.ok) {
      sent++;
      await query(`update campaign_recipients set status = 'sent', message_id = $2, sent_at = now() where id = $1`, [r.id, res.id]);
      continue;
    }
    if (res.failure && res.failure !== 'unreachable') {
      // The number has a problem, not this customer: keep them in the list and stop only this account.
      await query(`update campaign_recipients set status = 'pending', claimed_at = null, error = $2 where id = $1`, [r.id, res.error]);
      return { account_id: accountId, sent, stopped: res.error };
    }
    await query(`update campaign_recipients set status = 'failed', message_id = $2, error = $3 where id = $1`, [r.id, res.id, res.error]);
    if (res.failure === 'unreachable') return { account_id: accountId, sent, stopped: res.error };
  }
  return { account_id: accountId, sent, stopped: 'time is up; continues with the next run' };
}

const running = new Set();

/** Send what is waiting. Runs after a launch and on every scheduled run; accounts work side by side. */
export async function runCampaigns({ budgetMs = 20_000, campaignId = null } = {}) {
  // Claimed long ago but never finished (server stopped mid-send): Meta may have delivered it, so it is not sent again.
  await query(
    `update campaign_recipients set status = 'failed', error = 'Interrupted while sending; not repeated, to avoid a double message'
      where status = 'sending' and claimed_at < now() - make_interval(mins => $1)`,
    [STUCK_MINUTES],
  );
  const campaigns = await many(`select * from campaigns where status = 'sending' and ($1::bigint is null or id = $1) order by launched_at`, [campaignId]);
  const deadline = Date.now() + budgetMs;
  const results = [];
  for (const campaign of campaigns) {
    if (running.has(campaign.id)) continue;
    running.add(campaign.id);
    try {
      const parts = await Promise.all(campaign.account_ids.map((id) => sendForAccount(campaign, id, deadline).catch(async (err) => {
        await logger.error('campaign.send', err, { campaignId: campaign.id, accountId: id });
        return { account_id: id, sent: 0, stopped: err.message };
      })));
      const left = await one(`select count(*)::int as n from campaign_recipients where campaign_id = $1 and status in ('pending', 'sending')`, [campaign.id]);
      if (!left.n) await query(`update campaigns set status = 'completed', completed_at = now() where id = $1 and status = 'sending'`, [campaign.id]);
      results.push({ id: campaign.id, left: left.n, accounts: parts });
    } finally {
      running.delete(campaign.id);
    }
  }
  return results;
}

/** Submit an account's template to other accounts too, so one text works everywhere. Meta approves each copy. */
export async function copyTemplate(fromId, { name, language, to }) {
  const from = await getAccount(fromId);
  const t = (await clientFor(from).listTemplates()).find((x) => x.name === name && x.language === language);
  if (!t) throw new HttpError(404, `The template "${name}" (${language}) does not exist in ${from.name}`);
  const results = [];
  for (const id of to.filter((x) => x !== fromId)) {
    const target = await getAccount(id);
    if (target.waba_id && target.waba_id === from.waba_id) {
      results.push({ account_id: id, ok: true, note: 'Same WhatsApp Business Account: the template is already there' });
      continue;
    }
    try {
      const r = await clientFor(target).createTemplate({ name, language, category: t.category, components: t.components });
      results.push({ account_id: id, ok: true, status: r.status || 'PENDING' });
    } catch (err) {
      results.push({ account_id: id, ok: false, error: err.message });
    }
  }
  return results;
}
