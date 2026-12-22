import { many, query } from '../db/pool.js';
import { logger } from '../lib/logger.js';
import { sendBusinessInitiated } from '../services/messaging.js';
import { getSettings } from '../services/settings.js';

/**
 * Abandoned-inquiry follow-up.
 * Picks conversations where the customer went quiet after the bot answered, with no order placed,
 * not opted out, AI mode, and under the follow-up limit. Inside the 24h customer-service window a
 * free-form message is sent; outside it only an approved template (if configured) is used.
 */
export async function runFollowups({ now = new Date() } = {}) {
  const settings = await getSettings({ fresh: true });
  if (!settings.followup_enabled) return { checked: 0, sent: 0, skipped: 0 };
  const delayH = Number(settings.followup_delay_hours) || 6;
  const candidates = await many(
    `select conv.*, row_to_json(c.*) as customer
       from conversations conv join customers c on c.id = conv.customer_id
      where conv.mode = 'ai' and conv.status = 'open'
        and not c.opted_out
        and conv.followup_count < $1
        and conv.last_inbound_at is not null
        and conv.last_outbound_at > conv.last_inbound_at                -- we answered, customer went quiet
        and conv.last_message_at < $2::timestamptz - make_interval(hours => $3)
        and conv.last_inbound_at > $2::timestamptz - interval '7 days'
        -- no generic nudge once an order reached the payment step (that order has its own messages)
        and not exists (select 1 from orders o where o.customer_id = c.id and o.created_at > conv.last_inbound_at - interval '1 day'
                          and o.status not in ('cancelled', 'new_inquiry', 'product_selected', 'details_pending'))
      order by conv.last_message_at asc limit 50`,
    [settings.followup_max_count, now.toISOString(), delayH],
  );
  let sent = 0;
  let skipped = 0;
  for (const conv of candidates) {
    const customer = conv.customer;
    try {
      const r = await sendBusinessInitiated({
        conversation: conv,
        customer,
        sender: 'system',
        text: settings.followup_message,
        templateName: settings.followup_template_name,
        templateLanguage: settings.followup_template_language,
        templateParams: settings.followup_template_name ? [customer.name || customer.profile_name || 'there'] : [],
        metadata: { followup: true },
      });
      if (r.ok) {
        sent++;
        await query('update conversations set followup_count = followup_count + 1, last_followup_at = now() where id = $1', [conv.id]);
      } else {
        skipped++;
        // Do not retry forever: count the attempt when it is impossible (outside window, no template).
        if (!r.via) await query('update conversations set followup_count = followup_count + 1 where id = $1', [conv.id]);
      }
    } catch (err) {
      skipped++;
      await logger.error('jobs.followup', err, { conversationId: conv.id });
    }
  }
  return { checked: candidates.length, sent, skipped };
}
