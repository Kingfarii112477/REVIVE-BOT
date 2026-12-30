import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { setupApp } from './helpers.js';

let t;
before(async () => { t = await setupApp({ extraEnv: () => ({ AI_RATE_LIMIT: '2' }) }); await t.reset(); });
after(async () => { await t.close(); });

test('AI requests are limited per minute; asking whether a picture is finished is not one', async () => {
  const api = await t.login();
  for (let i = 0; i < 5; i++) assert.equal((await api('GET', '/api/ai/studio/fix/ab12?ref=a%2Fb')).status, 400); // refused for its ref, not for the limit
  const start = () => api('POST', '/api/ai/studio/groups');
  assert.deepEqual([(await start()).status, (await start()).status, (await start()).status], [400, 400, 429]);
});
