import mongoose from 'mongoose';
import { Redis } from 'ioredis';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { createHash } from 'node:crypto';

export const operations = {
  http: { count: 0, errors: 0, ms: 0 },
  cache: { hits: 0, misses: 0, bypasses: 0, hitMs: 0, missMs: 0 },
  ai: { attempts: 0, failures: 0, retries: 0, blocked: 0, fallbacks: 0, ms: 0 },
  jobs: { attempts: 0, failures: 0, retries: 0, completed: 0, ms: 0 },
};

export const namespace = () => 'homeintel:' + env.NODE_ENV + ':' +
  createHash('sha256').update(mongoose.connection.name).digest('hex').slice(0, 20);

let client, connecting;
export async function redis() {
  if (!client) {
    client = new Redis(env.REDIS_URL, {
      lazyConnect: true, enableOfflineQueue: false, maxRetriesPerRequest: 0,
      connectTimeout: 600, commandTimeout: 800, retryStrategy: () => 2000,
    });
    client.on('error', () => logger.debug('Redis connection unavailable'));
    connecting = client.connect().finally(() => { connecting = null; });
  }
  if (connecting) await connecting;
  if (client.status !== 'ready') throw new Error('Redis unavailable');
  return client;
}

export function closeRedis() {
  client?.disconnect();
  client = null;
}

export async function readiness() {
  const [mongo, cache] = await Promise.allSettled([
    mongoose.connection.readyState === 1 && mongoose.connection.db.command({ ping: 1 }, { timeoutMS: 900 }),
    redis().then((r) => r.ping()),
  ]);
  const mongodb = mongo.value?.ok === 1;
  const redisUp = cache.value === 'PONG';
  return { ready: mongodb && redisUp, mongodb, redis: redisUp };
}

// Only public projections. The Mongo revision changes on writes even when Redis is offline.
export async function cachedPublic(key, load, ttl = env.PUBLIC_CACHE_TTL_SECONDS) {
  const stats = operations.cache;
  if (!ttl) return load();
  const start = performance.now();
  const fullKey = namespace() + ':public:v1:' + key;
  let connection;
  try {
    connection = await redis();
    const raw = await connection.get(fullKey);
    if (raw !== null) {
      const data = JSON.parse(raw);
      stats.hits++;
      stats.hitMs += performance.now() - start;
      return data;
    }
  } catch {
    stats.bypasses++;
    return load();
  }
  stats.misses++;
  const data = await load();
  try { await connection.set(fullKey, JSON.stringify(data), 'EX', ttl); }
  catch { stats.bypasses++; }
  stats.missMs += performance.now() - start;
  return data;
}
