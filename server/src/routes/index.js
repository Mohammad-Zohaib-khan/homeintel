import { Router } from 'express';
import authRoutes from './auth.js';
import neighborhoodRoutes from './neighborhoods.js';
import meRoutes from './me.js';
import savedRoutes from './saved.js';
import comparisonRoutes from './comparisons.js';
import reportRoutes from './reports.js';
import aiRoutes from './ai.js';
import webhookRoutes from './webhooks.js';
import adminRoutes from './admin.js';
import { csrfProtection } from '../middleware/csrf.js';
import { readiness } from '../services/operations.js';
import { ok } from '../utils/respond.js';

const api = Router();
api.get('/health/ready', async (_req, res, next) => {
  try {
    const state = await readiness();
    ok(res.set('Cache-Control', 'no-store'), state, undefined, state.ready ? 200 : 503);
  } catch (e) { next(e); }
});
api.get(['/health', '/health/live'], (_req, res) => ok(res, { status: 'ok', time: new Date().toISOString() }));
api.use(csrfProtection);            // every state-changing /api request needs a valid CSRF token (webhooks exempt)
api.use('/auth', authRoutes);
api.use('/neighborhoods', neighborhoodRoutes);
api.use('/me', meRoutes);
api.use('/saved-neighborhoods', savedRoutes);
api.use('/comparisons', comparisonRoutes);
api.use('/reports', reportRoutes);
api.use('/ai', aiRoutes);
api.use('/webhooks', webhookRoutes); // exempt from CSRF, authenticated by HMAC signature
api.use('/admin', adminRoutes);
export default api;
