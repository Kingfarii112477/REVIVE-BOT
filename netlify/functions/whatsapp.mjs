// WhatsApp webhook. Receipts are stored here; customer messages go to the background function (worker.mjs).
import '../lib/env.mjs';
import express from 'express';
import { serve } from '../lib/http.mjs';
import { httpFunction } from '../lib/start.mjs';
import { webhookRouter } from '../../server/src/webhook/router.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use('/webhook', webhookRouter);

export default httpFunction(serve(app));

export const config = { path: '/webhook/*' };
