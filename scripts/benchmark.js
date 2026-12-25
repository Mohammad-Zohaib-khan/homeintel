import os from 'node:os';
import mongoose from 'mongoose';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { DEFAULT_WEIGHTS } from '@homeintel/shared';
import { synthetic } from '../server/tests/synthetic.js';

// Ignore all configured databases. The test helper creates a fresh, process-specific DB.
Object.assign(process.env, { NODE_ENV: 'test', TEST_MONGODB_URI: 'mongodb://127.0.0.1:27019', REQUIRE_DB: '1',
  PUBLIC_CACHE_TTL_SECONDS: '120', AI_PROVIDER: 'none', ONDEMAND_INGESTION: '0' });
const { connectTestDb, disconnectTestDb } = await import('../server/tests/helpers.js');
const size = Number(process.argv[2] ?? 1000);
assert.ok(Number.isInteger(size) && size >= 100 && size <= 10000);
const { createApp } = await import('../server/src/app.js');
const { search: baseline } = await import('./phase03-search.js');
const { search, searchFilter, namePage } = await import('../server/src/services/neighborhoodService.js');
const { nearPipeline } = await import('../server/src/services/spatialService.js');
const { seedDemoFor } = await import('../server/src/ingestion/demo.js');
const { startWorker, enqueueIngestion } = await import('../server/src/ingestion/queue.js');
const { operations, namespace, redis } = await import('../server/src/services/operations.js');
const { Neighborhood } = await import('../server/src/models/Neighborhood.js');

const round = (n) => Math.round(n * 100) / 100;
function summary(samples, elapsed, concurrency) {
  samples.sort((a, b) => a - b);
  const p = (q) => round(samples[Math.ceil(q * samples.length) - 1]);
  return { n: samples.length, concurrency, p50: p(.5), p95: p(.95),
    ...(samples.length >= 200 && { p99: p(.99) }), perSecond: round(samples.length * 1000 / elapsed) };
}

async function measure(fn, concurrency = 1, prepare, count = 200) {
  for (let i = 0; i < 5; i++) { await prepare?.(); await fn(); }
  const samples = [];
  let index = 0;
  const start = performance.now();
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (index++ < count) {
      await prepare?.();
      const before = performance.now();
      await fn();
      samples.push(performance.now() - before);
    }
  }));
  const result = summary(samples, performance.now() - start, concurrency);
  if (prepare) delete result.perSecond;
  return result;
}

async function explain(query) {
  const plan = await query.explain('executionStats');
  const cursor = plan.stages?.[0]?.$geoNearCursor ?? plan.stages?.[0]?.$cursor ?? plan;
  const { totalDocsExamined, totalKeysExamined, nReturned, executionTimeMillis } = cursor.executionStats;
  const path = JSON.stringify(cursor.queryPlanner.winningPlan);
  return { totalDocsExamined, totalKeysExamined, nReturned, executionTimeMillis,
    stages: [...new Set([...path.matchAll(/"stage":"([^"]+)"/g)].map((m) => m[1]))],
    indexes: [...new Set([...path.matchAll(/"indexName":"([^"]+)"/g)].map((m) => m[1]))] };
}

async function benchmarkQueue(docs) {
  const starts = new Map();
  const samples = [];
  const count = 100;
  const done = Promise.withResolvers();
  // Exercise actual BullMQ delivery, two worker slots and one idempotent Mongo write.
  const worker = startWorker(async (key) => {
    await mongoose.connection.db.collection('benchmark_results').updateOne({ _id: key }, { $set: { complete: true } }, { upsert: true });
    return { status: 'complete', results: {} };
  });
  worker.on('completed', (job) => {
    samples.push(performance.now() - starts.get(job.data.key));
    if (samples.length === count) done.resolve();
  });
  worker.on('failed', () => done.reject(new Error('Benchmark job failed')));
  await worker.waitUntilReady();
  const timer = setTimeout(() => done.reject(new Error('Queue deadline exceeded')), 60000);
  try {
    const start = performance.now();
    await Promise.all(docs.slice(0, count).map(async (doc) => {
      starts.set(String(doc._id), performance.now());
      assert.ok(await enqueueIngestion(doc._id, 'admin', { force: true }));
    }));
    await done.promise;
    return summary(samples, performance.now() - start, 2);
  } finally { clearTimeout(timer); }
}

await connectTestDb();
const server = createApp().listen(0, '127.0.0.1');
try {
  await once(server, 'listening');
  const http = async (path) => {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/neighborhoods/' + path);
    assert.equal(response.status, 200);
    return response.json();
  };
  const r = await redis();
  const docs = await synthetic(size);
  const db = mongoose.connection.db;
  const environment = { node: process.version, os: os.platform() + ' ' + os.release(), cpu: os.cpus()[0].model,
    logicalCpus: os.cpus().length, ramGiB: round(os.totalmem() / 2 ** 30), mongo: (await db.command({ buildInfo: 1 })).version,
    redis: (await r.info('server')).match(/redis_version:([\d.]+)/)[1], size, metrics: 2 * size, pois: size };
  const q = 'sector 7';
  const params = { q, sort: 'name', limit: 20 };
  const filter = searchFilter(params);
  const plans = {
    old: await explain(Neighborhood.find({ searchKey: /(^|\s)sector 7/ }).limit(500)),
    weightedCandidates: await explain(Neighborhood.find(filter)),
    name: await explain(namePage(filter, q, 0, 20)),
    geo: await explain(Neighborhood.aggregate(nearPipeline({ lat: 0, lng: 0, radiusM: 5000, limit: 20 }))),
  };
  const results = {};
  const old = await baseline(params, DEFAULT_WEIGHTS);
  const current = await search(params, DEFAULT_WEIGHTS);
  if (current.meta.total <= 500) assert.deepEqual(current.items, old.items);
  for (const sort of ['name', 'score']) {
    const options = { ...params, sort };
    results[sort + 'Before'] = await measure(() => baseline(options, DEFAULT_WEIGHTS));
    results[sort + 'After'] = await measure(() => search(options, DEFAULT_WEIGHTS));
  }
  results.fullRanking = await measure(() => search({ q: 'fixture' }, DEFAULT_WEIGHTS), 1, null, 50);
  results.httpGeo = await measure(() => http('nearby?lat=0&lng=0&radiusM=5000'));
  results.httpSearch = await measure(() => http('search?q=sector%207&sort=name'));
  results.concurrentSearch = await measure(() => http('search?q=sector%207&sort=name'), 10);
  await seedDemoFor(docs[0]);
  const path = 'fixture-0/pois?limit=100';
  const key = namespace() + ':public:v1:pois:' + docs[0]._id + ':1::100';
  const uncached = await http(path);
  assert.equal(uncached.data.length, 100);
  results.httpMiss = await measure(() => http(path), 1, () => r.del(key));
  assert.equal(operations.cache.misses, 206);
  results.httpHit = await measure(() => http(path));
  assert.equal(operations.cache.hits, 205);
  results.queueBurst = await benchmarkQueue(docs);
  console.log(JSON.stringify({ environment, plans, results, operations }, null, 2));
} finally {
  server.close();
  server.closeAllConnections();
  await disconnectTestDb();
}
