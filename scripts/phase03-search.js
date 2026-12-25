// Preserved Phase 03 search implementation for local differential benchmarking only.
import mongoose from 'mongoose';
import { Neighborhood } from '../server/src/models/Neighborhood.js';
import { Metric } from '../server/src/models/Metric.js';
import { scoreNeighborhood } from '../server/src/scoring/engine.js';
import { normName } from '../server/src/utils/geo.js';

const escapeRe = (s) => s; // normName only emits [a-z0-9 ]
async function metricsByNeighborhood(ids) {
  const all = await Metric.find({ neighborhoodId: mongoose.trusted({ $in: ids }) }).lean();
  const map = new Map(ids.map((id) => [String(id), []]));
  for (const m of all) map.get(String(m.neighborhoodId))?.push(m);
  return map;
}

const summarize = (nb, score) => ({
  ...nb.toSummary(),
  score: { overall: score.overall, band: score.band, coverage: score.coverage, status: score.status, dataMix: score.dataMix,
    categories: score.categories.map((c) => ({ id: c.id, score: c.score, band: c.band, status: c.status })) },
});

const SORTS = { name: (a, b) => a.name.localeCompare(b.name), score: (a, b) => (b.score.overall ?? -1) - (a.score.overall ?? -1) || a.name.localeCompare(b.name) };

export async function search({ q, city, state, sort = 'score', page = 1, limit = 20 }, weights) {
  const filter = {};
  if (q) {
    const key = normName(q);
    if (!key) return { items: [], meta: { total: 0, page, limit, pages: 1, weights } };
    filter.searchKey = new RegExp(`(^|\\s)${escapeRe(key)}`);
  }
  if (city) filter.city = city;
  if (state) filter.state = state;
  const docs = await Neighborhood.find(filter).limit(500);
  const mm = await metricsByNeighborhood(docs.map((d) => d._id));
  let items = docs.map((d) => summarize(d, scoreNeighborhood(mm.get(String(d._id)), weights)));
  if (q) { // exact/prefix name matches first
    const key = normName(q);
    items.sort((a, b) => Number(!normName(a.name).startsWith(key)) - Number(!normName(b.name).startsWith(key)) || SORTS[sort](a, b));
  } else items.sort(SORTS[sort]);
  const total = items.length;
  items = items.slice((page - 1) * limit, page * limit);
  return { items, meta: { total, page, limit, pages: Math.max(1, Math.ceil(total / limit)), weights } };
}
