import mongoose from 'mongoose';
import { Neighborhood } from '../models/Neighborhood.js';
import { Metric } from '../models/Metric.js';
import { Source } from '../models/Source.js';
import { qualityFlags } from './neighborhoodService.js';
import { SCORING_VERSION, scoreNeighborhood, normalizeWeights, freshness } from '../scoring/engine.js';
import { sha256 } from '../utils/crypto.js';
import { AppError } from '../utils/AppError.js';

function freeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

export function verifySnapshot(snapshot) {
  if (!snapshot || snapshot.version !== 1) return false;
  const { revision, ...payload } = snapshot;
  return sha256(JSON.stringify(payload)) === revision;
}

export function assertSnapshot(snapshot, revision) {
  if (!verifySnapshot(snapshot) || snapshot.revision !== revision) {
    throw new AppError(500, 'EVIDENCE_INTEGRITY', 'Evidence could not be verified');
  }
}

// One ordered metric read and one clock for the score, quality review and all consumers.
// The persisted JSON is also the replay format. No account or request fields are included.
export async function captureEvidence(nbs, preferences, retrieval) {
  const weights = normalizeWeights(preferences);
  const rows = await Metric.find({ neighborhoodId: mongoose.trusted({ $in: nbs.map((n) => n._id) }) })
    .select('-__v -createdAt -updatedAt').sort({ neighborhoodId: 1, key: 1 }).lean();
  const keys = [...new Set(rows.map((m) => m.sourceKey))].sort();
  const catalog = await Source.find({ key: mongoose.trusted({ $in: keys }) }).lean();
  const sources = keys.map((key) => {
    const s = catalog.find((src) => src.key === key);
    return { key, name: s?.name ?? key, provider: s?.provider ?? null, url: s?.url ?? null,
      license: s?.license ?? null, attribution: s?.attribution ?? null, isDemo: !!s?.isDemo };
  });
  // Detect a refresh overlapping the metric read, including a refresh that
  // started and finished between the two neighborhood reads.
  const current = await Neighborhood.find({ _id: mongoose.trusted({ $in: nbs.map((n) => n._id) }) },
    { dataRevision: 1, 'ingestion.status': 1 }).lean();
  const revisions = new Map(current.map((n) => [String(n._id), n]));
  for (const nb of nbs) {
    const n = revisions.get(String(nb._id));
    if (!n || n.ingestion?.status === 'running' || nb.ingestion?.status === 'running' ||
        (n.dataRevision ?? 0) !== (nb.dataRevision ?? 0)) throw AppError.conflict('Evidence is refreshing. Please retry shortly.');
  }
  const now = new Date();
  let number = 0;
  const entries = nbs.map((n) => {
    const { _id, slug, name, city, state, lat, lng } = n;
    const metrics = rows.filter((m) => m.neighborhoodId.equals(_id)).map((m) => ({
      ...m, evidenceId: 'E' + ++number, freshness: freshness(m, now),
      synthetic: m.origin === 'seed' || sources.some((s) => s.key === m.sourceKey && s.isDemo),
    }));
    return { nb: { _id, slug, name, city, state, lat, lng }, metrics,
      flags: qualityFlags(n, metrics, now), score: scoreNeighborhood(metrics, weights, now) };
  });
  const payload = JSON.parse(JSON.stringify({ version: 1, scoringVersion: SCORING_VERSION, capturedAt: now, weights, sources, entries, retrieval }));
  return freeze({ ...payload, revision: sha256(JSON.stringify(payload)) });
}
