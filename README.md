# HomeIntel

Neighborhood intelligence for people deciding where to live in India. HomeIntel brings together amenities (OpenStreetMap), air quality (CPCB, OpenAQ) and public safety records (NCRB via data.gov.in). It scores localities with **fixed, published rules**, lets you compare them and weight them by your own priorities, and shows **where every number came from and what area it covers**.

AI is optional. It explains and summarises stored evidence, with citations that are checked, and it never decides scores, permissions or data.

![Private document research and nearby recommendations using synthetic examples](docs/research.png)

## Architecture at a glance

```mermaid
flowchart LR
  UI[React + Leaflet] --> API[Express API]
  API --> Score[Weighted scoring and geographic search]
  Score --> DB[(MongoDB)]
  API --> PDF[Bounded PDF text worker]
  PDF --> Library[Owner-scoped documents]
  API --> Library
  Library --> DB
  Library --> Queue[Redis and BullMQ]
  Queue --> Index[Chunk and embed]
  Index --> DB
  API --> Search[BM25 and concept vectors]
  Search --> DB
  Search --> Verify[Support check and exact excerpts]
  Verify -. explicit opt-in .-> Provider[Provider selects excerpts]
  Provider --> Check[Verify IDs and quotes]
  Check --> UI
  Verify --> UI
```

**Technology stack** — Node.js, Express, Zod, Mongoose, MongoDB geospatial indexes, Redis, BullMQ, unpdf, React, Vite, Tailwind CSS, Leaflet, Vitest and Puppeteer.

## Features

| Area | What works |
|---|---|
| Home | Live search, highest-scoring specimen, an interactive 3D coverage globe of every locality (lazy-loaded, keyboard-accessible markers, list alternative), method, labels, FAQ |
| Search & explore | Prefix search, city filter, sort, pagination, list ↔ map sync, compare tray, OpenStreetMap lookup to add any Indian locality (signed in) |
| Profiles | Contour score, category ledger with rule-level explanations, amenity map plus a list alternative, PM2.5 trend (chart, table and text summary), evidence table, sources and licences, data-quality notes, ingestion progress |
| Scoring | Deterministic engine (`server/src/scoring/engine.js`, v1.0.0): coverage, confidence, freshness, missing categories reported and never estimated |
| Compare | 2–4 localities, category leaders, trade-offs, temporary re-weighting, saved comparisons, shareable URL, dedicated mobile layout |
| Personalize | Presets and 0–5 sliders, live server-ranked preview, saved per user and applied everywhere |
| Saved | Notes, tags, tag filter, CSV export (formula-safe), secure CSV shortlist import |
| Reports | Immutable snapshots (strengths, concerns, caveats, evidence, sources), print or PDF, revocable share links with Open Graph preview, optional AI narrative |
| AI | Research, comparison and report agents; provider abstraction (Anthropic, OpenAI, Gemini or none); grounded evidence packs; citation verification; per-user quota; fully usable without AI |
| Admin console | Overview, data health (per-locality source status, refresh one or all stale, ingestion run log), data-quality queue, security events (audit log), user controls (unlock, sign out everywhere, admin role). Requires the admin role, two-factor on, and a session signed in with the code. Shows counts only, never users' notes, reports or questions |
| Accounts | Argon2id, HttpOnly cookie sessions, rotating refresh tokens with reuse detection, CSRF, TOTP two-factor sign-in with recovery codes, change password, sign out everywhere, account deletion |
| Quality of experience | Light and dark themes (separately designed), keyboard shortcuts (`?`), skip link, route announcer, back-to-top, consent banner, toasts, skeletons, empty, error, stale and partial states |

## Quick start

```bash
test -f .env || cp .env.example .env
npm ci
docker compose up -d --wait mongo redis   # loopback MongoDB 27018 and Redis 6380
npm run seed:localities
npm run seed:demo                    # synthetic metrics, amenities and history
npm run dev                          # API http://localhost:5000, web http://localhost:5173
```

Use Node 24.15+ in the 24.x line (tested with 24.19.0). The full toolchain also
supports Node 22.22.2+ in the 22.x line. See `engines.node` in the root manifest.

