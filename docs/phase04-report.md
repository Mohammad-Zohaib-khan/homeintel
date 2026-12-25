# Phase 04 local verification

24 December 2026 · No deployment. No external data providers or paid AI calls.

## Run locally

From the project root with Node 24 and Docker Desktop, keep the existing `.env` and set MongoDB to the HomeIntel development port 27018. For a fresh setup copy `.env.example` once.

```powershell
npm.cmd ci
docker compose up -d --no-recreate --wait mongo redis
npm.cmd run dev
```

The API starts two BullMQ processing slots and runs a one-time backfill from existing coordinates and normalized names. Development Redis uses append-only persistence on 127.0.0.1:6380. Tests use temporary MongoDB and Redis on 127.0.0.1 ports 27019 and 6381. The benchmark and browser launcher use fresh databases. Redis keys are scoped by environment and database.

```powershell
docker compose -f docker-compose.test.yml up -d --no-recreate --wait
npm.cmd run quality
npm.cmd run test:e2e:local
npm.cmd run benchmark -- 1000
```

## Behavior and endpoints

- Existing refresh routes enqueue by neighborhood ID. BullMQ deduplicates waiting, active and delayed work across producers. Three attempts use 1 s and 2 s backoffs. Provider checkpoints and existing keyed upserts support redelivery. Jobs drain on shutdown with a 60 s process deadline. Use existing profile and admin run views for status. Queue outages return 503 on refresh. An already-created locality returns with `ingestionQueued: false` and `ingestionUnavailable: true`.
- Public POI and history responses use cache-aside with a MongoDB revision, resource filters and a configurable TTL. Seed and ingestion writes change the revision. Personalized scores, reports, access tokens and user records stay outside Redis. Read failures fall back to MongoDB.
- `GET /api/health/live` and the original `/api/health` report liveness. `GET /api/health/ready` checks both services and returns 503 if either fails. `GET /api/admin/metrics` requires an MFA-verified administrator and exposes process counters and cumulative milliseconds. Request IDs flow from the response header into access logs and job logs.
- `GET /api/neighborhoods/nearby` and `GET /api/neighborhoods/amenities/nearby` use `lat`, `lng`, `radiusM` (1–50,000, default 1,500) and `limit` (1–100, default 20). Amenities accept a `type` such as `school`. Results include distance in meters and origin. GeoJSON uses longitude first.
- Name searches paginate in MongoDB. Weighted searches score every match using the existing engine in 512-row batches, retaining the best results through the requested page. Normalized suffixes preserve word-boundary matching. Names starting with the query retain priority and IDs break ties.
- A frozen v1 snapshot provides metrics, source metadata, freshness, synthetic flags, quality flags, scores and weights at one capture time. Report and AI records store the identical JSON and SHA-256 revision. The report also has a body checksum. OpenAQ, CPCB and mapped crime data retain provider-cache origin and collection time. Legacy reports remain readable.

## Measurements

Windows 10.0.26300, Intel Core i5-13450HX, 16 logical CPUs, 15.71 GiB RAM, Node 24.19.0, Docker Engine 29.2.1, MongoDB 7.0.43, Redis 7.4.11, BullMQ 6.9.1 and ioredis 5.11.1. Local synthetic grid with 1,000 neighborhoods, 2,000 metrics and 1,000 POIs. One locality was reseeded with the demo generator for the cache trial after the search and spatial trials.

The differential test runs the preserved Phase 03 search function and the current service on the **same current schema and hardware**. Both match 100 records for `sector 7` and return 20 at default weights. These are service timings, excluding HTTP. HTTP tests include response parsing. Five warm-ups per timed read workload were excluded. Percentiles use nearest rank in milliseconds. p99 appears only for 200 samples and is sensitive to outliers.

