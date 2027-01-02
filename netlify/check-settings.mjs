// Stops a production build when a setting the bot needs is missing, so a broken version never goes live.
// Names only: no value is ever printed.
import { pathToFileURL } from 'node:url';

const REQUIRED = [
  'DATABASE_URL', 'JWT_SECRET', 'NODE_ENV', 'GEMINI_API_KEY',
  'CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET',
  'META_APP_SECRET', 'WHATSAPP_VERIFY_TOKEN',
];
// The other names the bot reads. Netlify copies a secret value as stars.
const OURS = /^(DATABASE|JWT|CRON|ADMIN|GEMINI|CLOUDINARY|META|WHATSAPP|UPLIFT|UPLIFTAI|PAYMENT|SUPABASE)_/;
const starred = (v) => /\*{4}/.test(v || '');

export function problems(env) {
  const list = [];
  for (const name of REQUIRED) {
    const v = (env[name] || '').trim();
    if (!v) list.push(`${name} is missing`);
    else if (starred(v)) continue; // named below
    else if (name === 'DATABASE_URL' && !/^postgres(ql)?:\/\//.test(v)) list.push('DATABASE_URL does not start with postgres:// or postgresql://');
    else if (name === 'JWT_SECRET' && v.length < 32) list.push('JWT_SECRET is shorter than 32 characters');
    else if (name === 'NODE_ENV' && v !== 'production') list.push('NODE_ENV must be production');
  }
  for (const name of Object.keys(env).sort()) {
    if (OURS.test(name) && starred(env[name])) list.push(`${name} holds only stars: a secret value cannot be copied from Netlify`);
  }
  return list;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && process.env.NETLIFY && process.env.CONTEXT === 'production') {
  const list = problems(process.env);
  if (list.length) {
    console.error(`\nThe settings are not complete (Project configuration → Environment variables):\n- ${list.join('\n- ')}\n`);
    process.exit(1);
  }
  console.log('Settings: complete.');
}