Run commands from the repository root. On Windows PowerShell use `npm.cmd` and copy
`.env.example` to `.env` only on first setup. The server reads the root file even
when npm starts it in `server/`. Existing environment variables take priority.
Stop the dev processes with Ctrl+C and run `docker compose stop mongo redis` to retain both volumes.

The API starts the BullMQ worker. Redis uses append-only persistence. The default
`REDIS_URL` is `redis://127.0.0.1:6380`. Set `PUBLIC_CACHE_TTL_SECONDS=0` to disable
public amenity and history caching. The default is 120 seconds. First startup builds
indexes and derives search and GeoJSON fields from existing data. Check
`/api/health/ready` for both dependencies. See [Phase 04 measurements](docs/phase04-report.md).

See the [Phase 03 verification record](docs/phase03-report.md), [dependency decisions](docs/phase03-security.md),
[current architecture](docs/phase03-architecture.md) and [proposed roadmap](docs/phase03-roadmap.md).

### Private document research

Sign in and open **Research**. Select a locality and add permitted plain text or a text PDF with a title, publisher, license and publication date. The API worker indexes it using local Redis and MongoDB. When it shows **ready**, ask a question and expand a citation to see its provenance. For a synthetic example, keep **Synthetic example** checked, enter “The pharmacy opens on Sunday in this fictional example.” and search for “weekend chemist”.

Local retrieval works with `AI_PROVIDER=none`. Selecting a provider explicitly sends the question and eligible excerpts for selection. Shared reports stay separate from private documents. **Recommend nearby** uses your saved priorities and the selected radius. See [Phase 05 results and API](docs/phase05-report.md).

### API examples

With the local API running, try these public reads.

```bash
curl http://localhost:5000/api/health/ready
curl "http://localhost:5000/api/neighborhoods/nearby?lat=18.51&lng=73.81&radiusM=10000&limit=5"
```

For authenticated requests use the same-origin session cookie and CSRF header handled by the app client. Send this JSON to `POST /api/ai/analyze` after indexing the example above. Replace the slug with your selected locality.

```json
{
  "agent": "research",
  "neighborhoodIds": ["kothrud-pune"],
  "question": "weekend chemist",
  "documents": { "mode": "hybrid", "useProvider": false }
}
```

`POST /api/ai/documents/pdf` accepts multipart fields `file`, `neighborhoodId`, `title`, `source`, `license`, `publishedAt` (UTC ISO timestamp) and `synthetic` (true or false). Poll `GET /api/ai/documents/:id` until ready. The server checks the extension, MIME, PDF header and end marker before parsing. Two concurrent worker slots each have a six-second deadline and a V8 heap limit. Only text, provenance and a SHA-256 file digest enter the library. Citation offsets refer to normalized text.

### Retrieval benchmark

Run `npm run evaluate:rag` with the test services up. The unchanged v1 synthetic corpus has 35 documents, 50 answerable queries and eight negative controls. Five passes give 290 timed searches per method after warm-up, one at a time. Relevance uses one pass. Latency excludes answer selection and HTTP.

| Method | Recall@5 | MRR@10 | nDCG@10 | p50 / p95 ms | Relevant citations | Answer coverage | Negative abstentions |
|---|---:|---:|---:|---:|---:|---:|---:|
| BM25 | .60 | .62 | .6029 | 3.39 / 4.66 | 19/20 | 20/50 | 8/8 |
| Concept cosine | .86 | .83 | .8308 | 3.32 / 4.73 | 28/30 | 28/50 | 8/8 |
| Hybrid (default) | .97 | .96 | .9559 | 3.45 / 4.92 | 30/32 | 30/50 | 8/8 |
| Hybrid with support reranking | .97 | .96 | .9559 | 3.46 / 4.81 | 30/32 | 30/50 | 8/8 |

Compared with [Phase 05](docs/phase05-report.md), hybrid ranking quality held steady while measured p95 increased from 3.48 to 4.92 ms. These were separate runs, so the cause of the timing difference is uncertain.

All citations matched stored text and revisions. Two hybrid citations came from documents outside the relevant set. Moving the answer support check earlier to rerank the top ten added no measurable relevance gain. Hybrid still missed some evidence for immunisation and safety services. Its conservative answer filter abstained on 20 supported questions. These local timings and labels do not predict accuracy on a real property inventory.