| Workload | Samples | Concurrency | p50 | p95 | p99 | Ops/s |
|---|---:|---:|---:|---:|---:|---:|
| Phase 03 name sort | 200 | 1 | 10.83 | 14.11 | 16.00 | 88.14 |
| Phase 04 name sort | 200 | 1 | 3.71 | 5.20 | 6.47 | 256.20 |
| Phase 03 weighted sort | 200 | 1 | 11.75 | 16.84 | 20.54 | 78.89 |
| Phase 04 weighted sort | 200 | 1 | 7.76 | 9.87 | 13.12 | 125.16 |
| Rank all 1,000 | 50 | 1 | 37.68 | 47.83 | — | 26.20 |
| HTTP nearby | 200 | 1 | 13.42 | 20.50 | 25.44 | 81.16 |
| HTTP name search | 200 | 1 | 14.73 | 20.37 | 23.15 | 72.01 |
| HTTP name search | 200 | 10 | 19.28 | 24.87 | 27.95 | 500.09 |
| HTTP 100 POIs, cold | 200 | 1 | 14.41 | 21.49 | 26.79 | — |
| HTTP 100 POIs, warm | 200 | 1 | 13.78 | 20.36 | 22.51 | 80.05 |
| BullMQ burst | 100 | 2 | 119.58 | 160.61 | — | 606.53 |

The cold test removes only its own cache entry before each request. Timings include cache fill and exclude eviction. The warm p95 was 1.13 ms lower. The modest difference is specific to this machine. Across warm-ups and timed requests there were 205 hits, 206 misses, zero bypasses and zero HTTP 5xx responses. The 100-job burst measures submission through completion with two worker slots and one idempotent MongoDB write per job. All completed without retries. This excludes external provider latency.

MongoDB execution statistics for the same query showed `searchKey_1` scanning 1,000 keys and fetching 100 documents before the change. Both new candidate queries used `searchTerms_1` with 101 keys and 100 documents. The 5 km proximity query used `GEO_NEAR_2DSPHERE` on `location_2dsphere`, examining 107 keys and 26 documents for a 20-row response.

### Scale checks

The same generator, warm-ups, sample counts and concurrency were used with 100 and 10,000 localities, two metrics and one POI per locality before the cache trial. Each cell gives p50 / p95 / p99 in ms.

| Workload | 100 localities | 10,000 localities |
|---|---:|---:|
| Name before | 4.15 / 5.77 / 6.47 | 37.11 / 46.77 / 53.02 |
| Name after | 2.83 / 4.64 / 5.52 | 5.80 / 7.43 / 9.27 |
| Weighted before | 2.97 / 4.73 / 6.25 | 37.42 / 45.26 / 51.52 |
| Weighted after | 2.70 / 3.77 / 5.60 | 36.40 / 53.12 / 57.75 |
| All rows ranked | 6.95 / 7.91 / — | 328.68 / 367.77 / — |
| HTTP nearby | 13.95 / 19.66 / 21.50 | 14.07 / 18.15 / 20.30 |
| HTTP name, 1 reader | 14.17 / 20.77 / 22.99 | 15.22 / 23.39 / 25.53 |
| HTTP name, 10 readers | 19.38 / 30.51 / 32.34 | 22.76 / 28.02 / 29.81 |
| HTTP cold POIs | 14.46 / 22.19 / 26.38 | 14.44 / 20.33 / 26.46 |
| HTTP warm POIs | 13.94 / 21.03 / 22.84 | 13.57 / 21.18 / 23.99 |
| Burst of 100 jobs | 150.40 / 214.89 / — | 131.66 / 182.35 / — |

The smaller search matched 10 records. On 10,000 localities the old query returned only 500 of 1,000 matches, examining 4,998 keys. The new query examined 1,001 keys and returned all 1,000 candidates. The large weighted p95 rose from 45.26 to 53.12 ms with twice as many candidates. The two timings cover different amounts of work. Ten concurrent readers reached 482.10 and 427.84 name searches/s on the small and large datasets. Cache-hit p95 was 0.85 ms slower than cold p95 in the large run. Cache benefits varied across runs.

