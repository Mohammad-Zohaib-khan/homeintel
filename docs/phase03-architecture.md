# HomeIntel implementation audit

23 December 2026 · Local source and tests at the end of Phase 03. Paths below are relative to the repository. In server sections, S means `server/src/`. In UI sections, C means `client/src/`. Line references identify the implementation under review.

```mermaid
flowchart LR
  U[React 18 SPA] -->|Axios and cookies| E[Express API]
  U -->|Leaflet tiles| T[OpenStreetMap]
  E --> G[CSRF, validation, identity and owner checks]
  G --> A[Auth and MFA]
  G --> N[Neighborhood and saved services]
  G --> R[Report snapshots]
  N --> F[Deterministic scoring]
  R --> F
  G --> I[AI service]
  R -->|optional hook| I
  I --> B[Evidence, prompt, verification]
  B --> P[One configured LLM adapter]
  W[Signed webhook or admin] --> Q[In-process ingestion queue]
  Q --> D[Adapters and normalization]
  D --> H[Restricted HTTPS transport]
  P --> H
  D --> M[(MongoDB 7)]
  N --> M
  A --> M
  R --> M
  I --> M
```

## Frontend inventory

| Status | Evidence and behavior | Limitation |
|---|---|---|
| Implemented | C/main.jsx:8 and C/router.jsx:8–44 compose StrictMode, providers, a shared layout, route fallback, error boundary and lazy pages. Public routes include home, explore, profile, compare, personalization and shared reports. Account, saved, reports, AI and admin sit behind C/components/ProtectedRoute.jsx:6. | The guard is a navigation convenience. Role and ownership decisions live on the API. Screens distribute server state across many component effects. |
| Implemented | C/lib/api.js:5–51 provides credentialed Axios, CSRF, bounded retries, error mapping and shared refresh. C/lib/auth.jsx:8–35 tracks loading, guest and signed-in states. C/lib/endpoints.js:5–45 maps neighborhood, saved and report calls. C/lib/consent.jsx:7–27 gates theme and comparison storage. | Request sharing is per tab. Cross-tab refresh races and availability during an API outage need dedicated tests. A failed bootstrap falls back to guest. |
| Implemented | C/lib/useResource.js:7–23 uses AbortController, request sequencing and stale data during reload. C/pages/Neighborhood.jsx:66–98 loads six resources and polls the profile while ingestion runs. C/pages/Compare.jsx:46–71 uses URL IDs and waits for preferences. C/pages/admin/DataHealth.jsx:16–20 polls only busy lists. | A cold profile still fans out to six endpoints. Resource dependencies are specified manually. Reload and route changes need slow-network tests. |
| Implemented | C/components/SearchBox.jsx:47–68 has an ARIA combobox, active descendants and a live region. C/components/Dialog.jsx:5–17 manages native modal focus. C/components/States.jsx:4–34 and C/styles/index.css:57–73 supply empty, alert, loading and reduced-motion treatments. | Keyboard search and score text alternatives passed Chrome. One mobile Explore check cannot establish WCAG compliance, high zoom support or screen-reader behavior. |
| Implemented with limits | C/components/data/MapView.jsx:16–63 renders escaped Leaflet labels, keyboard markers, POIs and circles. C/components/CoverageGlobe.jsx:17–60 defers Three.js until near the viewport and pairs it with links. C/components/profile/AirTrend.jsx presents history. | Tiles depend on external availability. The globe requests at most 50 items. Its built chunk is 839.50 kB before gzip. Hardware rendering remains unverified. |
| Partial | C/pages/Ai.jsx:17–45, C/components/AiExplain.jsx:12–31 and C/lib/ai.js:5–25 support a one-shot question, run history, status retry and per-account status caching. | Quota display may age between calls. No document library, multi-turn case file, token streaming or evaluation UI. |

## API, security and persistence

