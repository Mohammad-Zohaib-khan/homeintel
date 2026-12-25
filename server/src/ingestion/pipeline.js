import { point } from '../utils/geo.js';
import mongoose from 'mongoose';
import { Neighborhood } from '../models/Neighborhood.js';
import { Metric } from '../models/Metric.js';
import { HistoricalMetric } from '../models/HistoricalMetric.js';
import { Poi } from '../models/Poi.js';
import { Source } from '../models/Source.js';
import { IngestionRun } from '../models/IngestionRun.js';
import { logger } from '../config/logger.js';
import * as overpass from './adapters/overpass.js';
import * as openaq from './adapters/openaq.js';
import * as cpcb from './adapters/cpcb.js';
import * as ncrb from './adapters/ncrb.js';
import { poiMetrics, airMetrics, crimeMetric } from './normalize.js';

export const PROVIDERS = ['overpass', 'air', 'crime'];

export async function ensureSources() {
  for (const s of [overpass.SOURCE, openaq.SOURCE, cpcb.SOURCE, ncrb.SOURCE]) await Source.updateOne({ key: s.key }, { $set: s }, { upsert: true });
}

// Live data replaces demo data wholesale: we never mix seed and source-backed values for one neighborhood.
async function purgeSeed(nid) {
  await Promise.all([Metric.deleteMany({ neighborhoodId: nid, origin: 'seed' }), Poi.deleteMany({ neighborhoodId: nid, origin: 'seed' }), HistoricalMetric.deleteMany({ neighborhoodId: nid, origin: 'seed' })]);
}

export async function upsertMetrics(nid, metrics, collectedAt) {
  for (const m of metrics) {
    await Metric.updateOne({ neighborhoodId: nid, key: m.key }, { $set: { ...m, neighborhoodId: nid, collectedAt } }, { upsert: true, runValidators: true });
  }
  return metrics.length;
}

const sanitizeError = (e) => {
  if (e?.code === 'NOT_CONFIGURED') return 'Provider not configured';
  if (e?.code === 'PROVIDER_HTTP') return 'Provider HTTP error ' + Number(e.status);
  if (e?.code === 'PROVIDER_AUTH') return 'Provider authentication failed';
  return 'Provider request or data validation failed';
};

async function runProvider(nb, provider, trigger, fn) {
  const run = await IngestionRun.create({ neighborhoodId: nb._id, provider, trigger, status: 'running', startedAt: new Date() });
  try {
    const result = await fn();
    const status = result.skipped ? 'skipped' : 'success';
    await IngestionRun.updateOne({ _id: run._id }, { $set: { status, counts: result.counts ?? {}, error: result.reason, finishedAt: new Date() } });
    return { status, at: new Date(), ...(result.reason ? { reason: result.reason } : {}), counts: result.counts };
  } catch (e) {
    const notConfigured = e.code === 'NOT_CONFIGURED';
    const msg = sanitizeError(e);
    await IngestionRun.updateOne({ _id: run._id }, { $set: { status: notConfigured ? 'skipped' : 'failed', error: msg, finishedAt: new Date() } });
    if (!notConfigured) logger.warn({ provider, jobId: nb.ingestionJob, reason: msg }, 'ingestion provider failed');
    return { status: notConfigured ? 'skipped' : 'failed', at: new Date(), reason: msg };
  }
}

