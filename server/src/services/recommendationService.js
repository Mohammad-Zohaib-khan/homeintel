import mongoose from 'mongoose';
import { Neighborhood } from '../models/Neighborhood.js';
import { findNeighborhood } from './neighborhoodService.js';
import { nearby } from './spatialService.js';
import { captureEvidence } from './evidenceService.js';

export async function recommend({ neighborhoodId, radiusM, limit }, weights) {
  const center = await findNeighborhood(neighborhoodId);
  const rows = await nearby({ lat: center.lat, lng: center.lng, radiusM, limit: 42 });
  const candidates = rows.filter((r) => !r.id.equals(center._id));
  const distances = new Map(candidates.slice(0, 40).map((r) => [String(r.id), Math.round(r.distanceM)]));
  const docs = await Neighborhood.find({ _id: mongoose.trusted({ $in: [...distances.keys()] }) }).sort({ _id: 1 });
  const snapshot = await captureEvidence(docs, weights);
  const items = [];
  for (const { nb, metrics, flags, score } of snapshot.entries) {
    if (score.overall == null || score.coverage < 0.5) continue;
    const active = score.categories.filter((c) => c.weight && c.score != null);
    const total = active.reduce((n, c) => n + c.weight, 0);
    const reasons = active.map((c) => ({
      category: c.label, weight: c.weight, score: c.score, status: c.status,
      contribution: Math.round(c.score * c.weight / total * 100) / 100,
      evidence: metrics.filter((m) => c.metrics.some((s) => s.key === m.key)).map((m) => ({
        id: m.evidenceId, key: m.key, value: m.value, unit: m.unit, source: m.sourceKey,
        freshness: m.freshness, collectedAt: m.collectedAt, synthetic: m.synthetic,
      })),
    })).sort((a, b) => b.contribution - a.contribution);
    items.push({ slug: nb.slug, name: nb.name, city: nb.city, distanceM: distances.get(nb._id),
      overall: score.overall, coverage: score.coverage, missing: score.missing,
      synthetic: metrics.some((m) => m.synthetic), warnings: [...new Set(flags.map((f) => f.code))], reasons });
  }
  items.sort((a, b) => b.overall - a.overall || b.coverage - a.coverage || a.distanceM - b.distanceM || a.slug.localeCompare(b.slug));
  return { items: items.slice(0, limit), weights: snapshot.weights, evidenceRevision: snapshot.revision,
    scoringVersion: snapshot.scoringVersion, capturedAt: snapshot.capturedAt, radiusM, considered: docs.length,
    truncated: candidates.length > 40, minimumCoverage: 0.5, abstained: items.length === 0 };
}
