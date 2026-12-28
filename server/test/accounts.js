// Five WhatsApp numbers for tests: a stand-in for Meta's Graph API where every number has its own token,
// so a message sent with the wrong credentials fails exactly as it would at Meta.
import assert from 'node:assert/strict';
import { PHONE_ID } from './helpers.js';

export const NUMBERS = {
  1: { phoneId: PHONE_ID, waba: '999', token: 'test-wa-token', display: '+92 300 0000001' },
  2: { phoneId: '222000222', waba: '92000', token: 'token-for-number-two-xxxx', display: '+92 300 0000002' },
  3: { phoneId: '333000333', waba: '93000', token: 'token-for-number-three-xx', display: '+92 300 0000003' },
  4: { phoneId: '444000444', waba: '94000', token: 'token-for-number-four-xxx', display: '+92 300 0000004' },
  // Two numbers under one WhatsApp Business Account.
  5: { phoneId: '555000555', waba: '94000', token: 'token-for-number-five-xxx', display: '+92 300 0000005' },
};
const TEMPLATE = {
  name: 'new_arrivals', status: 'APPROVED', language: 'en', category: 'MARKETING',
  components: [{ type: 'BODY', text: 'Hi {{1}}, new pairs have arrived at REVIVE PK! Reply STOP to unsubscribe.', example: { body_text: [['Ali']] } }],
};

/** Installs the five-number Graph mock. Returns { sent, down, templates, subscribed, created }. */
export function mockFive(t) {
  const state = { sent: [], down: {}, templates: {}, subscribed: [], created: [], expires: {}, delay: {}, seq: 0, reads: [] };
  for (const n of Object.values(NUMBERS)) state.templates[n.waba] = [structuredClone(TEMPLATE)];
  t.mocks.graph.handler = async (req, url, raw) => {
    const token = String(req.headers.authorization || '').replace('Bearer ', '');
    const path = url.pathname.replace(/^\/v[\d.]+/, '');
    const [id, action] = path.slice(1).split('/');
    const denied = { status: 401, json: { error: { message: 'Error validating access token: Session has expired', code: 190 } } };
    const owner = Object.entries(NUMBERS).find(([, n]) => n.token === token);
    if (!owner) return denied;
    const [slot, me] = owner;
    if (state.delay[slot]) await new Promise((r) => setTimeout(r, state.delay[slot]));
    if (state.down[slot]) return state.down[slot];
    if (id === 'debug_token') return { json: { data: { is_valid: true, expires_at: state.expires[slot] || 0, scopes: ['whatsapp_business_messaging', 'whatsapp_business_management'] } } };
    const wrong = { status: 400, json: { error: { message: `Unsupported request. Object with ID '${id}' does not exist or cannot be loaded due to missing permissions`, code: 100 } } };
    if (id === me.phoneId) {
      if (req.method === 'GET') return { json: { id, display_phone_number: me.display, verified_name: 'REVIVE PK', quality_rating: 'GREEN', status: 'CONNECTED' } };
      const body = JSON.parse(raw);
      if (action === 'messages' && body.status === 'read') {
        state.reads.push({ slot: Number(slot), id: body.message_id });
        return { json: { success: true } };
      }
      if (action === 'messages') {
        const waId = `wamid.${slot}.${++state.seq}`;
        state.sent.push({ slot: Number(slot), id: waId, ...body });
        return { json: { messages: [{ id: waId }] } };
      }
      return { json: { success: true } };
    }
    if (id === me.waba) {
      if (action === 'phone_numbers') return { json: { data: Object.values(NUMBERS).filter((n) => n.waba === id).map((n) => ({ id: n.phoneId, display_phone_number: n.display })) } };
      if (action === 'subscribed_apps') { state.subscribed.push(id); return { json: { success: true } }; }
      if (action === 'message_templates' && req.method === 'POST') { state.created.push({ waba: id, ...JSON.parse(raw) }); return { json: { id: '1', status: 'PENDING' } }; }
      if (action === 'message_templates') return { json: { data: state.templates[id] } };
    }
    return wrong;
  };
  return state;
}

/** Connect numbers 2-5 through the real dashboard API (number 1 comes from the environment). */
export async function connectAll(api, slots = [2, 3, 4, 5]) {
  for (const s of slots) {
    const n = NUMBERS[s];
    const r = await api('POST', `/api/accounts/${s}/connect`, { access_token: n.token, phone_number_id: n.phoneId, waba_id: n.waba });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  }
}
