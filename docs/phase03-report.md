# Phase 03 · Local verification record

23 December 2026 · **PASS** for the local quality gate, **WARNING** for production readiness. All work is in the original HomeIntel directory. No repository operations changed HEAD, the index, branches, remotes or the outer repository. No remote automation ran. No new AI, retrieval or infrastructure product features were implemented.

## Results

| Verification | Status | Evidence |
|---|---|---|
| Starting checkpoint | PASS | Git root `C:\Users\zohaib khan\Downloads\homeintel-code\homeintel`, main, HEAD `e9126ca6026a7ec12910a46945fcbddef23550e8`. Node 24.19.0, npm 11.17.0. All 12 Phase 02 edits inspected. |
| Locked install | PASS | Windows `npm ci --no-fund` added 614 packages and audited 618 in 18 s. The ignored .phase03/locked directory contained only byte-identical workspace manifests and lock before installation, avoiding an open Vite native file on Windows. No source clone. Root `npm ls --all` exited 0. Docker separately performed npm ci and built from source. |
| Full and production audits | PASS | Full critical/high/moderate/low/info went from 4/10/2/0/0 to 0/0/0/0/0. Production went from 3/7/2/0/0 to 0/0/0/0/0. Both `npm audit --json` and `npm audit --omit=dev --json` reran. [All 34 advisories, dependency paths, patched versions and compatibility decisions](phase03-security.md). |
| Static analysis | PASS | `npm run lint` checked 195 JS, JSX and MJS files, zero errors and warnings. `npm run check:syntax` passed Node syntax checks and both workflow checks. |
| Server | PASS | `npm test` ran 142/142, 30 suites, zero failures, skips, cancellations or todo, 8.103 s. Required local MongoDB. |
| Client | PASS | The same command ran 56/56 tests across four files in 11.35 s. No skips. 198 combined, up from 184. Timings are runner output, excluding npm orchestration. |
| Coverage and build | PASS | `npm run quality` exited 0, including both full suites under coverage, Vite 8.4.5 production build (668 ms) and both high-severity audit gates. No .map files under client/dist. |
| Chrome E2E | PASS | `npm run test:e2e:local` passed 16/16 at 1280×900, including the original 13. The harness seeded 16 synthetic localities and closed the loopback test API. |
| Authentication and authorization | PASS | TOTP setup, single-use recovery, step-up, session rotation, protected API and report boundaries exercised. See details below. |
| Development | PASS | Existing localhost:5173 and fresh Vite 8.4.5 at 127.0.0.1:5174 served Explore through the development API. At 390×844 both showed Kothrud and Leaflet markers, zero horizontal overflow and zero page errors. The temporary server was closed. |
| Database isolation | PASS | Development 127.0.0.1:27018 has a volume. Tests use 127.0.0.1:27019 with tmpfs. Read-only checks after testing showed only homeintel on development and homeintel_test_e2e on test among HomeIntel databases. No pre-existing databases or volumes removed. The previously stopped test container was started and left healthy. |
| Docker | PASS | Both Compose configs validated. Docker 29.2.1 and Compose 5.0.2. Local untagged image `sha256:2dee10491db4608898bee02e7bc86338afc86418b13ab9cdb314b56fb68f6708`. Node 22.24.0, UID 1000. Production-mode createApp with throwaway keys inside the image returned SPA 200, health 200, anonymous me 401 and seeded search 200. This was an in-container harness, not a deployment. |
| Git and secrets | PASS | `git diff --check` and `git diff --cached --check` clean. No staged files. Both local environment files retained identical hashes and remain ignored. Only .env.example is tracked among root env files. No local keys were copied into the checkpoint. |
| Runtime caveats | WARNING | Drei 9 still installs deprecated three-mesh-bvh 0.7.8. Earlier running dev processes were preserved. Restart the original dev command to ensure that its Vite process has loaded the new native packages. Only loopback was used. |
| Live integrations | NOT TESTED | External model calls and live data ingestion, real crime mappings, GPU globe rendering, paid provider budgets, external deployment, remote Actions, broad accessibility compliance and load capacity. |

