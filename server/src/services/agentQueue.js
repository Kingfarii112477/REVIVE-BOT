import { config } from '../config.js';
import { many, one, query } from '../db/pool.js';
import { logger } from '../lib/logger.js';

/**
 * The reply queue for hosts where every webhook may run in its own copy of the app (Netlify Functions).
 * It gives the same promises as the in-memory queue of a single server:
 *  - a burst of messages gets one answer (the run of the newest message answers all of them),
 *  - never two answers at the same time in one chat,
 *  - a message that arrives while an answer is being written is answered right after it.
 */
const LEASE_SECONDS = 120;
const RENEW_MS = 30_000;
const MAX_TURNS = 20;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Returns true when this call answered, false when another run takes care of the chat. */
export async function answerInTurn(conversationId, answer, { wait = config.inboundDebounceMs } = {}) {
  let { ticket } = await one(
    `insert into agent_queue (conversation_id) values ($1)
     on conflict (conversation_id) do update set ticket = agent_queue.ticket + 1, waiting = true, requested_at = now() returning ticket`,
    [conversationId],
  );
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    if (wait) await sleep(wait);
    // No row: a newer message came in (its own run answers), or an answer is being written (that run looks again below).
    const mine = await one(
      `update agent_queue set running_until = now() + make_interval(secs => $3)
        where conversation_id = $1 and ticket = $2 and waiting and (running_until is null or running_until < now()) returning ticket`,
      [conversationId, ticket, LEASE_SECONDS],
    );
    if (!mine) return turn > 0;
    const renew = setInterval(() => {
      query('update agent_queue set running_until = now() + make_interval(secs => $2) where conversation_id = $1 and running_until is not null', [conversationId, LEASE_SECONDS]).catch(() => {});
    }, RENEW_MS);
    try {
      await answer(conversationId);
    } catch (err) {
      await logger.error('agent.schedule', err, { conversationId });
    } finally {
      clearInterval(renew);
    }
    const after = await one(
      'update agent_queue set running_until = null, waiting = (ticket <> $2) where conversation_id = $1 returning ticket',
      [conversationId, ticket],
    );
    if (!after || after.ticket === ticket) return true;
    ticket = after.ticket;
  }
  return true;
}

/** Chats whose run was cut off (e.g. the host stopped it): answer them now. Older ones are left to the team. */
export async function answerMissed(answer) {
  const rows = await many(
    `select conversation_id from agent_queue
      where waiting and requested_at between now() - interval '2 hours' and now() - interval '3 minutes'
        and (running_until is null or running_until < now()) order by requested_at limit 20`,
  );
  let answered = 0;
  for (const r of rows) if (await answerInTurn(r.conversation_id, answer, { wait: 0 })) answered++;
  return answered;
}
