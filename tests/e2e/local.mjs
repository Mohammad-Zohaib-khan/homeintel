// Unique, disposable local fixture target. Never inherit a development/production database URI.
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import mongoose from 'mongoose';

const origin = 'http://127.0.0.1:5001';
Object.assign(process.env, {
  NODE_ENV: 'test', SERVE_CLIENT: '1', AI_PROVIDER: 'none', ONDEMAND_INGESTION: '0',
  BASE_URL: origin, CLIENT_ORIGINS: origin, PUBLIC_APP_URL: origin,
  TEST_MONGODB_URI: 'mongodb://127.0.0.1:27019', REQUIRE_DB: '1',
});
const { createApp } = await import('../../server/src/app.js');
const run = (...args) => execFileSync(process.execPath, args, { stdio: 'inherit' });
const { connectTestDb, disconnectTestDb } = await import('../../server/tests/helpers.js');
await connectTestDb();
process.env.MONGODB_URI = process.env.TEST_MONGODB_URI + '/' + mongoose.connection.name;
const server = createApp().listen(5001, '127.0.0.1');
try {
  await once(server, 'listening');
  run('scripts/seed.js', 'localities');
  run('scripts/seed.js', 'demo');
  const { startWorker } = await import('../../server/src/ingestion/queue.js');
  await startWorker().waitUntilReady();
  await import('./smoke.e2e.mjs');
} finally {
  server.close();
  server.closeAllConnections();
  await disconnectTestDb();
}