## Evidence and recovery

The ignored `.phase03/` holds `phase02.tar` (215 pre-edit tracked files), `phase02.patch` (the original unstaged diff, reverse-check passed before edits), `head.txt`, `status.txt`, `versions.txt` and local verification artifacts. The patch is relative to the recorded HEAD. To recover an individual file, inspect the archive with `tar -tf .phase03/phase02.tar` and compare the member to the current file before restoring. The archive already includes Phase 02. Do not apply the patch on top of it.

Useful evidence files are `before.json`, `before-prod.json`, `after.json`, `after-prod.json`, `locked.log`, `mongoose2.log`, `zod.log`, `client-patch.log`, `baseline.log`, `final.log`, `quality.log`, `docker.log` and `e2e.log`. The first sandboxed server attempt was denied loopback access. Its stalled test process was stopped. The recorded passes are separate successful runs with MongoDB required. The initial npm registry request was also blocked and rerun with network access.

## Coverage and regression decisions

Monocart runs node:test with V8 on the server. Vitest uses its matching V8 provider. Both publish Istanbul JSON summaries and LCOV under each workspace's coverage directory. Values below use executable lines from the JSON summary, excluding test code. The server scope covers all 83 server/src JavaScript files. The client covers 74 application files under client/src. Shared code, CLIs and browser runs are outside these denominators.

| Measurement | Statements | Branches | Functions | Lines |
|---|---:|---:|---:|---:|
| Server first 135 tests | 92.85% | 76.91% | 92.43% | 95.55% |
| Server final | 92.96% (2604/2801) | 77.33% (1109/1434) | 92.44% (612/662) | 95.65% (2045/2138) |
| Server floor | 91% | 75% | 91% | 94% |
| Client first 49 tests | 55.46% | 52.65% | 51.57% | 62.83% |
| Client final | 58.33% (1267/2172) | 55.10% (863/1566) | 53.44% (458/857) | 66.46% (886/1333) |
| Client floor | 55% | 52% | 51% | 62% |

These are same-phase instrumented measurements. The first run followed dependency and bootstrap changes. Phase 02 supplied test counts only. Floors preserve approximately the first measured baseline with modest headroom for coverage variation. The server gate requires the database even without a local env file.

* Seven server tests cover guest privacy, refresh-only CSRF and rotation, ambiguous MFA factors, inherited metric names and zero priorities, ownership after re-sharing, oversized AI output, and rejected database targets.
* Seven client tests cover StrictMode, concurrent 401 recovery, invalid CSRF and credential retry limits, failed rotation, account-specific AI quotas, revoked public reports and transient AI-status failure. Actual Axios interceptors now have 97.05% line coverage in client/src/lib/api.js, previously 0%.
* Browser checks cover registration, credential storage, real TOTP enrollment and sign-in, keyboard search, score alternatives, save, comparison, report creation and anonymous sharing, logout and runtime errors. Added checks count guest requests, exercise access-cookie expiry and require real Leaflet markers. Failure screenshots are disabled to avoid capturing MFA material.
* Remaining weak spots include server startup (0% lines), real HTTPS transport paths in safeFetch (71.42% module lines), auth controller branches (62.50%), MfaPanel (51.42% lines), WeightSliders (16.66%), the 3D globe (7.40%), MapView, Reports, AiResult and several admin screens (0% unit lines). Browser smoke coverage is complementary. Next target failure, cancellation and accessibility paths.

## Authentication, engineering and CI

The original nine 401s were reproduced across /register, /login and /saved on the development server. Each fresh navigation made two protected identity requests in React StrictMode, two CSRF reads and one failed refresh. The exact original Phase 02 network trace was unavailable. After the fix, each route made one GET /api/auth/session with a 200 response for a credential-free visitor, in both development and built probes. The protected /saved page redirected to login. Anonymous /api/auth/me and refresh still returned 401. The browser test confirmed that a missing access cookie with a valid refresh cookie caused one CSRF-protected rotation.

