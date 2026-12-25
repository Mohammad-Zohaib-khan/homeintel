import { randomUUID } from 'node:crypto';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { Neighborhood } from '../models/Neighborhood.js';
import { AppError } from '../utils/AppError.js';
import { redis, closeRedis, namespace, operations } from '../services/operations.js';
import { indexDocument } from '../rag/documents.js';
import { ResearchDocument } from '../models/ResearchDocument.js';
import { ingestNeighborhood } from './pipeline.js';

let producer, worker, workerRedis;
const unavailable = () => new AppError(503, 'QUEUE_UNAVAILABLE', 'Refresh service temporarily unavailable');
const warn = () => logger.warn('Ingestion queue connection unavailable');

async function queue() {
  const connection = await redis();
  producer ??= new Queue('ingestion', {
    connection, prefix: namespace(),
    defaultJobOptions: {
      attempts: 3, backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: 100, removeOnFail: 200,
    },
  }).on('error', warn);
  return producer;
}

export async function enqueueDocument(id) {
  const q = await queue();
  return q.add('document', { key: id }, { deduplication: { id: 'document-' + id } });
}

export async function enqueueIngestion(id, trigger = 'on_demand', { force = false, requestId } = {}) {
  if (!force && env.ONDEMAND_INGESTION !== '1') return false;
  const key = String(id);
  const jobId = randomUUID();
  const before = await Neighborhood.findById(id, 'ingestionJob').lean();
  if (!before) throw AppError.notFound('Neighborhood not found');
  let job;
  try {
    const q = await queue();
    // BullMQ returns the original ID on a concurrent add, including during delayed retries.
    job = await q.add('refresh', { key, trigger, requestId }, { jobId, deduplication: { id: key } });
  } catch { throw unavailable(); }
  if (job.id !== jobId) return false;
  // Never overwrite status if the worker has already claimed this job.
  await Neighborhood.updateOne({ _id: id, ingestionJob: before.ingestionJob ?? null }, { $set: { 'ingestion.status': 'queued' } });
  return true;
}

export async function enqueueMany(targets, trigger, options) {
  const queued = [];
  for (const n of targets) if (await enqueueIngestion(n._id, trigger, options)) queued.push(n.slug);
  return queued;
}

export async function ingestionQueueState() {
  try {
    const counts = await (await queue()).getJobCounts('wait', 'active', 'delayed', 'paused');
    return { active: counts.active, queued: counts.wait + counts.delayed + counts.paused };
  } catch { return { active: null, queued: null, unavailable: true }; }
}

export function startWorker(processor = ingestNeighborhood) {
  if (worker) return worker;
  workerRedis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  workerRedis.on('error', warn);
  worker = new Worker('ingestion', async (job) => {
    const { key, trigger, requestId } = job.data;
    const started = performance.now();
    const stats = operations.jobs;
    stats.attempts++;
    const fields = { reqId: requestId, jobId: job.id, attempt: job.attemptsMade + 1 };
    let partial = false;
    try {
      if (job.name === 'document') {
        await indexDocument(key);
        stats.completed++;
        return 'indexed';
      }
      const result = await processor(key, { trigger, jobId: job.id });
      partial = result.status === 'partial';
      if (Object.values(result.results).some((p) => p.status === 'failed')) throw new Error('Provider failed');
      stats.completed++;
      return result.status;
    } catch {
      const retry = fields.attempt < job.opts.attempts;
      if (retry) stats.retries++;
      else stats.failures++;
      const status = retry ? 'queued' : partial ? 'partial' : 'failed';
      if (job.name === 'document') {
        if (!retry) await ResearchDocument.updateOne({ _id: key, status: 'pending' }, { $set: { status: 'failed' } });
      } else await Neighborhood.updateOne({ _id: key },
        { $set: { 'ingestion.status': status }, $inc: { dataRevision: 1 } });
      logger.warn({ ...fields, retry }, 'ingestion attempt failed');
      throw new Error('Ingestion failed');
    } finally {
      const ms = Math.round(performance.now() - started);
      stats.ms += ms;
      logger.info({ ...fields, ms }, 'ingestion attempt finished');
    }
  }, { connection: workerRedis, prefix: namespace(), concurrency: 2 });
  worker.on('error', warn);
  return worker;
}

export async function stopQueue() {
  const draining = { worker, workerRedis, producer };
  worker = producer = workerRedis = undefined;
  await draining.worker?.close();
  draining.workerRedis?.disconnect();
  await draining.producer?.close();
  closeRedis();
}
