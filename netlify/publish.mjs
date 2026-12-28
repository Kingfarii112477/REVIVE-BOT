// Adds the plain static files (robots.txt, ...) to the built dashboard: web/dist is what Netlify's CDN serves.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
fs.cpSync(path.join(root, 'netlify/public'), path.join(root, 'web/dist'), { recursive: true });
