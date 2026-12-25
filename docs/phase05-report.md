# Phase 05 local verification

24 December 2026 · The existing Express service, MongoDB and BullMQ worker run everything locally. No new packages or external model downloads.

## Use

```powershell
docker compose up -d --no-recreate --wait mongo redis
npm.cmd run dev
```

Sign in, select **Research**, choose a locality and add a licensed plain-text document. Explicitly mark synthetic examples. Search after indexing completes. The optional provider checkbox authorizes sending the question and matching text to the configured adapter. Private documents are excluded from shareable reports and from the default metric prompts.

All routes below require authentication and use the existing CSRF rules. Private responses use `no-store`.

| HTTP path under `/api/ai` | Contract |
|---|---|
| `POST /documents` | JSON fields `neighborhoodId` (slug or ID), `title`, `source`, `license`, `publishedAt` (UTC ISO datetime), `synthetic` (boolean), `text`. Returns 202 pending or 200 ready. Retry a failed import by submitting the same payload. |
| `GET /documents`, `GET /documents/:id` | Owner metadata and indexing status. Detail includes canonical text for checking offsets. |
| `DELETE /documents/:id` | Owner-only removal of source, embedded index and associated document answers. |
| `POST /analyze` | Existing research/comparison input with a required question for document mode. Opt in with `documents: {}`. Optional fields are `mode` (keyword, semantic, hybrid), `source`, `synthetic` and `useProvider` (default false). |
| `POST /recommendations` | `neighborhoodId`, optional `radiusM` (1–50,000), `limit` (1–10) and `weights`. Defaults to saved preferences and a 10 km radius. |

## Implementation and boundaries

- The API accepts plain text, up to 24,000 characters, 48 KB and 100 lines. The worker receives only a MongoDB ID. Exact canonical submissions deduplicate per owner, neighborhood and provenance. Changed content or metadata creates a new revision. A single MongoDB write publishes all chunks, their checksum, model and ready status. Pending documents stay invisible. Each chunk has a stable ID and half-open UTF-16 offsets. Long paragraphs split at word boundaries with overlap.
- MongoDB stores the tokens and normalized term-to-concept vectors. Exact cosine uses a small hand-authored English neighborhood vocabulary. BM25 computes term statistics within authorized matches. Hybrid ranking uses reciprocal rank fusion with constant 60. A second step checks requested numbers and term or concept coverage, preferring stronger literal matches. An exact scan is suitable for a small private library. The application checks a 100-document limit before insert. That limit and the existing daily AI quota use count-then-insert and can race under concurrent submissions.
- The research agent freezes retrieved evidence in the existing run snapshot. A revision check rejects metric refresh races with HTTP 409. Recommendations rank the nearest 40 other localities by existing weighted scores, require 50% priority coverage and return category contributions, source metrics, freshness, missing categories and revision. Distance breaks ties after coverage. No document or provider changes a score.
- The local answer quotes exact text. Suspicious instructions and links are excluded from selection. The optional provider can select up to three exact excerpts via a strict schema. It cannot introduce new claims into document answers. Invalid selections, provider failures and open circuits fall back to local excerpts. Empty selections abstain. Existing metric narrative routes keep their own behavior and still require a configured provider. Transient generation failures get one retry, with a 25 s deadline per attempt by default. Three transient request failures open a per-process circuit for 30 s. Aggregate timings and counters are admin-only.
- Publication and removal across Redis, MongoDB and answer records are separate operations. A process failure can require resubmission. Source licenses and truthfulness are user declarations. Checksums detect changes. They cannot independently authenticate sources. Legacy metric narratives have citation ID validation but no general entailment guarantee. The domain vocabulary has limited coverage outside English neighborhood questions. No PDF, OCR, remote crawling or hosted vector services.

## Reproduce

```powershell
docker compose -f docker-compose.test.yml up -d --no-recreate --wait
npm.cmd run evaluate:rag
npm.cmd run quality
npm.cmd run test:e2e:local
```

