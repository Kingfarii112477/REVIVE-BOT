// Must be the first import of a function: the app reads these while it loads.
process.env.REVIVE_SERVERLESS = 'true';
process.env.NETLIFY ||= 'true';
process.env.NODE_ENV ||= 'production';
process.env.TRUST_PROXY = '1'; // http.mjs passes on exactly one address, the visitor's
