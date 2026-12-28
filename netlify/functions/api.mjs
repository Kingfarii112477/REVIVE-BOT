// The dashboard's API and the public legal pages. The dashboard itself is static and served by the CDN.
import '../lib/env.mjs';
import { serve } from '../lib/http.mjs';
import { httpFunction } from '../lib/start.mjs';
import { createApp } from '../../server/src/app.js';
import { seedAdmin } from '../../server/src/middleware/auth.js';

export default httpFunction(serve(createApp({ webDist: '/not-used-on-netlify' })), { onStart: seedAdmin });

export const config = { path: ['/api/*', '/privacy', '/data-deletion'] };
