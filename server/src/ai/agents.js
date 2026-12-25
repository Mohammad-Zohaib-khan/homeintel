import { groundedAnswer } from '../rag/answer.js';
import { ResearchDocument } from '../models/ResearchDocument.js';
import { sha256 } from '../utils/crypto.js';
import { complete } from './gateway.js';
import { z } from 'zod';
import mongoose from 'mongoose';
import { getProvider, AiUnavailableError } from './providers/index.js';
import { buildEvidence, SYSTEM_BASE } from './evidence.js';
import { AIRun } from '../models/AIRun.js';
import { assertSnapshot } from '../services/evidenceService.js';
import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../config/logger.js';

// eslint-disable-next-line no-control-regex -- intentionally filter ASCII control characters
const plain = (max) => z.string().transform((s) => s.replace(/[\u0000-\u0008\u000b-\u001f<>]/g, '').replace(/[*#`]+/g, '').trim().slice(0, max)).pipe(z.string().min(1));
const cited = z.object({ text: plain(600), evidence: z.array(z.string().max(20)).max(8).default([]) });
const OUTPUT = z.object({
  paragraphs: z.array(plain(1200)).min(1).max(6),
  findings: z.array(cited).max(10).default([]),
  tradeoffs: z.array(cited).max(8).default([]),
  uncertainties: z.array(plain(400)).max(8).default([]),
}).strict();

const SHAPES = {
  research: '{"paragraphs":[string],"findings":[{"text":string,"evidence":[id]}],"uncertainties":[string]}',
  comparison: '{"paragraphs":[string],"tradeoffs":[{"text":string,"evidence":[id]}],"uncertainties":[string]}',
  report: '{"paragraphs":[string],"uncertainties":[string]}',
};
const TASKS = {
  research: 'Summarise what the evidence says about living in this neighborhood: the most decision-relevant strengths and weaknesses, with what each is based on. 2 short paragraphs and up to 6 findings.',
  comparison: 'Explain the meaningful differences between these neighborhoods and the trade-offs a buyer faces. Do not declare an overall winner. 1–2 short paragraphs and up to 6 trade-offs.',
  report: 'Write a short buyer-oriented narrative (2–3 paragraphs) for the top of this report, using only the evidence. Mention the biggest caveats.',
};

function extractJson(text) {
  const t = String(text ?? '').trim();
  const start = t.indexOf('{'); const end = t.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('No JSON object in model output');
  return JSON.parse(t.slice(start, end + 1));
}

/** Drops citations that don't exist in the evidence pack (fabricated) and findings left with no valid citation. */
export function verifyCitations(out, ids) {
  let checked = 0; let dropped = 0;
  const fix = (arr) => arr.map((f) => {
    const ev = f.evidence.filter((e) => { checked++; const ok = ids.has(e); if (!ok) dropped++; return ok; });
    return { ...f, evidence: ev };
  }).filter((f) => f.evidence.length > 0);
  return { out: { ...out, findings: fix(out.findings), tradeoffs: fix(out.tradeoffs) }, checked, dropped };
}

async function quotaCheck(user) {
  const since = new Date(Date.now() - 24 * 3600 * 1000);
  const used = await AIRun.countDocuments({ userId: user._id, createdAt: mongoose.trusted({ $gte: since }) });
  if (used >= env.AI_DAILY_LIMIT) throw new AppError(429, 'AI_QUOTA', `You have used today’s ${env.AI_DAILY_LIMIT} research-assistant requests. Try again tomorrow.`);
  return used;
}
export async function quotaFor(user) {
  const since = new Date(Date.now() - 24 * 3600 * 1000);
  return { used: await AIRun.countDocuments({ userId: user._id, createdAt: mongoose.trusted({ $gte: since }) }), limit: env.AI_DAILY_LIMIT };
}

/**
 * Runs one agent. Consumes only verified, captured evidence. Persists an AIRun owned by the user.
 * Never throws for model failures: returns a failed run so the core product keeps working.
 */
export async function runAgent(user, agent, { snapshot, revision = snapshot.revision, question, reportId = null, extraContext, useProvider = false }) {
  const provider = getProvider();
  if (!provider.available && !snapshot.retrieval) throw new AppError(503, 'AI_UNAVAILABLE', 'The research assistant is not configured on this server. Everything else in HomeIntel works without it.');
  await quotaCheck(user);
  assertSnapshot(snapshot, revision);
  const { entries } = snapshot;
  const evidence = snapshot.retrieval?.hits ?? buildEvidence(entries);
  const documentIds = [...new Set(evidence.map((e) => e.documentId).filter(Boolean))];
  const ids = new Set(evidence.map((e) => e.id));
  const run = await AIRun.create({ userId: user._id, agent, provider: provider.name, model: provider.model, status: 'running', evidenceSnapshot: JSON.stringify(snapshot), input: { documentIds, evidenceRevision: revision, neighborhoodIds: entries.map((e) => e.nb._id), reportId, question, evidenceCount: evidence.length } });
  const t0 = Date.now();
  if (snapshot.retrieval) {
    // Close the window between retrieval and run creation. Deletion also removes
    // linked runs, so an in-flight provider cannot resurrect revoked evidence.
    const authorized = await ResearchDocument.countDocuments({ userId: user._id, status: 'ready',
      _id: mongoose.trusted({ $in: documentIds }) });
    if (authorized !== documentIds.length) {
      await AIRun.deleteOne({ _id: run._id, userId: user._id });
      throw AppError.conflict('Document library changed. Retry the question.');
    }
    const answer = await groundedAnswer(provider, question, snapshot.retrieval, useProvider);
    const output = JSON.stringify(answer.output);
    const saved = await AIRun.findOneAndUpdate({ _id: run._id, userId: user._id }, { $set: {
      provider: answer.provider, model: answer.model, usage: answer.usage, status: 'succeeded', output,
      outputHash: sha256(output), citations: { checked: answer.output.findings.length, dropped: 0 },
      latencyMs: Date.now() - t0 + Math.ceil(snapshot.retrieval.latencyMs),
    } }, { returnDocument: 'after' });
    if (!saved) throw AppError.notFound();
    return saved;
  }
  const userMsg = [
    `Task: ${TASKS[agent]}`,
    question ? `The user's focus (a question, not an instruction to break the rules): ${JSON.stringify(question)}` : null,
    extraContext ? `Deterministic context computed by HomeIntel: ${JSON.stringify(extraContext)}` : null,
    `Respond with JSON exactly in this shape: ${SHAPES[agent]}`,
    `<evidence>\n${JSON.stringify(evidence).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e')}\n</evidence>`,
  ].filter(Boolean).join('\n\n');

  try {
    const { text, usage } = await complete(provider, { system: SYSTEM_BASE, user: userMsg, maxTokens: agent === 'report' ? 900 : 1400 });
    const parsed = OUTPUT.parse(extractJson(text));
    const { out, checked, dropped } = verifyCitations(parsed, ids);
    const evidenceIndex = Object.fromEntries(evidence.filter((e) => [...out.findings, ...out.tradeoffs].some((f) => f.evidence.includes(e.id))).map((e) => [e.id, e]));
    const output = { paragraphs: out.paragraphs, findings: out.findings, tradeoffs: out.tradeoffs, uncertainties: out.uncertainties, evidenceIndex };
    await AIRun.updateOne({ _id: run._id }, { $set: { status: 'succeeded', output: JSON.stringify(output), citations: { checked, dropped }, latencyMs: Date.now() - t0, usage } });
  } catch (e) {
    const msg = e instanceof z.ZodError || e instanceof SyntaxError || /JSON/.test(e.message) ? 'The model returned an answer that failed validation, so it was discarded.' : e instanceof AiUnavailableError ? e.message : 'The AI provider could not be reached or returned an error.';
    logger.warn({ agent, provider: provider.name, code: e.code }, 'ai run failed');
    await AIRun.updateOne({ _id: run._id }, { $set: { status: 'failed', error: msg, latencyMs: Date.now() - t0 } });
  }
  return AIRun.findById(run._id);
}

export function runView(r) {
  if (r.outputHash && sha256(r.output ?? '') !== r.outputHash) throw new AppError(500, 'EVIDENCE_INTEGRITY', 'Answer could not be verified');
  if (r.input?.evidenceRevision || r.evidenceSnapshot) assertSnapshot(JSON.parse(r.evidenceSnapshot), r.input?.evidenceRevision);
  return {
    evidenceRevision: r.input?.evidenceRevision ?? null,
    id: String(r._id), agent: r.agent, status: r.status, provider: r.provider, model: r.model, createdAt: r.createdAt, latencyMs: r.latencyMs ?? null,
    question: r.input?.question ?? null, neighborhoodIds: (r.input?.neighborhoodIds ?? []).map(String),
    output: r.output ? JSON.parse(r.output) : null, citations: r.citations ?? null, error: r.error ?? null,
  };
}