| Area | Implemented evidence | Audit finding |
|---|---|---|
| HTTP | S/app.js:33–80 applies forwarded-address normalization, Helmet, credentialed origin allowlist, rate limiting, 100 KiB JSON, cookies and HPP. S/routes/index.js:14–25 mounts route families and CSRF. S/middleware/validate.js:2–9 parses into req.valid. S/utils/respond.js:1–3 and S/middleware/errorHandler.js:7–26 produce data/meta or error code, message and optional details. | Auth and neighborhood routes use controllers. Saved, reports, AI and admin often call services in inline handlers. Multiple async wrappers and hand-maintained client contracts can drift. No versioned OpenAPI or generated contract checks found. |
| Identity | S/routes/auth.js:11–33, S/controllers/authController.js:11–50 and S/services/authService.js:18–78 implement register, password verification, throttling, lockouts and MFA challenge. S/services/passwordService.js:4–20 uses Argon2id. S/utils/cookies.js:4–19 scopes HttpOnly cookies. S/middleware/csrf.js:10–26 checks cookie and header. | The new public session read returns a null user only for absent credentials. With a session cookie it delegates to requireAuth. The original protected identity endpoint still rejects guests. Single-session logout clears cookies and revokes refresh. A copied access JWT can remain valid until expiry unless tokenVersion changes. |
| Sessions and MFA | S/services/tokenService.js:16–66 signs 15-minute access JWTs, five-minute challenges and rotates hashed seven-day refresh tokens with a single atomic claim and family reuse response. S/services/mfaService.js:22–83 implements encrypted enrollment, TOTP step checks and atomic recovery-code use. S/middleware/auth.js:8–19,43–48 rereads user, role, version and checks MFA assurance on admin access. | Refresh claim and successor creation span two writes. Enrollment, account purge (S/services/accountService.js:11–21) and privilege changes likewise lack a transaction across collections. Test partial failures before scaling out. |
| Authorization | S/routes/admin.js:14–34 requires role, enabled MFA and an MFA session. S/services/adminService.js:138–214 handles audits, user controls and roles. S/services/ownership.js:9–17 filters by userId and object ID with a uniform 404. S/routes/reports.js:12–23 separates the public capability from private operations. | Private endpoints need continuing cross-account regression coverage. An intentionally shared report includes its user-supplied title and weights. A person can put identifying text in the title. |
| Saved and reports | S/services/savedService.js:26–63,70–133 implements saved places, tags, CSV export and limited import, and saved comparisons. S/middleware/upload.js:8–27 limits files. S/services/reportBuilder.js:18–44 assembles scores, evidence and caveats. S/services/reportService.js:32–98 stores JSON snapshots, optional AI status and rotatable 192-bit links. S/routes/share.js:8–22 escapes Open Graph output. | CSV parsing splits on commas, so quoted commas and multiline cells are limited. Lists parse full report JSON. Evidence and quality are queried sequentially per locality. Sharing has no time limit until revocation. |
| Webhooks | S/middleware/webhookSignature.js:18–36 covers raw body HMAC, clock window, previous secret and unique replay receipt. S/routes/webhooks.js:16–37 accepts only bounded existing-locality requests. | A receipt can persist before enqueue succeeds. With on-demand ingestion disabled the endpoint can accept an event but enqueue nothing. No durable scheduler is supplied. |

### MongoDB access patterns

* **Identity and ownership.** S/models/User.js:4–24 declares unique email and hidden password/MFA fields. RefreshSession.js:7–14 has unique token hashes and TTL. RecoveryCode.js:8 and SavedLocation.js:9 use compound uniqueness. Report.js:5–21 indexes userId and a sparse unique share token. AIRun.js:5–21 indexes user plus descending creation time. AuditLog.js:4–10 indexes user and action individually. Verify sorted report, saved and audit queries with explain before adding compound indexes.
* **Localities.** S/models/Neighborhood.js:5–16 has unique slug, search key and separate latitude and longitude indexes. Poi.js:16–17 uses locality/reference uniqueness and locality/type/distance ordering. Metric.js:6–23 holds current values, scope, confidence and timestamps with a unique locality/key pair. HistoricalMetric.js:15 adds period and observation time. There is no GeoJSON point or spherical index.
* **Performance.** S/services/neighborhoodService.js:47–71 uses escaped word-prefix matching, fetches up to 500 documents, batches metrics, scores and sorts in memory, then paginates. Totals and ranking can omit later matches. Facets scan every locality. S/services/adminService.js:31–32 reads all localities and metrics before filtering. These are source-level scaling risks. No capacity or load measurements were made.

## Data and decision intelligence

