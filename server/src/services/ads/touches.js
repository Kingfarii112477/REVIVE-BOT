/**
 * Which ad a customer came from. The only source is the "referral" Meta adds to the message a customer
 * sends after tapping an ad. Nothing is guessed: no referral, no ad.
 */
import { query } from '../../db/pool.js';

const text = (v, max) => (v ? String(v).slice(0, max) : null);

export async function recordTouch({ referral, message, customer, conversation, timestamp }) {
  const id = /^\d+$/.test(String(referral.source_id || '')) ? String(referral.source_id) : null;
  await query(
    `insert into ad_touches (customer_id, conversation_id, account_id, message_id, ad_id, source_type, source_id, source_url, headline, body, media_type, ctwa_clid, touched_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) on conflict (message_id) do nothing`,
    [customer.id, conversation.id, conversation.account_id, message.id, referral.source_type === 'ad' ? id : null, text(referral.source_type, 40),
      text(referral.source_id, 100), text(referral.source_url, 2000), text(referral.headline, 500), text(referral.body, 2000), text(referral.media_type, 40),
      text(referral.ctwa_clid, 500), timestamp ? new Date(Number(timestamp) * 1000) : new Date()],
  );
}
