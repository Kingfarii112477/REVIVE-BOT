import crypto from 'node:crypto';
import { many, one, query, tx } from '../db/pool.js';
import { HttpError } from '../lib/errors.js';
import { normalizeDigits } from '../lib/language.js';
import { accountSql } from './accounts.js';
import { OrderError } from './orders.js';

/**
 * Advance payments (delivery charge) for orders.
 * ONE NEW ORDER = ONE FRESH PAYMENT: every order has its own payment row, a transaction reference can be
 * used for one order only (unique index), and a screenshot already used for another order is refused.
 * Nothing here marks a payment as verified except an admin action (verifyPayment).
 */

export async function paymentEvent(c, { paymentId, orderId, event, actor, detail = {} }) {
  const run = c ? c.query.bind(c) : query;
  await run('insert into payment_events (payment_id, order_id, event, actor, detail) values ($1, $2, $3, $4, $5)', [
    paymentId || null, orderId || null, event, actor, JSON.stringify(detail),
  ]);
}

/** Normalise a transaction ID (TID): upper-case letters and digits only. */
const REF_PREFIX = /^(?:TRANSACTION|TRX|TXN|TID|REF(?:ERENCE)?)?\s*(?:ID|NO|NUMBER|#)?[\s:#.-]*/i;

export function normalizeReference(input) {
  const s = normalizeDigits(String(input || '')).toUpperCase().trim().replace(REF_PREFIX, '');
  return s.replace(/[^A-Z0-9]/g, '');
}

/** Why a reference cannot be a transaction ID, or null when it looks fine. */
export function referenceProblem(norm, { accountNumber, customerPhones = [] } = {}) {
  if (!norm) return 'Please send the transaction ID (TID) shown on the payment receipt.';
  if (norm.length < 6 || norm.length > 32) return 'That does not look like a transaction ID. It is usually a long number on the receipt (TID).';
  const digits = (v) => String(v || '').replace(/\D/g, '');
  const acc = digits(accountNumber);
  if (acc && (norm === acc || norm === `92${acc.replace(/^0/, '')}`)) return 'That is our account number, not the transaction ID.';
  const phoneLike = /^(03\d{9}|923\d{9})$/.test(norm) || customerPhones.map(digits).filter(Boolean).includes(norm);
  if (phoneLike) return 'That looks like a phone number. Please send the transaction ID (TID) from the receipt.';
  return null;
}

export async function getPaymentByOrder(orderId) {
  return one('select * from payments where order_id = $1', [orderId]);
}

/** Create the payment record when the account details are sent (snapshot of what the customer was shown). */
export async function ensurePayment(order, account) {
  const existing = await getPaymentByOrder(order.id);
  if (existing) {
    if (['awaiting_proof', 'rejected'].includes(existing.status)) {
      await query('update payments set account_snapshot = $2, expected_amount = $3 where id = $1', [
        existing.id, JSON.stringify(account), account.amount,
      ]);
    }
    return getPaymentByOrder(order.id);
  }
  const p = await one(
    `insert into payments (order_id, customer_id, method, expected_amount, account_snapshot)
     values ($1, $2, $3, $4, $5) on conflict (order_id) do nothing returning *`,
    [order.id, order.customer_id, String(account.method || 'easypaisa').toLowerCase(), account.amount, JSON.stringify(account)],
  );
  if (p) await paymentEvent(null, { paymentId: p.id, orderId: order.id, event: 'payment_requested', actor: 'system', detail: { amount: account.amount } });
  return p || getPaymentByOrder(order.id);
}

function usedRefError(other) {
  const err = new OrderError(
    `This transaction ID was already used${other ? ` for order ${other}` : ''}. Every new order needs a new payment.`,
    'duplicate_reference', 409,
  );
  err.usedBy = other || null;
  return err;
}

async function moveToVerification(c, orderId, actor, note) {
  const { rows } = await c.query('select id, status from orders where id = $1 for update', [orderId]);
  const o = rows[0];
  await c.query(`update orders set payment_status = 'awaiting_verification' where id = $1 and payment_status = 'unpaid'`, [orderId]);
  if (o && o.status === 'payment_pending') {
    await c.query(`update orders set status = 'payment_verification', status_changed_at = now() where id = $1`, [orderId]);
    await c.query('insert into order_status_history (order_id, from_status, to_status, changed_by, note) values ($1,$2,$3,$4,$5)', [
      orderId, 'payment_pending', 'payment_verification', actor, note,
    ]);
    return true;
  }
  return false;
}

/**
 * Record the transaction reference for an order's payment (from the customer, a screenshot or an admin).
 * Refuses references already used by any other order.
 */
/** A transfer already used for a wholesale order cannot also pay for an order. */
async function refuseWholesaleReference(norm) {
  const lead = await one('select id from wholesale_leads where $1 in (token_reference, balance_reference) limit 1', [norm]);
  if (lead) throw usedRefError(`wholesale lead ${lead.id}`);
}

export async function submitReference({ order, reference, source = 'customer', actor = 'customer', account, customerPhones }) {
  const norm = normalizeReference(reference);
  const problem = referenceProblem(norm, { accountNumber: account?.number, customerPhones });
  if (problem) throw new OrderError(problem, 'invalid_reference');
  const payment = await getPaymentByOrder(order.id);
  if (!payment) throw new OrderError('The payment details were not sent for this order yet', 'no_payment');
  if (payment.status === 'verified') throw new OrderError('The payment for this order is already verified', 'already_verified');
  const other = await one(
    `select o.order_number from payments p join orders o on o.id = p.order_id where p.transaction_ref_norm = $1 and p.order_id <> $2`,
    [norm, order.id],
  );
  if (other) {
    await paymentEvent(null, { paymentId: payment.id, orderId: order.id, event: 'duplicate_reference_blocked', actor, detail: { reference: norm, used_by: other.order_number, source } });
    throw usedRefError(other.order_number);
  }
  await refuseWholesaleReference(norm);
  try {
    return await tx(async (c) => {
      await c.query(
        `update payments set transaction_ref = $2, transaction_ref_norm = $3, ref_source = $4,
                status = case when status in ('awaiting_proof', 'rejected') then 'submitted' else status end,
                submitted_at = coalesce(submitted_at, now()) where id = $1`,
        [payment.id, String(reference).trim().slice(0, 64), norm, source],
      );
      await paymentEvent(c, { paymentId: payment.id, orderId: order.id, event: 'reference_submitted', actor, detail: { reference: norm, source } });
      const moved = await moveToVerification(c, order.id, actor, 'Transaction ID received');
      return { reference: norm, moved };
    });
  } catch (err) {
    if (err.code === '23505') throw usedRefError(null);
    throw err;
  }
}

/**
 * Store a payment screenshot. image: Buffer. extraction: unverified details read from it (or null).
 * Returns { proof, duplicateOf, reference, referenceProblem, moved }.
 */
export async function recordProof({ order, image, mimeType, waMediaId, messageId, extraction, account, customerPhones }) {
  const payment = await getPaymentByOrder(order.id);
  if (!payment) throw new OrderError('The payment details were not sent for this order yet', 'no_payment');
  const sha256 = crypto.createHash('sha256').update(image).digest('hex');
  const dup = await one(
    `select pp.order_id, o.order_number from payment_proofs pp join orders o on o.id = pp.order_id
      where pp.sha256 = $1 and pp.order_id <> $2 order by pp.created_at limit 1`,
    [sha256, order.id],
  );
  const proof = await one(
    `insert into payment_proofs (payment_id, order_id, message_id, wa_media_id, mime_type, bytes, sha256, image, extracted, status,
                                 duplicate_of_order_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning id, status, created_at`,
    [payment.id, order.id, messageId || null, waMediaId || null, mimeType, image.length, sha256, image,
      extraction ? JSON.stringify(extraction) : null, dup ? 'duplicate' : extraction?.is_payment_receipt === false ? 'not_a_receipt' : 'received',
      dup?.order_id || null],
  );
  if (dup) {
    await paymentEvent(null, { paymentId: payment.id, orderId: order.id, event: 'duplicate_proof_blocked', actor: 'customer', detail: { proof_id: proof.id, used_by: dup.order_number } });
    return { proof, duplicateOf: dup.order_number, moved: false };
  }
  await paymentEvent(null, { paymentId: payment.id, orderId: order.id, event: 'proof_received', actor: 'customer', detail: { proof_id: proof.id, extracted: extraction || null } });

  // A transaction ID read from the screenshot is recorded (unverified) unless one is already there.
  let reference = null;
  let refProblem = null;
  if (extraction?.transaction_id && !payment.transaction_ref_norm) {
    try {
      const r = await submitReference({ order, reference: extraction.transaction_id, source: 'screenshot', actor: 'system', account, customerPhones });
      reference = r.reference;
    } catch (err) {
      if (!(err instanceof OrderError)) throw err;
      refProblem = err.code;
      if (err.code === 'duplicate_reference') {
        await query(`update payment_proofs set status = 'duplicate' where id = $1`, [proof.id]);
        return { proof: { ...proof, status: 'duplicate' }, duplicateOf: err.usedBy || 'another order', moved: false };
      }
    }
  }
  const moved = await tx(async (c) => {
    await c.query(`update payments set status = case when status in ('awaiting_proof', 'rejected') then 'submitted' else status end,
                          submitted_at = coalesce(submitted_at, now()), extracted = coalesce($2, extracted) where id = $1`,
    [payment.id, extraction ? JSON.stringify(extraction) : null]);
    return moveToVerification(c, order.id, 'customer', 'Payment screenshot received');
  });
  const fresh = await getPaymentByOrder(order.id);
  return { proof, duplicateOf: null, reference: reference || fresh.transaction_ref_norm, referenceProblem: refProblem, moved };
}

const localNumber = (d) => (d.startsWith('92') && d.length === 12 ? `0${d.slice(2)}` : d);

/**
 * Does the receiver account read from a receipt fit our account? Receipts often mask the middle
 * ("0345****001"), so the visible digits at the start and end are compared.
 */
export function accountMatches(shown, expected) {
  const exp = localNumber(String(expected || '').replace(/\D/g, ''));
  const s = String(shown || '').replace(/[\s-]/g, '').replace(/^\+/, '');
  const groups = s.split(/[^0-9]+/).filter(Boolean);
  if (!exp || !groups.length) return true;
  if (groups.length === 1 && /^\d+$/.test(s)) {
    const full = localNumber(s);
    return full.length >= exp.length ? full.endsWith(exp) : exp.endsWith(full);
  }
  const first = localNumber(groups[0]);
  const last = groups[groups.length - 1];
  const startsOk = /^[0-9]/.test(s) ? exp.startsWith(first) : true;
  const endsOk = /[0-9]$/.test(s) ? exp.endsWith(last) : true;
  return startsOk && endsOk;
}

/** Warnings for the admin: what in the screenshot does not match the expected payment (hints only). */
export function proofWarnings(payment, proofs) {
  const warnings = [];
  const snap = payment?.account_snapshot || {};
  const digits = (v) => String(v || '').replace(/\D/g, '');
  for (const pr of proofs || []) {
    const x = pr.extracted || {};
    if (pr.status === 'duplicate') warnings.push(`Screenshot ${pr.id} was already used for order ${pr.duplicate_of_order_number || 'another order'}`);
    if (x.is_payment_receipt === false) warnings.push(`Screenshot ${pr.id} does not look like a payment receipt`);
    if (x.amount != null && payment && Number(x.amount) !== Number(payment.expected_amount)) {
      warnings.push(`Screenshot ${pr.id} shows amount ${x.amount}, expected ${payment.expected_amount}`);
    }
    if (x.receiver_account && snap.number && !accountMatches(x.receiver_account, snap.number)) {
      warnings.push(`Screenshot ${pr.id} receiver account "${x.receiver_account}" does not match ${snap.number}`);
    }
  }
  return warnings;
}

/**
 * Admin verification of the advance payment, after checking the money arrived in the account.
 * transactionRef is required unless one is already recorded; it must not be used by any other order.
 */
export async function verifyPayment({ orderId, adminId, adminName, transactionRef, amount, note }) {
  try {
    return await tx(async (c) => {
      const { rows } = await c.query('select * from orders where id = $1 for update', [orderId]);
      const order = rows[0];
      if (!order) throw new HttpError(404, 'Order not found');
      if (order.payment_method !== 'cod_advance') throw new OrderError('This order does not use the advance-payment workflow', 'legacy_order');
      if (!['payment_pending', 'payment_verification'].includes(order.status)) {
        throw new OrderError(`Payment can only be verified while the order is waiting for payment (now: ${order.status})`, 'bad_state');
      }
      // An order the team wrote: the customer may have paid after a phone call, without ever getting the account here.
      const byTeam = order.created_by === 'admin';
      if (!order.payment_details_sent_at && !byTeam) throw new OrderError('The payment details were never sent to the customer for this order', 'no_payment_request');
      let { rows: pr } = await c.query('select * from payments where order_id = $1 for update', [orderId]);
      let payment = pr[0];
      if (!payment && byTeam) {
        ({ rows: [payment] } = await c.query(
          'insert into payments (order_id, customer_id, expected_amount) values ($1, $2, $3) returning *', [orderId, order.customer_id, order.advance_amount],
        ));
      }
      if (!payment) throw new OrderError('No payment record for this order', 'no_payment');
      if (payment.status === 'verified') throw new OrderError('Payment is already verified', 'already_verified');
      let norm = payment.transaction_ref_norm;
      if (transactionRef) {
        norm = normalizeReference(transactionRef);
        const problem = referenceProblem(norm, { accountNumber: payment.account_snapshot?.number });
        if (problem) throw new OrderError(problem, 'invalid_reference');
      }
      if (!norm) throw new OrderError('Enter the transaction ID (TID) you found in the account before verifying', 'reference_required');
      await refuseWholesaleReference(norm);
      const verifiedAmount = amount == null || amount === '' ? Number(payment.expected_amount) : Number(amount);
      if (!Number.isFinite(verifiedAmount) || verifiedAmount <= 0) throw new OrderError('Invalid amount', 'invalid_amount');
      if (verifiedAmount < Number(payment.expected_amount) && !String(note || '').trim()) {
        throw new OrderError(`Amount ${verifiedAmount} is less than the expected ${payment.expected_amount}: add a note to verify anyway`, 'amount_short');
      }
      await c.query(
        `update payments set status = 'verified', transaction_ref = coalesce($2, transaction_ref), transaction_ref_norm = $3,
                ref_source = case when $2::text is not null then 'admin' else ref_source end, verified_by = $4, verified_at = now(),
                verified_amount = $5, verification_note = $6, submitted_at = coalesce(submitted_at, now()) where id = $1`,
        [payment.id, transactionRef ? String(transactionRef).trim().slice(0, 64) : null, norm, adminId, verifiedAmount, note || null],
      );
      await c.query(
        `update orders set payment_status = 'paid', paid_verified_by = $2, payment_verified_at = now(), status = 'payment_verified',
                status_changed_at = now() where id = $1`,
        [orderId, adminId],
      );
      await c.query('insert into order_status_history (order_id, from_status, to_status, changed_by, note) values ($1,$2,$3,$4,$5)', [
        orderId, order.status, 'payment_verified', adminName ? `admin:${adminName}` : 'admin', `Advance payment verified (TID ${norm})`,
      ]);
      await paymentEvent(c, { paymentId: payment.id, orderId, event: 'verified', actor: adminName ? `admin:${adminName}` : `admin:${adminId}`, detail: { reference: norm, amount: verifiedAmount, note: note || null } });
      return { orderId, reference: norm };
    });
  } catch (err) {
    if (err.code === '23505') throw usedRefError(null);
    throw err;
  }
}

export async function rejectPayment({ orderId, adminId, adminName, reason }) {
  if (!String(reason || '').trim()) throw new OrderError('Give the reason (the customer will see it)', 'reason_required');
  return tx(async (c) => {
    const { rows } = await c.query('select * from orders where id = $1 for update', [orderId]);
    const order = rows[0];
    if (!order) throw new HttpError(404, 'Order not found');
    if (!['payment_pending', 'payment_verification'].includes(order.status)) throw new OrderError('This payment can no longer be rejected', 'bad_state');
    const { rows: pr } = await c.query('select * from payments where order_id = $1 for update', [orderId]);
    const payment = pr[0];
    if (!payment || payment.status === 'verified') throw new OrderError('Nothing to reject', 'bad_state');
    await c.query(
      `update payments set status = 'rejected', rejected_by = $2, rejected_at = now(), rejection_reason = $3,
              transaction_ref_norm = null where id = $1`,
      [payment.id, adminId, String(reason).slice(0, 500)],
    );
    await c.query(`update orders set payment_status = 'unpaid', status = 'payment_pending', status_changed_at = now() where id = $1`, [orderId]);
    if (order.status !== 'payment_pending') {
      await c.query('insert into order_status_history (order_id, from_status, to_status, changed_by, note) values ($1,$2,$3,$4,$5)', [
        orderId, order.status, 'payment_pending', adminName ? `admin:${adminName}` : 'admin', `Payment rejected: ${reason}`,
      ]);
    }
    await paymentEvent(c, { paymentId: payment.id, orderId, event: 'rejected', actor: adminName ? `admin:${adminName}` : `admin:${adminId}`, detail: { reason, reference: payment.transaction_ref } });
    return true;
  });
}

export async function getProofImage(proofId) {
  return one('select id, order_id, mime_type, image from payment_proofs where id = $1', [proofId]);
}

/** Delete screenshot images after the retention period; the fingerprint stays to block reuse. */
export async function purgeOldProofs(days) {
  const rows = await many(
    `update payment_proofs set image = null, purged_at = now()
      where image is not null and created_at < now() - make_interval(days => $1) returning id`,
    [Math.max(7, Number(days) || 90)],
  );
  return rows.length;
}

export async function paymentQueue({ accounts = null } = {}) {
  return many(
    `select o.id, o.account_id, o.order_number, o.customer_name, o.status, o.advance_amount, p.status as payment_status, p.transaction_ref,
            p.submitted_at, (select count(*)::int from payment_proofs pp where pp.order_id = o.id) as proofs
       from orders o join payments p on p.order_id = o.id
      where o.status = 'payment_verification' and ${accountSql(accounts, 'o.account_id')} order by p.submitted_at nulls last`,
  );
}