The client shares bootstrap and CSRF promises and limits retries to session error codes. AI status is scoped to the account. Compare waits for saved priorities and profile polling avoids five redundant initial reads. ESLint surfaced redundant bindings, unstable hook inputs, unsafe shared initialization and an evaluated log-mask test. The latter now imports the actual function. Deliberate ASCII filtering, a sequential test fixture and explicit fetch dependency keys have narrow documented exceptions. No global correctness rule was muted.

Local CI uses read-only permissions, no persisted checkout credentials, Node 24, locked install, healthy MongoDB 7 on 27019, required DB suites under coverage, seven-day LCOV/summary artifacts, lint, syntax, build, source-map check, Chrome and both npm audits. Azure OIDC write permission is scoped to the deploy job. Both workflow files passed YAML parsing and local structural checks in scripts/check-workflows.js. GitHub-hosted runner behavior and action resolution remain unverified. The local check is not a full GitHub Actions schema validator.

## Decision and next steps

The [current architecture and inventory](phase03-architecture.md) detail the service boundaries, database, AI, UX and deployment gaps. The [proposed roadmap](phase03-roadmap.md) estimates dependencies, effort, risks and acceptance criteria by capability. Recommend Phase 04 focus on reproducible benchmarks, contracts, provenance and identical report/AI evidence. Prioritize the 500-result ranking limit before larger datasets. Begin only after explicit approval.

## Final local inventory

The following is the complete worktree inventory relative to HEAD. M means tracked modification and ?? means new, unstaged file. The initial twelve changes are a subset. Ignored local artifacts include the recovery directory, Windows manifest-only install, dependency trees, client/dist, and both coverage directories. No source was staged.

58 tracked modifications and 10 new files.

```text
## main...origin/main
 M .dockerignore
 M .env.example
 M .github/workflows/azure-deploy.yml
 M .github/workflows/ci.yml
 M .gitignore
 M README.md
 M client/package.json
 M client/public/theme-init.js
 M client/src/components/CoverageGlobe.jsx
 M client/src/lib/ai.js
 M client/src/lib/api.js
 M client/src/lib/auth.jsx
 M client/src/lib/safeRedirect.js
 M client/src/lib/useResource.js
 M client/src/pages.test.jsx
 M client/src/pages/About.jsx
 M client/src/pages/Ai.jsx
 M client/src/pages/Compare.jsx
 M client/src/pages/Explore.jsx
 M client/src/pages/Home.jsx
 M client/src/pages/Neighborhood.jsx
 M client/src/pages/admin/DataHealth.jsx
 M client/src/router.jsx
 M client/src/router.test.jsx
 M client/src/test/utils.jsx
 M client/vitest.config.js
 M docker-compose.test.yml
 M docker-compose.yml
 M package-lock.json
 M package.json
 M server/package.json
 M server/src/ai/agents.js
 M server/src/ai/evidence.js
 M server/src/config/env.js
 M server/src/ingestion/adapters/nominatim.js
 M server/src/ingestion/adapters/ogd.js
 M server/src/ingestion/adapters/openaq.js
 M server/src/ingestion/adapters/overpass.js
 M server/src/middleware/auth.js
 M server/src/middleware/errorHandler.js
 M server/src/middleware/requestLog.js
 M server/src/routes/auth.js
 M server/src/routes/index.js
 M server/src/scoring/engine.js
 M server/src/server.js
 M server/src/services/neighborhoodService.js
 M server/src/services/passwordService.js
 M server/src/services/savedService.js
 M server/src/services/tokenService.js
 M server/tests/admin.test.js
 M server/tests/ai.test.js
 M server/tests/auth.test.js
 M server/tests/config.test.js
 M server/tests/hardening.test.js
 M server/tests/helpers.js
 M server/tests/saved-reports.test.js
 M server/tests/scoring.test.js
 M tests/e2e/smoke.e2e.mjs
?? client/src/lib/api.test.jsx
?? docs/phase03-architecture.md
?? docs/phase03-report.md
?? docs/phase03-roadmap.md
?? docs/phase03-security.md
?? eslint.config.js
?? scripts/check-workflows.js
?? server/mcr.config.js
?? server/tests/isolation.test.js
?? tests/e2e/local.mjs
```
