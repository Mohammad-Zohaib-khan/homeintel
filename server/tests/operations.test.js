import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { connectTestDb, disconnectTestDb, Client } from './helpers.js';

await connectTestDb();
const { createApp } = await import('../src/app.js');
const { startWorker, stopQueue, enqueueIngestion, ingestionQueueState } = await import('../src/ingestion/queue.js');
const { operations, redis, closeRedis, cachedPublic, namespace } = await import('../src/services/operations.js');
const { upsertLocality } = await import('../src/services/localityService.js');
const { seedDemoFor } = await import('../src/ingestion/demo.js');
const { Neighborhood } = await import('../src/models/Neighborhood.js');
const nb = await upsertLocality({ name: 'Fixture', city: 'Test', state: 'Test', lat: 0, lng: 0 }, { origin: 'seed' });
const server = createApp().listen(0, '127.0.0.1');
await once(server, 'listening');
const client = new Client('http://127.0.0.1:' + server.address().port);
after(async () => { server.close(); await disconnectTestDb(); });

test('Redis deduplicates concurrent submissions and retains waiting work across producer restart', async () => {
  const added = await Promise.all(Array.from({ length: 12 }, () => enqueueIngestion(nb._id, 'admin', { force: true })));
  assert.equal(added.filter(Boolean).length, 1);
  await stopQueue();
  assert.deepEqual(await ingestionQueueState(), { active: 0, queued: 1 });
  assert.equal((await Neighborhood.findById(nb._id)).ingestion.status, 'queued');
  const times = [];
  const worker = startWorker(async () => {
    times.push(performance.now());
    return { status: 'complete', results: { overpass: { status: times.length === 3 ? 'success' : 'failed' } } };
  });
  const [job] = await once(worker, 'completed', { signal: AbortSignal.timeout(15000) });
  assert.equal(job.attemptsMade, 3);
  assert.ok(times[1] - times[0] >= 900 && times[2] - times[1] >= 1900);
  assert.equal(operations.jobs.retries, 2);
  assert.equal(operations.jobs.completed, 1);
  await stopQueue();
});

test('terminal failures stop after three attempts and expose no provider error details', async () => {
  const worker = startWorker(async () => { throw new Error('private error'); });
  assert.ok(await enqueueIngestion(nb._id, 'admin', { force: true }));
  for (let attempt = 1; attempt <= 3; attempt++) {
    const [job, error] = await once(worker, 'failed', { signal: AbortSignal.timeout(10000) });
    assert.equal(job.attemptsMade, attempt);
    assert.equal(error.message, 'Ingestion failed');
  }
  assert.equal(operations.jobs.failures, 1);
  assert.equal((await Neighborhood.findById(nb._id)).ingestion.status, 'failed');
  await stopQueue();
});

test('graceful shutdown drains an active job before closing connections', async () => {
  const barrier = Promise.withResolvers();
  const worker = startWorker(async () => {
    await barrier.promise;
    return { status: 'complete', results: {} };
  });
  const active = once(worker, 'active', { signal: AbortSignal.timeout(5000) });
  assert.ok(await enqueueIngestion(nb._id, 'admin', { force: true }));
  await active;
  const completed = once(worker, 'completed', { signal: AbortSignal.timeout(5000) });
  const closing = stopQueue();
  barrier.resolve();
  await Promise.all([completed, closing]);
  assert.deepEqual(await ingestionQueueState(), { active: 0, queued: 0 });
});

test('cache-aside separates filters, expires, invalidates on reseed and bypasses disconnected Redis', async () => {
  await seedDemoFor(nb);
  const path = '/api/neighborhoods/' + nb.slug + '/pois?limit=3';
  const first = await client.get(path);
  assert.equal(first.body.data.length, 3);
  assert.deepEqual((await client.get(path)).body, first.body);
  assert.equal(operations.cache.hits, 1);
  assert.ok((await client.get(path + '&type=park')).body.data.every((p) => p.type === 'park'));
  await seedDemoFor(nb);
  await client.get(path);
  assert.equal(operations.cache.misses, 3);
  const r = await redis();
  assert.ok(await r.ttl(namespace() + ':public:v1:pois:' + nb._id + ':' + (await Neighborhood.findById(nb._id)).dataRevision + '::3') > 0);
  await cachedPublic('short', () => 1, 1);
  await sleep(1100);
  assert.equal(await cachedPublic('short', () => 2, 1), 2);
  assert.deepEqual((await client.get('/api/health/ready')).body.data, { ready: true, mongodb: true, redis: true });
  r.disconnect();
  await once(r, 'end');
  assert.equal((await client.get('/api/health/live')).status, 200);
  const down = await client.get('/api/health/ready');
  assert.equal(down.status, 503);
  assert.deepEqual(down.body.data, { ready: false, mongodb: true, redis: false });
  assert.deepEqual((await client.get(path)).body, first.body);
  assert.equal(operations.cache.bypasses, 1);
  await assert.rejects(enqueueIngestion(nb._id, 'admin', { force: true }), { status: 503, code: 'QUEUE_UNAVAILABLE' });
  assert.equal((await ingestionQueueState()).unavailable, true);
  closeRedis();
  assert.equal((await client.get('/api/health/ready')).status, 200);
  // Drop only this test's connection. Verify automatic reconnect without restarting the application.
  const restored = await redis();
  const control = restored.duplicate({ lazyConnect: true });
  try {
    await control.connect();
    const id = await restored.client('ID');
    const reconnect = once(restored, 'ready', { signal: AbortSignal.timeout(8000) });
    assert.equal(await control.client('KILL', 'ID', id), 1);
    await reconnect;
    assert.notEqual(await restored.client('ID'), id);
    assert.equal((await client.get('/api/health/ready')).status, 200);
    assert.equal(await cachedPublic('afterReconnect', () => 42), 42);
    assert.equal(await cachedPublic('afterReconnect', () => 0), 42);
  } finally { control.disconnect(); }
});
