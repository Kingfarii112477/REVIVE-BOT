import test from 'node:test';
import assert from 'node:assert/strict';
import { problems } from '../../netlify/check-settings.mjs';

const good = {
  DATABASE_URL: 'postgresql://u:p@db.test:5432/postgres', JWT_SECRET: 'j'.repeat(40), GEMINI_API_KEY: 'g-key', NODE_ENV: 'production',
  CLOUDINARY_CLOUD_NAME: 'shop', CLOUDINARY_API_KEY: '123', CLOUDINARY_API_SECRET: 'c-secret',
  META_APP_SECRET: 'm-secret', WHATSAPP_VERIFY_TOKEN: 'v-token',
};

test('complete settings have no problems', () => {
  assert.deepEqual(problems(good), []);
});

test('a missing or empty setting is named', () => {
  const { GEMINI_API_KEY: _, ...rest } = good;
  assert.deepEqual(problems({ ...rest, META_APP_SECRET: ' ' }), ['GEMINI_API_KEY is missing', 'META_APP_SECRET is missing']);
});

test('a value copied as stars is named, also for an optional setting', () => {
  const list = problems({ ...good, JWT_SECRET: '*'.repeat(40), UPLIFT_API_KEY: '****************abcd' });
  assert.deepEqual(list, ['JWT_SECRET holds only stars: a secret value cannot be copied from Netlify', 'UPLIFT_API_KEY holds only stars: a secret value cannot be copied from Netlify']);
});

test('a short JWT_SECRET, a wrong database address and another NODE_ENV are named', () => {
  const list = problems({ ...good, JWT_SECRET: 'short', DATABASE_URL: 'https://db.test', NODE_ENV: 'development' });
  assert.deepEqual(list, ['DATABASE_URL does not start with postgres:// or postgresql://', 'JWT_SECRET is shorter than 32 characters', 'NODE_ENV must be production']);
});

test('no message holds a value', () => {
  const list = problems({ ...good, JWT_SECRET: 'tiny-value', DATABASE_URL: 'mysql://hidden-value' }).join(' ');
  assert.ok(!/tiny-value|hidden-value/.test(list));
});
