import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { once } from 'node:events';
import { connectTestDb, disconnectTestDb } from './helpers.js';

await connectTestDb();
after(disconnectTestDb);
const { documentInput, submitDocument, indexDocument } = await import('../src/rag/documents.js');
const { ResearchDocument } = await import('../src/models/ResearchDocument.js');
const { enqueueDocument, startWorker } = await import('../src/ingestion/queue.js');
const { retrieve } = await import('../src/rag/retrieval.js');
const { makeChunks } = await import('../src/rag/indexing.js');
const user = { _id: new mongoose.Types.ObjectId() };
const neighborhoodId = new mongoose.Types.ObjectId();
const input = { neighborhoodId: String(neighborhoodId), title: 'Example', synthetic: true,
  source: 'Test', license: 'Test only', publishedAt: '2025-01-02T00:00:00Z',
  text: 'The pharmacy opens on Sunday.\nThe train platform has a wheelchair ramp.' };

test('canonical offsets, overlapping chunks and strict plain text validation', () => {
  assert.ok(documentInput.safeParse(input).success);
  for (const text of ['a', 'x'.repeat(24001), '<script>active markup</script>', 'a binary file with a null byte\x00']) {
    assert.equal(documentInput.safeParse({ ...input, text }).success, false);
  }
  const long = 'Example bus route 12. '.repeat(120);
  const chunks = makeChunks(long, 'v');
  assert.ok(chunks.length > 2 && chunks[0].end > chunks[1].start);
  assert.ok(chunks.every((c) => c.end - c.start <= 700 && c.end > c.start));
  assert.deepEqual(makeChunks(long, 'v'), chunks);
});

test('deduplicates concurrent imports, publishes atomically, isolates owners and checks index integrity', async () => {
  await ResearchDocument.init();
  const docs = await Promise.all(Array.from({ length: 4 }, () => submitDocument(user, input, enqueueDocument)));
  assert.equal(new Set(docs.map((d) => d.id)).size, 1);
  assert.equal(await ResearchDocument.countDocuments(), 1);
  const lookup = (params, owner = user) => retrieve(owner, [neighborhoodId], { question: 'chemist', ...params });
  assert.deepEqual((await lookup()).hits, []);
  const worker = startWorker();
  const [job] = await once(worker, 'completed', { signal: AbortSignal.timeout(10000) });
  assert.deepEqual(job.data, { key: docs[0].id });
  const { hits } = await lookup({ mode: 'semantic' });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].quote, input.text.slice(hits[0].start, hits[0].end));
  assert.equal(hits[0].quote, 'The pharmacy opens on Sunday.');
  assert.equal((await lookup({ mode: 'keyword' })).hits.length, 0);
  assert.equal((await lookup({ question: 'platform' })).hits[0].quote, input.text.split('\n')[1]);
  assert.equal((await lookup({ synthetic: false })).hits.length, 0);
  assert.equal((await lookup({ source: 'Other' })).hits.length, 0);
  assert.equal((await lookup({}, { _id: new mongoose.Types.ObjectId() })).hits.length, 0);
  await indexDocument(docs[0].id);
  assert.equal((await submitDocument(user, input, enqueueDocument)).status, 'ready');
  await ResearchDocument.updateOne({ _id: docs[0].id }, { $set: { 'chunks.0.start': 4 } });
  await assert.rejects(lookup(), { code: 'INDEX_INTEGRITY' });
});

test('failed enqueue can be safely resubmitted', async () => {
  const other = { ...input, source: 'Temporary' };
  await assert.rejects(submitDocument(user, other, () => { throw new Error('offline'); }), { status: 503 });
  const res = await submitDocument(user, other, indexDocument);
  assert.equal(res.status, 'ready');
});
