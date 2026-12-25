import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import mongoose from 'mongoose';
import assert from 'node:assert/strict';
Object.assign(process.env, { NODE_ENV: 'test', AI_PROVIDER: 'none', REQUIRE_DB: '1', TEST_MONGODB_URI: 'mongodb://127.0.0.1:27019' });
const { connectTestDb, disconnectTestDb } = await import('../server/tests/helpers.js');
const { startWorker, enqueueDocument } = await import('../server/src/ingestion/queue.js');
const { documentInput, submitDocument } = await import('../server/src/rag/documents.js');
const { ResearchDocument } = await import('../server/src/models/ResearchDocument.js');
const { retrieve } = await import('../server/src/rag/retrieval.js');
const { tokenize } = await import('../server/src/rag/indexing.js');
const { groundedAnswer, support } = await import('../server/src/rag/answer.js');
const { documents, queries, version } = JSON.parse(readFileSync(new URL('../server/tests/relevance.json', import.meta.url)));
const modes = ['keyword', 'semantic', 'hybrid', 'reranked'];
const user = { _id: new mongoose.Types.ObjectId() };
// Stable fixture identity keeps content-hash tie breaks deterministic across fresh databases.
const neighborhoodId = '000000000000000000000005';
const positives = queries.filter((q) => q.length > 1).length;
const repeats = 5;
const discount = (i) => 1 / Math.log2(i + 2);
const round = (n) => Math.round(n * 10000) / 10000;
const stats = Object.fromEntries(modes.map((m) => [m, { recall: 0, reciprocal: 0, ndcg: 0,
  citations: 0, valid: 0, relevant: 0, abstained: 0, answered: 0, latency: [], misses: [], falseAnswers: [] }]));

await connectTestDb();
try {
  await startWorker().waitUntilReady();
  const catalog = new Map();
  for (const [title, text] of Object.entries(documents)) {
    const input = documentInput.parse({ neighborhoodId, title, text, synthetic: true,
      source: 'HomeIntel evaluation v' + version, license: 'Synthetic test use', publishedAt: '2025-01-01T00:00:00Z' });
    const doc = await submitDocument(user, input, enqueueDocument);
    catalog.set(title, doc);
  }
  for (let i = 0; i < 200; i++) {
    if (await ResearchDocument.countDocuments({ status: 'ready' }) === catalog.size) break;
    await sleep(50);
  }
  assert.equal(await ResearchDocument.countDocuments({ status: 'ready' }), catalog.size);
  const search = async (question, mode) => {
    const start = performance.now();
    const r = await retrieve(user, [neighborhoodId], { question, mode: mode === 'reranked' ? 'hybrid' : mode, limit: 10 });
    if (mode !== 'reranked') return r;
    const terms = tokenize(question);
    const hits = r.hits.map(hit => ({ hit, score: support(terms, hit) }))
      .sort((a, b) => b.score - a.score).map(({ hit }, i) => ({ ...hit, id: 'D' + (i + 1) }));
    return { ...r, hits, mode, latencyMs: performance.now() - start };
  };
  for (const mode of modes) await search('warm up', mode);
  for (let pass = 0; pass < repeats; pass++) {
    for (const [question, ...labels] of queries) {
      for (let i = 0; i < modes.length; i++) {
        const mode = modes[(pass + i) % modes.length];
        const r = await search(question, mode);
        const s = stats[mode];
        s.latency.push(r.latencyMs);
        if (pass) continue;
        const ranked = r.hits.map((h) => h.title);
        if (labels.length) {
          assert.ok(labels.every((k) => catalog.has(k)));
          const rank = ranked.findIndex((k) => labels.includes(k));
          s.reciprocal += rank < 0 ? 0 : 1 / (rank + 1);
          const recall = labels.filter((k) => ranked.slice(0, 5).includes(k)).length / labels.length;
          s.recall += recall;
          if (recall < 1) s.misses.push(question);
          s.ndcg += ranked.reduce((a, k, j) => a + (labels.includes(k) ? discount(j) : 0), 0) /
            labels.reduce((a, _, j) => a + discount(j), 0);
        }
        const { output } = await groundedAnswer(null, question, { ...r, hits: r.hits.slice(0, 5) }, false);
        if (!labels.length && output.abstained) s.abstained++;
        if (!labels.length && !output.abstained) s.falseAnswers.push(question);
        if (labels.length && !output.abstained) s.answered++;
        for (const f of output.findings) {
          s.citations++;
          const hit = output.evidenceIndex[f.evidence[0]];
          const doc = catalog.get(hit.title);
          if (doc.id === hit.documentId && doc.revision === hit.revision &&
            documents[hit.title].slice(hit.start, hit.end) === f.text && f.text === hit.quote) s.valid++;
          if (labels.includes(hit.title)) s.relevant++;
        }
      }
    }
  }
  console.log({ version, documents: catalog.size, positives, negatives: queries.length - positives, repeats, concurrency: 1 });
  for (const [mode, s] of Object.entries(stats)) {
    s.latency.sort((a, b) => a - b);
    const p = (q) => round(s.latency[Math.ceil(s.latency.length * q) - 1]);
    console.log(JSON.stringify({ mode, recall5: round(s.recall / positives), mrr10: round(s.reciprocal / positives),
      ndcg10: round(s.ndcg / positives), citations: s.citations, valid: s.valid, relevant: s.relevant,
      answered: s.answered, abstained: s.abstained, p50: p(.5), p95: p(.95), p99: p(.99),
      misses: s.misses, falseAnswers: s.falseAnswers }));
  }
} finally { await disconnectTestDb(); }
