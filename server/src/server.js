import mongoose from 'mongoose';
import { setTimeout as sleep } from 'node:timers/promises';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { backfillSpatial } from './services/spatialService.js';
import { startWorker, stopQueue } from './ingestion/queue.js';
import { createApp } from './app.js';

async function connect() {
  mongoose.set('sanitizeFilter', true); // blocks NoSQL operator injection via query filters
  mongoose.set('strictQuery', true);
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      await mongoose.connect(env.MONGODB_URI, { serverSelectionTimeoutMS: 5000, autoIndex: true });
      logger.info('MongoDB connected');
      return true;
    } catch (e) {
      logger.error({ attempt, err: { name: e.name } }, 'MongoDB connection failed');
      if (attempt < 5) await sleep(1000 * 2 ** attempt);
    }
  }
  return false;
}

async function main() {
  const ok = await connect();
  if (!ok && env.isProd) { logger.fatal('Giving up on MongoDB; exiting so the platform can restart the service.'); process.exit(1); }
  if (!ok) logger.warn('Starting without a database (development only). Only /api/health will work.');
  if (ok) {
    await backfillSpatial();
    startWorker();
  }
  const app = createApp();
  const server = app.listen(env.PORT, env.API_HOST, () => logger.info(`HomeIntel listening on :${env.PORT}`));
  server.headersTimeout = 65_000; server.requestTimeout = 120_000;
  let closing = false;
  const shutdown = (sig) => {
    if (closing) return;
    closing = true;
    logger.info({ sig }, 'shutting down');
    setTimeout(() => process.exit(1), 60_000).unref();
    server.close(async () => {
      try { await stopQueue(); await mongoose.disconnect(); process.exit(0); }
      catch { process.exit(1); }
    });
  };
  process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
  process.on('unhandledRejection', () => logger.error('unhandled rejection'));
}
main().catch(() => { logger.fatal('Server initialization failed'); process.exit(1); });