## Verification

- 153 backend and 56 frontend tests passed. Backend line coverage was 95.36% versus 95.65% in Phase 03. Frontend line coverage held at 66.46%. All existing thresholds passed. Syntax, workflow parsing, ESLint, Vite, both Compose configurations, Docker build and both npm audits passed. Both audits found zero vulnerabilities. The local production container served the SPA, passed both dependency probes, answered a spatial query and shut down on SIGTERM.
- 16 browser checks passed, including registration, TOTP, refresh, keyboard search, map markers, saved locations, comparisons, report sharing and sign-in recovery. No browser runtime or console errors.
- 12 concurrent submissions yielded one waiting job that survived a producer restart. Tests verified retry timing, terminal failure, checkpoint reuse, graceful draining, disconnected Redis, unavailable MongoDB, cache expiry and invalidation. Docker confirmed loopback bindings and development AOF enabled.
- A 537-record fixture matched the complete independent weighted order over 11 pages, including a winner inserted last. Tests checked radius boundaries, coordinate order, invalid parameters and backfill. A metric change between report persistence and AI generation left the original prompt value intact. Deliberate snapshot corruption was rejected.

## Limits and Phase 05 recommendation

Weighted ranking still scales with total matches. Deep pages retain more rows. Amenity records are locality-specific and overlapping catchments can include the same source feature. The backfill skips invalid coordinates. Counters reset on restart. The local Redis setup has one node. At-least-once delivery allows reprocessing after a crash. Webhook receipts, Redis jobs and MongoDB updates are separate writes. A failed webhook may require a fresh signed delivery. Evidence hashes detect changes but provide no independent signature or multi-collection transaction. Legacy reports lack new hashes. The unchanged remote workflow needs a Redis service on 6381 before it can run the new integration tests.

For Phase 05, prioritize atomic refresh publication, queue recovery testing and a measured ranking projection for large searches. Then evaluate licensed document retrieval against the versioned evidence interface and a reviewed citation test set. No Phase 05 work started.

## Phase 04 files

Paths are grouped by directory. This list excludes earlier uncommitted work untouched in this phase.

| Directory | Added | Updated |
|---|---|---|
| Root | — | `.env.example`, `.gitignore`, `README.md`, `docker-compose.yml`, `docker-compose.test.yml`, `package.json`, `package-lock.json` |
| `docs/` | `phase04-report.md` | — |
| `scripts/` | `benchmark.js`, `phase03-search.js` | — |
| `server/` | — | `package.json`, `src/server.js` |
| `server/src/ai/` | — | `agents.js`, `evidence.js`, `service.js` |
| `server/src/` | — | `config/env.js`, `controllers/neighborhoodController.js`, `utils/geo.js`, `validators/neighborhood.js` |
| `server/src/ingestion/` | `queue.js` | `demo.js`, `pipeline.js` |
| `server/src/ingestion/adapters/` | — | `cpcb.js`, `ncrb.js`, `nominatim.js`, `openaq.js`, `overpass.js` |
| `server/src/middleware/` | — | `errorHandler.js`, `requestLog.js` |
| `server/src/models/` | `spatial.js` | `AIRun.js`, `Neighborhood.js`, `Poi.js`, `Report.js` |
| `server/src/routes/` | — | `admin.js`, `index.js`, `neighborhoods.js`, `webhooks.js` |
| `server/src/services/` | `evidenceService.js`, `operations.js`, `spatialService.js` | `adminService.js`, `localityService.js`, `neighborhoodService.js`, `reportBuilder.js`, `reportService.js` |
| `server/tests/` | `operations.test.js`, `spatial.test.js`, `synthetic.js` | `admin.test.js`, `ai.test.js`, `health.test.js`, `helpers.js`, `ingestion.test.js` |
| `tests/e2e/` | — | `local.mjs` |
