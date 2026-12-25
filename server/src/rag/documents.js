import { z } from 'zod';
import { ResearchDocument } from '../models/ResearchDocument.js';
import { AIRun } from '../models/AIRun.js';
import { AppError } from '../utils/AppError.js';
import { sha256 } from '../utils/crypto.js';
import { findOwned, ownedFilter } from '../services/ownership.js';
import { MODEL, revisionFor, makeChunks, tokenize } from './indexing.js';

const plain = (max) => z.string().trim().min(1).max(max).regex(/^[^<>\p{Cc}\p{Cf}]+$/u);
export const documentInput = z.object({
  neighborhoodId: z.string().regex(/^[a-z0-9-]{1,120}$/i),
  title: plain(120), source: plain(160), license: plain(100), synthetic: z.boolean(),
  publishedAt: z.iso.datetime().refine((s) => Date.parse(s) <= Date.now(), 'Publication must not be in the future'),
  text: z.string().min(20).max(24000).transform((s) => s.normalize('NFC').replaceAll(/\r\n?/g, '\n').trim())
    .refine((s) => s.length >= 20 && Buffer.byteLength(s) <= 48000 &&
      !/[<>\p{Cc}\p{Cf}]/u.test(s.replaceAll('\n', '')) && !/\S{161}/u.test(s)
      && s.split('\n').length <= 100 && tokenize(s).length >= 3, 'Enter plain text with up to 100 lines'),
}).strict();

export function describeDocument(d) {
  return { id: String(d._id), neighborhoodId: String(d.neighborhoodId), title: d.title, source: d.source,
    license: d.license, synthetic: d.synthetic, publishedAt: d.publishedAt, collectedAt: d.createdAt,
    fileHash: d.fileHash, revision: d.revision, status: d.status, model: d.model, indexedAt: d.indexedAt };
}

export async function submitDocument(user, input, enqueue) {
  const userId = user._id;
  const revision = revisionFor(input);
  const key = { userId, revision };
  let doc = await ResearchDocument.findOne(key);
  if (!doc) {
    if (await ResearchDocument.countDocuments({ userId }) >= 100) throw AppError.badRequest('Document limit reached');
    try { doc = await ResearchDocument.create({ ...input, ...key }); }
    catch (error) {
      if (error.code !== 11000) throw error;
      doc = await ResearchDocument.findOne(key);
    }
  }
  if (doc.status !== 'ready') {
    await ResearchDocument.updateOne({ ...key, status: 'failed' }, { $set: { status: 'pending' } });
    try { await enqueue(String(doc._id)); }
    catch {
      await ResearchDocument.updateOne({ ...key, status: 'pending' }, { $set: { status: 'failed' } });
      throw new AppError(503, 'QUEUE_UNAVAILABLE', 'Indexing unavailable. Submit the same document to retry.');
    }
    return describeDocument(await findOwned(ResearchDocument, user, doc._id));
  }
  return describeDocument(doc);
}

// The worker sees a database ID only. Publish every chunk and the ready flag in one write.
export async function indexDocument(id) {
  const doc = await ResearchDocument.findById(id).lean();
  if (!doc || doc.status === 'ready') return;
  if (revisionFor(doc) !== doc.revision) throw new Error('Invalid document revision');
  const chunks = makeChunks(doc.text, doc.revision);
  if (!chunks.length || chunks.length > 200) throw new Error('Invalid chunk count');
  await ResearchDocument.updateOne({ _id: id, revision: doc.revision }, { $set: {
    chunks, model: MODEL, indexHash: sha256(JSON.stringify(chunks)), indexedAt: new Date(), status: 'ready',
  } });
}

export async function removeDocument(user, id) {
  const removed = await ResearchDocument.deleteOne(ownedFilter(user, id));
  if (!removed.deletedCount) throw AppError.notFound();
  await AIRun.deleteMany({ userId: user._id, 'input.documentIds': id });
}