Evaluation v1 contains 35 original synthetic documents, 50 labeled answerable questions and 8 unsupported questions. This is an internally authored development set used while tuning the support check. No independent reviewers or separate holdout were used. Each mode ran 290 serial timed searches (five passes after warm-up) on local Windows, Node 24.19.0, MongoDB 7 and Redis 7, with isolated databases. Timings include MongoDB retrieval, integrity checks and ranking. They exclude indexing, HTTP and generation. Ranking scores are macro averages over the 50 answerable questions with binary relevance. Citation checks compare the ID, revision, offsets and returned text with the original fixture.

| Mode | Recall@5 | MRR@10 | nDCG@10 | p50 / p95 / p99 ms | Exact citations | Relevant citations | Answered out of 50 |
|---|---:|---:|---:|---|---:|---:|---:|
| Keyword | .60 | .62 | .6029 | 2.38 / 3.23 / 4.55 | 20/20 | 19/20 | 20 |
| Semantic | .86 | .83 | .8308 | 2.30 / 3.50 / 6.36 | 30/30 | 28/30 | 28 |
| Hybrid | .97 | .96 | .9559 | 2.28 / 3.48 / 6.36 | 32/32 | 30/32 | 30 |

Hybrid had higher tail latency than keyword. Its top five missed the immunisation document and one safety source. All modes abstained on 8/8 unsupported questions. In an earlier development run hybrid answered 44/50 and abstained on 6/8 unsupported questions. Tightening evidence selection reduced answer coverage to 30/50 and increased labeled citation relevance from 52/71 to 30/32. The evaluation measures extractive answers. External generation was tested only with fixtures.

## Verification

The full quality suite passed 160 backend and 57 frontend tests with zero backend skips. Line coverage was 95.73% backend and 67.33% frontend with existing gates intact. One theme test timed out on its loading screen in an earlier run concurrent with Docker compilation. The unchanged test passed on the full rerun. Syntax, local workflow checks, ESLint, the production build, both Compose files, Docker image and both npm audits passed with zero reported vulnerabilities. A production-mode container on the isolated test network served the SPA and verified readiness, BullMQ indexing, semantic retrieval, exact citation text and shutdown.

All 19 Chrome checks passed, including the original 16 and new document ingestion, cited synonym retrieval and nearby recommendations. The new check verifies an empty 10 km search and Hinjewadi at 15 km. Earlier runs hit recommendation interaction timeouts and a TOTP field input mismatch. The browser harness now centers the button, checks both HTTP responses and paces field input. Existing checks were retained.

Security tests cover owner isolation, authentication, synthetic/source filtering, private answer revocation, malformed text, prompt injection fixtures, fabricated quotes, corruption, deadline cancellation, circuit recovery and evidence revision races. No external credentials were used. Local CI configuration was parsed but remote CI was not run.

## Files changed in Phase 05

- Added `server/src/rag/{indexing,documents,retrieval,answer}.js`, `server/src/models/ResearchDocument.js`, `server/src/ai/gateway.js`, `server/src/services/recommendationService.js` and `client/src/components/DocumentResearch.jsx`.
- Added `scripts/evaluate-rag.js`, `server/tests/relevance.json`, `server/tests/{indexing,rag,gateway}.test.js` and this report.
- Updated `server/src/ai/{agents,service,providers/index}.js`, `config/env.js`, `utils/safeFetch.js`, `models/AIRun.js`, `routes/ai.js`, `ingestion/queue.js` and `services/{accountService,evidenceService,operations}.js` under `server/src`.
- Updated `client/src/components/AiResult.jsx`, `client/src/pages/Ai.jsx`, `client/src/pages.test.jsx`, `client/src/lib/endpoints.js`, `tests/e2e/{local,smoke.e2e}.mjs`, `.env.example`, `.gitignore`, `package.json`, `README.md` and the local `.github/workflows/ci.yml` Redis service. No remote workflow was changed or run.
