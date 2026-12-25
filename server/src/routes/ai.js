import { pdfInput } from '../rag/pdf.js';
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, optionalAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { aiLimiter } from '../middleware/rateLimit.js';
import { weightObj } from '../validators/neighborhood.js';
import { objectIdParam } from '../validators/saved.js';
import * as ai from '../ai/service.js';
import { enqueueDocument } from '../ingestion/queue.js';
import { documentInput, submitDocument, describeDocument, removeDocument } from '../rag/documents.js';
import { ResearchDocument } from '../models/ResearchDocument.js';
import { findOwned } from '../services/ownership.js';
import { recommend } from '../services/recommendationService.js';
import { findNeighborhood, weightsFor } from '../services/neighborhoodService.js';
import { ok, created } from '../utils/respond.js';

const nbRef = z.string().min(1).max(120).regex(/^[a-z0-9-]+$|^[a-f0-9]{24}$/i);
const analyzeBody = z.object({
  agent: z.enum(['research', 'comparison']),
  neighborhoodIds: z.array(nbRef).min(1).max(4),
  question: z.string().trim().min(3).max(300).optional(),
  weights: weightObj.optional(),
  documents: z.object({
    mode: z.enum(['keyword', 'semantic', 'hybrid']).default('hybrid'),
    synthetic: z.boolean().optional(), source: z.string().trim().min(1).max(160).optional(),
    useProvider: z.boolean().default(false),
  }).strict().optional(),
}).strict().refine((v) => !v.documents || !!v.question, 'Document research requires a question');
const recommendations = z.object({
  neighborhoodId: nbRef, radiusM: z.number().int().min(1).max(50000).default(10000),
  limit: z.number().int().min(1).max(10).default(5), weights: weightObj.optional(),
}).strict();

const h = (fn) => (req, res, next) => fn(req, res).catch(next);
const r = Router();
r.get('/status', optionalAuth, h(async (req, res) => ok(res, await ai.status(req.user))));
r.use(requireAuth, (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
async function addDocument(req, res, input) {
  const nb = await findNeighborhood(input.neighborhoodId);
  const doc = await submitDocument(req.user, { ...input, neighborhoodId: nb._id }, enqueueDocument);
  ok(res, doc, undefined, doc.status === 'ready' ? 200 : 202);
}
r.post('/documents', aiLimiter, validate({ body: documentInput }), h((req, res) => addDocument(req, res, req.valid.body)));
r.post('/documents/pdf', aiLimiter, h(async (req, res) => addDocument(req, res, await pdfInput(req, res))));
r.get('/documents', h(async (req, res) => {
  const docs = await ResearchDocument.find({ userId: req.user._id }).select('-text -chunks').sort({ createdAt: -1 }).limit(100).lean();
  ok(res, docs.map(describeDocument));
}));
r.get('/documents/:id', validate({ params: objectIdParam }), h(async (req, res) => {
  const doc = await findOwned(ResearchDocument, req.user, req.valid.params.id, '-chunks');
  ok(res, { ...describeDocument(doc), text: doc.text });
}));
r.delete('/documents/:id', validate({ params: objectIdParam }), h(async (req, res) => {
  await removeDocument(req.user, req.valid.params.id);
  ok(res, { deleted: true });
}));
r.post('/recommendations', aiLimiter, validate({ body: recommendations }), h(async (req, res) =>
  ok(res, await recommend(req.valid.body, weightsFor(req, req.valid.body.weights)))));
r.post('/analyze', aiLimiter, validate({ body: analyzeBody }), h(async (req, res) => created(res, await ai.analyze(req, req.valid.body, weightsFor(req, req.valid.body.weights)))));
r.get('/runs', h(async (req, res) => ok(res, await ai.listRuns(req.user))));
r.get('/runs/:id', validate({ params: objectIdParam }), h(async (req, res) => ok(res, await ai.getRun(req.user, req.valid.params.id))));
export default r;