* **Implemented.** S/scoring/engine.js:16–28,63–95,111–192 and shared/index.js:3–53 define scoring version 1.0.0, ten categories, count, distance, air and rank rules, 0–5 priorities, coverage, explanations, missing categories and comparisons up to four areas. Missing data is excluded from weighted means. Leaders require a five-point spread. The overall coverage fraction represents active category weight with evidence. It does not quantify sampling error. Stale data can still contribute.
* **Partial.** S/ingestion/pipeline.js:18–103 normalizes provider outcomes and purges demo rows when source-backed ingestion succeeds. Adapters in S/ingestion/adapters include Nominatim geocoding, Overpass amenities (overpass.js:59–81), OpenAQ stations and monthly history (openaq.js:37–67), CPCB via OGD (cpcb.js:15–31) and mapped crime tables (ncrb.js:14–37). S/services/neighborhoodService.js:106–141 exposes history and quality flags. POI persistence caps at 1,500, with a smaller client display limit. Demo purge and replacement are separate writes. The air path labels metrics live even when adapters reuse cached responses.
* **Inactive or absent.** S/ingestion/config/crimeResources.json:3 has an empty resources array. Real crime tables require verified mappings. Utilities, power and connectivity explicitly lack sources (S/scoring/engine.js:85–91). No listings, verified transactions, valuation model, travel-time network or learned recommendation model was found. This implementation assesses locality evidence. It cannot substantiate property prices or investment returns.
* **Partial.** S/services/cacheService.js:5–13 stores JSON by hashed provider descriptor and checks expiry before serving. ProviderCache.js:6–12 and WebhookReceipt.js:5–6 use unique keys and TTL. The queue at S/ingestion/pipeline.js:121–140 deduplicates active IDs within one process and runs two jobs concurrently. No persistent leases, backlog bound, distributed lock, dead-letter handling or shared rate-limit store was found.

## AI execution and assurance

1. S/routes/ai.js:12–26 validates agent inputs and protects runs. S/ai/service.js:18–39 retrieves metrics, scores and comparison context. Research and comparison each invoke one provider call through the same executor. The report hook at line 42 can reread current metrics through S/ai/agents.js:69–72, so an ingestion between report creation and generation can change the narrative evidence.
2. S/ai/evidence.js:9–35 builds numbered JSON evidence with scores, source labels and scope. S/ai/agents.js:15–37,65–98 contains task strings, JSON examples, validation, quota counting and persistence. The prompt separates evidence and instructions. Untrusted text can still influence answers. The quota check and run insert are separate operations.
3. S/ai/agents.js:41–48 drops unknown evidence IDs and findings without surviving references. It cannot check entailment or numbers. Paragraphs and uncertainty text have no enforced evidence links. The report hook saves paragraphs and uncertainties only. AIRun stores user questions, output, used evidence, latency and usage. There is no full evidence snapshot, prompt registry, cost ledger or retrieval evaluation.
4. S/ai/providers/index.js:10–81 contains Anthropic, OpenAI, Gemini, none and a test-only mock. S/config/outbound.js:5–11 and S/utils/safeFetch.js:40–79,100 onward restrict hosts, DNS, redirects, time and response size. Adapters specify 60-second timeouts and one retry. C/lib/api.js:5 sets a 15-second default and C/lib/endpoints.js:40 onward overrides long calls. A retry can exceed the client budget. No fallback chain, circuit breaker, embedding model, vector index or autonomous agent plan was found. Provider behavior was tested with fixtures only.

## Operations and test architecture

S/middleware/requestLog.js:5–18 assigns request IDs, masks capability paths and records timing. S/config/logger.js:4–16 uses Pino redaction. S/services/auditService.js:5–16 stores truncated IP prefixes and a bounded user agent. Audit write failures are logged. Successful requests are debug-level, so production info logging omits them. No trace exporter, service metrics, alert rules or retention schedule for questions and audit events was found.

S/server.js:7–35 retries MongoDB on startup, permits degraded development and closes connections on shutdown. S/routes/index.js:15 implements liveness only. Dockerfile:3–27 builds a non-root single-origin image with pruned dependencies. Compose binds development and ephemeral test MongoDB separately. render.yaml:1–20 and client/vercel.json describe a split alternative. Cross-site cookies, CORS and CSP need environment-specific validation. Azure deployment is manual and gated by reusable CI. No deployment was attempted.

Server tests use node:test, a loopback MongoDB and generated database names in server/tests/helpers.js:5–44. Client tests combine jsdom, Testing Library, mocked endpoints, and actual Axios interceptors with a substituted transport in C/lib/api.test.jsx. tests/e2e/local.mjs:6–27 uses isolated fixtures with the built SPA and real Chrome. See [verification](phase03-report.md) for measured gaps and [the proposal](phase03-roadmap.md) for priorities.
