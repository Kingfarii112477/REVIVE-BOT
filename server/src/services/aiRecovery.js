import { config } from '../config.js';
import { many, query } from '../db/pool.js';
import { logger } from '../lib/logger.js';
import { answerInTurn } from './agentQueue.js';
import { resolveHandover } from './handover.js';
import { getSettings } from './settings.js';

const BUDGET_MS = 5 * 60 * 1000;

/** Full, overloaded or not answering: the next chat would meet the same problem. */
const stillDown = (err) => err?.status === 429 || err?.status >= 500 || !err?.status;

/**
 * Chats that went to the team only because the AI failed (for example its daily limit was used up) go back to the AI as
 * soon as it answers again, and the customer who is still waiting gets the reply. Chats the team has answered stay with
 * the team. `answer(conversationId, { quiet })` is runAgent: quiet = no second "please wait" and no second alert.
 */
export async function answerAfterFailure(answer, { limit = 25, pauseMs = config.isTest ? 0 : 6000 } = {}) {
  if (!(await getSettings()).ai_enabled) return 0;
  const rows = await many(
    `select h.id, h.conversation_id from human_handover h join conversations v on v.id = h.conversation_id
      where h.status = 'active' and h.category = 'ai_error' and h.triggered_by = 'system' and h.reason like 'AI error:%'
        and v.mode = 'human' and v.last_inbound_at > now() - interval '23 hours'
        and not exists (select 1 from messages m where m.conversation_id = v.id and m.sender = 'admin' and m.created_at > h.created_at)
      order by v.last_inbound_at limit $1`,
    [limit],
  );
  const until = Date.now() + BUDGET_MS;
  let answered = 0;
  for (const [i, h] of rows.entries()) {
    if (Date.now() > until) break;
    if (i && pauseMs) await new Promise((r) => setTimeout(r, pauseMs)); // the free plan also has a limit per minute
    let result = null;
    await resolveHandover(h.conversation_id, null);
    await answerInTurn(h.conversation_id, async (id) => { result = await answer(id, { quiet: true }); }, { wait: 0 });
    if (result?.reason !== 'error') {
      if (result?.replied) answered++;
      continue;
    }
    // Back to the team, as if nothing had been tried.
    await query(`update conversations set mode = 'human', needs_attention = true where id = $1`, [h.conversation_id]);
    await query(`update human_handover set status = 'active', resolved_at = null where id = $1`, [h.id])
      .catch((err) => logger.error('agent.recovery', err, { conversationId: h.conversation_id })); // meanwhile a newer one is active
    if (stillDown(result.error)) break;
  }
  return answered;
}
