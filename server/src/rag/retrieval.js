import mongoose from 'mongoose';
import { ResearchDocument } from '../models/ResearchDocument.js';
import { AppError } from '../utils/AppError.js';
import { sha256 } from '../utils/crypto.js';
import { MODEL, tokenize, embed, revisionFor } from './indexing.js';

function bm25(rows, terms) {
  const average = rows.reduce((n, row) => n + row.tokens.length, 0) / rows.length;
  for (const term of terms) {
    const df = rows.filter((row) => row.tokens.includes(term)).length;
    const idf = Math.log(1 + (rows.length - df + 0.5) / (df + 0.5));
    for (const row of rows) {
      const tf = row.tokens.filter((t) => t === term).length;
      if (tf) row.keyword += idf * tf * 2.2 / (tf + 1.2 * (0.25 + 0.75 * row.tokens.length / average));
    }
  }
}

function ranking(rows, method) {
  const score = (field) => (a, b) => b[field] - a[field] || a.chunkId.localeCompare(b.chunkId);
  const fields = method === 'hybrid' ? ['keyword', 'semantic'] : [method];
  for (const field of fields) {
    rows.filter((r) => r[field] > 0).sort(score(field)).forEach((r, i) => {
      r.fused += 1 / (60 + i + 1);
    });
  }
  return rows.filter((r) => r.fused > 0).sort(score('fused'));
}

// Exact cosine over a small, authorized local corpus. Never score another owner's
// documents, even for corpus-wide term statistics.
export async function retrieve(user, neighborhoodIds, { question, mode = 'hybrid', limit = 5, source, synthetic }) {
  const start = performance.now();
  const filter = { userId: user._id, neighborhoodId: mongoose.trusted({ $in: neighborhoodIds }), status: 'ready', model: MODEL };
  if (source) filter.source = source;
  if (synthetic !== undefined) filter.synthetic = synthetic;
  const docs = await ResearchDocument.find(filter).lean();
  const terms = new Set(tokenize(question));
  const query = embed(terms);
  const rows = [];
  for (const doc of docs) {
    if (revisionFor(doc) !== doc.revision || sha256(JSON.stringify(doc.chunks)) !== doc.indexHash) {
      throw new AppError(503, 'INDEX_INTEGRITY', 'Document index could not be verified');
    }
    for (const chunk of doc.chunks) {
      if (chunk.vector.length !== query.length) throw new AppError(503, 'INDEX_VERSION', 'Document index needs rebuilding');
      const cosine = mode === 'keyword' ? 0 : query.reduce((sum, n, i) => sum + n * chunk.vector[i], 0);
      rows.push({ ...chunk, doc, keyword: 0, semantic: cosine >= 0.25 ? cosine : 0, fused: 0 });
    }
  }
  if (mode !== 'semantic' && rows.length) bm25(rows, terms);
  const hits = ranking(rows, mode).slice(0, limit).map(({ doc, start, end, chunkId }, i) => ({
    id: 'D' + (i + 1), kind: 'document', documentId: String(doc._id), neighborhoodId: String(doc.neighborhoodId),
    fileHash: doc.fileHash, title: doc.title, source: doc.source, license: doc.license, publishedAt: doc.publishedAt,
    collectedAt: doc.createdAt, synthetic: doc.synthetic, revision: doc.revision, chunkId,
    start, end, quote: doc.text.slice(start, end),
  }));
  return { hits, mode, model: MODEL, latencyMs: performance.now() - start };
}
