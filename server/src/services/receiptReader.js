import { generateJson, isGeminiConfigured } from './gemini.js';
import { logger } from '../lib/logger.js';

/**
 * Reads a payment screenshot with Gemini vision so the team sees the amount, receiver and transaction ID
 * at a glance. The result is only a HINT for the admin: it never verifies a payment
 * (screenshots can be edited or re-used; the team checks the real account).
 */
const S = (description) => ({ type: 'STRING', description, nullable: true });
const SCHEMA = {
  type: 'OBJECT',
  properties: {
    is_payment_receipt: { type: 'BOOLEAN', description: 'true only if this is a screenshot/photo of a money transfer receipt or confirmation' },
    app: S('App or bank shown, e.g. Easypaisa, JazzCash, a bank app; null if not visible'),
    status_text: S('Transfer status exactly as printed, e.g. "Successful"'),
    amount: { type: 'NUMBER', description: 'Amount transferred, digits only; null if not visible', nullable: true },
    transaction_id: S('Transaction ID / TID / Trx ID / reference number exactly as printed; null if not visible'),
    receiver_name: S('Receiver / beneficiary name as printed'),
    receiver_account: S('Receiver account or mobile number as printed (may be partly masked)'),
    sender_name: S('Sender name as printed'),
    date_time: S('Date and time of the transfer as printed'),
    looks_edited: { type: 'BOOLEAN', description: 'true if there are visible signs of editing (mismatched fonts, overlays, cut-outs)' },
    notes: { type: 'STRING', description: 'Short note about anything unclear' },
  },
  required: ['is_payment_receipt', 'app', 'status_text', 'amount', 'transaction_id', 'receiver_name', 'receiver_account', 'sender_name',
    'date_time', 'looks_edited', 'notes'],
};

const SYSTEM = `You read payment receipt screenshots for a Pakistani shop's team.
Copy values EXACTLY as printed. Never guess or complete hidden digits: use null for anything not clearly visible.
If the image is not a money-transfer receipt (for example a photo of a shoe), set is_payment_receipt to false and the rest to null.
Your reading is not a verification; the team will check the real account.`;

export async function readReceipt({ buffer, mimeType, model }) {
  if (!isGeminiConfigured()) return null;
  try {
    const result = await generateJson({
      model,
      systemInstruction: SYSTEM,
      parts: [{ text: 'Read this payment screenshot.' }, { inlineData: { mimeType, data: buffer.toString('base64') } }],
      schema: SCHEMA,
      temperature: 0,
      maxOutputTokens: 600,
      timeoutMs: 30000,
    });
    if (result && typeof result.transaction_id === 'string') result.transaction_id = result.transaction_id.trim() || null;
    return { ...result, read_by: 'ai', verified: false };
  } catch (err) {
    await logger.error('payment.receipt_read', err);
    return null;
  }
}