const PROVIDER_FNS = {
  async overpass(nb) {
    const { pois, fetchedAt, cached } = await overpass.fetchAmenities(nb.lat, nb.lng);
    await purgeSeed(nb._id);
    const origin = cached ? 'cached' : 'live';
    const ops = pois.slice(0, 1500).map((p) => ({ updateOne: { filter: { neighborhoodId: nb._id, ref: p.ref }, update: { $set: { ...p, location: point(p.lat, p.lng), neighborhoodId: nb._id, origin, sourceKey: 'osm-overpass', collectedAt: fetchedAt } }, upsert: true } }));
    if (ops.length) await Poi.bulkWrite(ops, { ordered: false });
    // Remove POIs no longer present in the source (so deletions in OSM propagate).
    await Poi.deleteMany({ neighborhoodId: nb._id, sourceKey: 'osm-overpass', ref: mongoose.trusted({ $nin: pois.slice(0, 1500).map((p) => p.ref) }) });
    const n = await upsertMetrics(nb._id, poiMetrics(pois, overpass.SEARCH_RADIUS_M, { origin, sourceKey: 'osm-overpass' }), fetchedAt);
    return { counts: { pois: ops.length, metrics: n } };
  },
  async air(nb) {
    const results = await Promise.allSettled([openaq.fetchAirQuality(nb.lat, nb.lng), cpcb.fetchCpcb(nb.lat, nb.lng, nb.state)]);
    const [oa, cp] = results.map((r) => (r.status === 'fulfilled' ? r.value : null));
    if (!oa && !cp) {
      const errs = results.map((r) => r.reason);
      if (errs.every((e) => e?.code === 'NOT_CONFIGURED')) return { skipped: true, reason: 'No air-quality API key configured (OPENAQ_API_KEY / DATA_GOV_IN_API_KEY)' };
      throw errs.find((e) => e?.code !== 'NOT_CONFIGURED') ?? errs[0];
    }
    if (cp?.station) cp.station.observedAt = cpcb.parseCpcbDate(cp.station.lastUpdate) ?? undefined;
    const metrics = airMetrics(oa, cp);
    if (!metrics.length) return { skipped: true, reason: 'No monitoring station with readings found nearby' };
    await purgeSeed(nb._id);
    for (const metric of metrics) {
      const provider = metric.sourceKey === 'openaq-v3' ? oa : cp;
      await upsertMetrics(nb._id, [{ ...metric, origin: provider.cached ? 'cached' : 'live' }], provider.fetchedAt);
    }
    let hist = 0;
    for (const h of oa?.history ?? []) {
      await HistoricalMetric.updateOne({ neighborhoodId: nb._id, key: 'pm25', period: 'month', observedAt: h.observedAt },
        { $set: { value: h.value, unit: 'µg/m³', origin: h.origin, sourceKey: 'openaq-v3', collectedAt: h.collectedAt } }, { upsert: true });
      hist++;
    }
    const partial = results.filter((r) => r.status === 'rejected' && r.reason?.code !== 'NOT_CONFIGURED').map((r) => sanitizeError(r.reason));
    return { counts: { metrics: metrics.length, history: hist }, reason: partial.length ? `Partial: ${partial.join('; ')}` : undefined };
  },
  async crime(nb) {
    const mappings = ncrb.loadMappings();
    if (!mappings.length) return { skipped: true, reason: 'No verified NCRB resource mapping configured (see server/src/ingestion/config/crimeResources.json)' };
    let n = 0;
    for (const m of mappings) {
      const { rows, fetchedAt, cached } = await ncrb.loadCrimeTable(m);
      const match = ncrb.matchArea(rows, m, nb);
      if (!match) continue;
      await purgeSeed(nb._id);
      n += await upsertMetrics(nb._id, [{ ...crimeMetric(m, match), origin: cached ? 'cached' : 'live' }], fetchedAt);
    }
    return n ? { counts: { metrics: n } } : { skipped: true, reason: 'No matching area in configured crime tables' };
  },
};

/** Runs the selected providers for one neighborhood and records overall status. Never throws for provider errors. */
export async function ingestNeighborhood(id, { trigger = 'cli', providers = PROVIDERS, jobId } = {}) {
  const nb = await Neighborhood.findById(id);
  if (!nb) throw new Error('Neighborhood not found');
  const previous = nb.ingestion.providers ?? {};
  nb.ingestionJob = jobId ?? null;
  await Neighborhood.updateOne({ _id: nb._id }, { $set: { 'ingestion.status': 'running', 'ingestion.lastRunAt': new Date(), ingestionJob: jobId ?? null } });
  await ensureSources();
  const results = {};
  for (const p of providers) {
    // A retry can resume after a partial success without publishing successful providers twice.
    results[p] = jobId && nb.providerJobs?.[p] === jobId && previous[p] && previous[p].status !== 'failed'
      ? previous[p] : await runProvider(nb, p, trigger, () => PROVIDER_FNS[p](nb));
    if (jobId) {
      await Neighborhood.updateOne({ _id: id }, { $set: { [`ingestion.providers.${p}`]: results[p], [`providerJobs.${p}`]: jobId }, $inc: { dataRevision: 1 } });
    }
  }
  const statuses = Object.values(results).map((r) => r.status);
  const ok = statuses.filter((s) => s === 'success').length;
  const overall = ok === statuses.length ? 'complete' : ok > 0 ? 'partial' : statuses.every((s) => s === 'skipped') ? 'partial' : 'failed';
  const set = { 'ingestion.status': overall };
  for (const [p, r] of Object.entries(results)) {
    set[`ingestion.providers.${p}`] = r;
    set[`providerJobs.${p}`] = jobId ?? null;
  }
  if (ok > 0) set['ingestion.lastSuccessAt'] = new Date();
  await Neighborhood.updateOne({ _id: nb._id }, { $set: set, $inc: { dataRevision: 1 } });
  return { status: overall, results };
}