### Security and limitations

- Authentication, CSRF checks and request limits precede PDF processing. Ownership filters apply before scoring and statistics. Private answers use no-store responses. Deleting a source revokes associated answers.
- PDF limits are 2 MiB, 20 pages and 24,000 characters. Scans need external OCR. Encrypted PDFs are unsupported. Worker threads limit CPU time and JS heap but share the server process. Use OS-level isolation for hostile public upload workloads.
- Retrieval scans a small personal library of up to 100 documents. Concept vectors use a fixed vocabulary. No pretrained neural weights are bundled. Match strength describes term overlap, never a probability of truth. Exact quotations can still be misleading.
- Local research returns extracts. Optional adapters can select excerpts or write separate metric narratives. Provider tests use fixtures. Live model quality remains unverified.

### Verification record

The local Phase 06 quality run passed 161 server tests and 57 client tests. All 21 Chrome checks passed, including a synthetic PDF upload and reopening private answer history at 375 px. Line coverage reached 95.37% on the server and 66.80% on the client with the existing gates. Both production and full npm audits reported zero known vulnerabilities. The Redis integration test disconnects its own client, waits for automatic reconnection, verifies readiness and reads a newly cached value. Docker verification used an isolated database and queue namespace.

### Portfolio notes

**Resume bullets**

- Built a private document pipeline with bounded PDF extraction, BullMQ indexing, versioned MongoDB evidence and source-linked answers.
- Evaluated four retrieval strategies on 58 synthetic queries, improving Recall@5 from 0.60 for BM25 to 0.97 with reciprocal rank fusion.

**Interview discussion**

- Explain why filtering by owner before BM25 also protects corpus statistics, and how a single MongoDB update publishes complete indexes.
- Walk through the difference between exact citation validity (32/32), labeled relevance (30/32) and answer coverage (30/50).
- Describe the trade-off between cached public data and uncached private answers, and how readiness probes handle a Redis disconnect.

### Local testing

Start temporary MongoDB (27019) and Redis (6381) with `docker compose -f docker-compose.test.yml up -d --wait`.
Use an ignored root `.env.test` with the following settings for local tests. Adjust the Chrome path as needed.

```dotenv
NODE_ENV=test
REQUIRE_DB=1
TEST_MONGODB_URI=mongodb://127.0.0.1:27019
MONGODB_URI=mongodb://127.0.0.1:27019/homeintel_test_e2e
API_HOST=127.0.0.1
PORT=5001
SERVE_CLIENT=1
CLIENT_ORIGINS=http://127.0.0.1:5001
PUBLIC_APP_URL=http://127.0.0.1:5001
BASE_URL=http://127.0.0.1:5001
CHROME_PATH=C:/Program Files/Google/Chrome/Application/chrome.exe
AI_PROVIDER=none
ONDEMAND_INGESTION=0
```

Run `npm test`, then `npm run build` and `npm run test:e2e:local`. The last command
starts the built app on 127.0.0.1:5001, seeds a fresh test database on port 27019,
runs Chrome and closes the test API. Run `npm run benchmark -- 1000` for the
isolated synthetic performance suite with MongoDB execution plans.
It reads CHROME_PATH from the shell or .env.test. Leave the separate development server running.

For manual browser testing, use a clean shell without database overrides instead.

```bash
node --env-file=.env.test scripts/seed.js localities
node --env-file=.env.test scripts/seed.js demo
node --env-file=.env.test server/src/server.js
# In a second terminal
npm run test:e2e
```

Stop the test API with Ctrl+C. Running `docker compose -f docker-compose.test.yml stop`
clears the test database's in-memory storage. Seed it again after restarting.

**Admin access:** there are no default accounts. Create the first admin with `npm run admin -- create --email you@example.com --name "Your Name"`, scan the printed QR code with an authenticator app, then sign in and open **Admin** in the header.

Without network access or API keys, `seed:all` falls back to **demo data**. It is synthetic and labelled "Demo data" everywhere, so the whole product can be tried offline. Once a live provider succeeds for a locality, its demo data is removed; demo and real values are never mixed.

