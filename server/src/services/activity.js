import { query } from '../db/pool.js';
import { logger } from '../lib/logger.js';

/**
 * Analytics events (product interest, photo delivery, payments, voice, languages).
 * Logging must never break a customer conversation, so failures are only written to the log.
 */
export async function logActivity({ type, conversationId, customerId, productId, orderId, language, ok = true, value, detail } = {}) {
  try {
    await query(
      `insert into activity_events (type, conversation_id, customer_id, product_id, order_id, language, ok, value, detail)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [type, conversationId || null, customerId || null, productId || null, orderId || null, language || null, ok,
        value ?? null, JSON.stringify(detail || {})],
    );
  } catch (err) {
    logger.warn(`activity log failed: ${err.message}`);
  }
}