### Real data

| Source | Needs | Command |
|---|---|---|
| OpenStreetMap amenities (Overpass) | network only | `npm run seed:osm` |
| Air quality (OpenAQ v3 + CPCB on data.gov.in) | `OPENAQ_API_KEY`, `DATA_GOV_IN_API_KEY` | `npm run seed:air-quality` |
| NCRB crime (data.gov.in) | `DATA_GOV_IN_API_KEY` + a verified mapping | `npm run inspect:ogd -- <resourceId>`, edit `server/src/ingestion/config/crimeResources.json`, then `npm run seed:crime` |
| Precise locality centres (Nominatim) | network | `npm run seed:localities -- --geocode` |

All of these accept `-- --slug <slug>` and are idempotent.

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | API (watch) + Vite dev server |
| `npm test` | Server (`node:test`) + client (Vitest) tests; `REQUIRE_DB=1` fails if MongoDB is missing |
| `npm run build` | Production client build (no source maps) |
| `npm start` | Production API (`SERVE_CLIENT=1` to also serve the SPA) |
| `npm run seed:<localities\|demo\|osm\|air-quality\|crime\|all>` | Data CLI |
| `npm run inspect:ogd -- <id>` | Print a data.gov.in resource schema before mapping it |
| `npm run webhook:refresh -- <api-url> '<json>'` | Send a signed refresh webhook |
| `npm run admin -- create --email E --name N` | Create an admin (prompts for a password; two-factor is enrolled immediately and its QR code printed). Also `promote`, `demote`, `list` |
| `npm run check:syntax` | Node syntax and local workflow YAML checks |
| `npm run lint` | ESLint including hooks, promises and test scripts |
| `npm run coverage` | Both suites with coverage thresholds and required MongoDB |
| `npm run audit:prod` / `npm run audit:deps` | Production / full audits, fail on high or critical |
| `npm run evaluate:rag` | Compare ranked document retrieval and citation quality using isolated synthetic fixtures |
| `npm run quality` | Syntax, lint, coverage, build and both online npm audits |
| `npm run test:e2e:local` | Chrome smoke suite against the built app and isolated test database |

## Environment

Every variable is documented in [.env.example](.env.example). The server validates them at startup and refuses to run in production without strong secrets or with non-https origins. API keys are server-side only; nothing secret is ever exposed through `VITE_*`.

## Repository layout

```
client/   React 18 · Vite 8 · Tailwind 4 · React Router 7 (data router, lazy routes) · Leaflet · Recharts
server/   Express · Mongoose · Zod   routes → validators → controllers → services → models
          scoring/    pure deterministic engine
          ingestion/  adapters (overpass, nominatim, openaq, ogd, cpcb, ncrb) → normalize → pipeline
          rag/        PDF extraction, document revisions, indexing, retrieval and answer checks
          ai/         providers · evidence · agents (read-only over scores)
shared/   categories, weights, presets, labels (used by both sides)
scripts/  data CLI, OGD inspector, webhook signer
```

## Deployment (summary)

- **Azure Container Apps (current):** `powershell -ExecutionPolicy Bypass -File scripts/azure-deploy.ps1 -EnvFile .env.azure` builds the image, pushes it to Azure Container Registry, stores secrets as Container Apps secrets and waits for `/api/health`. Copy the keys you need from `.env.example` into a git-ignored `.env.azure` first.
- **Recommended:** Vercel (client) + Render (API) + MongoDB Atlas. Vercel rewrites `/api/*` and `/share/*` to the API, so cookies stay first-party (`SameSite=Lax`) and the CSP can use `connect-src 'self'`.
- **Single service:** `SERVE_CLIENT=1` (Render or the included `Dockerfile`) serves the API and SPA from one origin with a strict CSP.
- CI (`.github/workflows/ci.yml`) runs integration tests against MongoDB 7 and Redis, builds, checks that no source maps are shipped, and audits dependencies.

## Licences and attribution

Map data and amenities © OpenStreetMap contributors (ODbL 1.0). Government datasets are used under the Government Open Data License – India. OpenAQ data is subject to each originating provider's terms. Attribution is shown in the app footer, on every profile's Sources section, and in every report.
