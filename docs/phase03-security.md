# Dependency remediation · 23 December 2026

The two registry snapshots are npm audit JSON, full and with --omit=dev. Counts group affected packages by their highest effective severity. A parent may inherit a finding. For example, Mongoose counted as critical via the driver. The 34 advisory records below retain individual severity. Production here means npm's dependency graph, including client packages, which differs from browser reachability.

| Scope | Critical | High | Moderate | Low / info | Total |
|---|---:|---:|---:|---:|---:|
| Full before | 4 | 10 | 2 | 0 | 16 |
| Full after | 0 | 0 | 0 | 0 | 0 |
| Production before | 3 | 7 | 2 | 0 | 12 |
| Production after | 0 | 0 | 0 | 0 | 0 |

## Installed paths and use

Append the package in column one to the path in column two. The selected versions are patched for the listed ranges. All transitive updates followed parent semver ranges. No overrides, forced audit fix or advisory exclusions were used.

| Package | Parent path | Relationship | Locked before → after | Application exposure |
|---|---|---|---|---|
| mongodb | server → mongoose | transitive | 6.20.0 → 7.9.1 | DB access on every persisted path. Local connections use explicit hosts. Production SRV is configurable. No OIDC callback or per-operation timeout option found. |
| mongoose | server | direct | 8.24.5 → 9.13.6 | Queries, updates, hidden fields and hydration are active. Global sanitizeFilter, strict request schemas and server-selected projections reduce exposure. No dynamic discriminators or virtual paths found. |
| multer | server | direct | 2.4.0 → 2.5.0 | Shortlist CSV import uses memory storage, one file, 64 KiB and a synchronous filter. |
| zod | root → puppeteer-core → chromium-bidi (dev) | transitive | 4.6.5 → 4.6.7 | Browser automation protocol schemas now deduplicate to the patched root. |
| zod | server | direct | 3.25.76 → 4.6.7 | Request, environment and provider validation including bounded arrays. JSON limit is 100 KiB, provider responses can be larger. |
| body-parser | server → express | transitive | 1.20.8 → 1.20.9 | express.json accepts compressed requests. Body size alone does not address trailing compressed bytes. |
| qs | server → express (also via body-parser) | transitive | 6.16.0 → 6.16.3 | Express query parsing. No application comma-array serialization found. |
| ip-address | server → mongoose → mongodb → socks (optional peer) | transitive | 10.7.3 → removed | No proxy configured by the app. Driver upgrade removed this locked path. |
| axios | client | direct | 1.20.0 → 1.23.0 | Browser API client uses credentials and abort signals. No explicit fetch adapter selection. |
| follow-redirects | client → axios | transitive | 1.16.1 → 1.16.3 | Node adapter dependency. The SPA runs in browsers and server egress uses native HTTPS. |
| react-router | client | direct | 7.18.4 → 7.18.8 | Lazy browser routes and memory router tests. No SSR manifest or turbo-stream application endpoint. |
| cross-spawn | client → @react-three/drei → cross-env | transitive | 7.0.6 → 7.1.2 | Installed in production tree. No application command construction using this library. Also relevant for local Windows tooling. |
| es-toolkit | client → recharts | transitive | 1.52.0 → 1.54.0 | Chart helpers used. No user-authored compatibility templates. |
| vite | client (dev) | direct | 8.3.4 → 8.4.5 | Local dev HTTP server and build tool. Keep loopback binding. Restart any earlier Vite process to load the patched runtime. |
| parse5 | client → jsdom (dev) | transitive | 8.0.1 → 8.1.1 | DOM fixture parsing during tests. |
| undici | client → jsdom (dev) | transitive | 8.11.2 → 8.14.1 | Test environment HTTP implementation. No production imports of this npm package. |
| ws | root → puppeteer-core (dev) | transitive | 8.22.0 → 8.23.4 | Chrome debugging transport for local browser tests. No deployed application WebSocket server. |

## Compatibility and decisions

* The user approved both major migrations. Mongoose 8.24.15 still required MongoDB ~6.20.0. A driver override would leave its supported range. [Mongoose 9](https://mongoosejs.com/docs/migrating_to_9.html) requires Node 20.19 or newer. There are no callback pre-hooks to port. The atomic refresh claim now uses returnDocument after. The server keeps strictQuery and sanitizeFilter. No data migration. Mongoose, Multer and Express transitives passed 135/135 server tests.
* [Zod 4](https://zod.dev/v4/changelog) replaces the IP check with explicit IPv4/IPv6 schemas. Nominatim, OGD and Overpass now give records an explicit string key. The issues envelope, strict bodies and schema defaults were exercised by a separate 135/135 run. No 3.x version cleared the advisory.
* Browser changes remain on Axios 1, Router 7, React 18 and Vite 8. Matched Vitest and V8 coverage at 5.0.3. Browser/tooling patches passed 49/49 client tests. The root Node range reflects the intersection for jsdom, Vitest and tooling. Prefer Node 24.19 as tested.
* ESLint 10 uses React X and Hooks with the built-in JS parser. Two c8 evaluations (12.0.0 and 10.1.3) brought in four effective moderate findings each via test-exclude, glob and minimatch. Glob pattern handling [GHSA-qxr8-q827-836c](https://github.com/advisories/GHSA-qxr8-q827-836c) or cancellation [GHSA-3g3m-2fjr-6pw4](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4), plus [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) and [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4), concerned local coverage matching. Replaced that tooling with Monocart 3.3.2. No c8 remains.
* **WARNING** Drei 9.122.0 requires three-mesh-bvh ^0.7.8. The installed 0.7.8 deprecation suggests 0.8.0, beyond that range. Current Drei requires React 19 and Fiber 9. HomeIntel uses Html, OrbitControls and useTexture in client/src/components/ui/3d-globe.jsx:12, with no direct BVH use. Keep the compatible stack until a supported update or separately approved rendering migration with hardware WebGL tests. This warning has no remaining npm advisory.
* **PASS** No open npm findings in either final snapshot. Scope excludes the base OS, browser, Node built-ins, private dependencies outside this lock and future disclosures. Actual registry responses remain in the ignored local checkpoint.

## Advisory register

| Package | Advisory | Severity | Affected range from npm | Concern |
|---|---|---|---|---|
| mongodb | [GHSA-qmhq-mh7j-xr7c](https://github.com/advisories/GHSA-qmhq-mh7j-xr7c) | critical | `>=3.3.3 <7.8.0` | SRV host validation |
| mongodb | [GHSA-77w5-j825-v4qm](https://github.com/advisories/GHSA-77w5-j825-v4qm) | high | `>=6.11.0 <6.22.0` | timeout reply isolation |
| mongodb | [GHSA-c5cf-gf4q-92vj](https://github.com/advisories/GHSA-c5cf-gf4q-92vj) | moderate | `>=6.7.0 <7.9.0` | OIDC environment handling |
| mongoose | [GHSA-gg4r-jv3p-qx3c](https://github.com/advisories/GHSA-gg4r-jv3p-qx3c) | high | `>=8.0.0 <8.24.7` | connection filter sanitization |
| mongoose | [GHSA-wr5m-5jph-8m96](https://github.com/advisories/GHSA-wr5m-5jph-8m96) | moderate | `>=8.0.0 <8.24.7` | discriminator casting |
| mongoose | [GHSA-8332-j7wj-wjw4](https://github.com/advisories/GHSA-8332-j7wj-wjw4) | high | `>=8.0.0 <8.24.7` | inherited property traversal |
| mongoose | [GHSA-6972-9mcm-vhwj](https://github.com/advisories/GHSA-6972-9mcm-vhwj) | moderate | `>=8.0.0 <8.24.7` | virtual property pollution |
| mongoose | [GHSA-25v4-hrwm-qj9f](https://github.com/advisories/GHSA-25v4-hrwm-qj9f) | moderate | `>=8.0.0 <8.24.10` | internal query operator handling |
| mongoose | [GHSA-xfcm-rmv3-crmq](https://github.com/advisories/GHSA-xfcm-rmv3-crmq) | high | `>=8.5.0 <8.24.10` | hidden projection fields |
| mongoose | [GHSA-5554-xpxf-j3jr](https://github.com/advisories/GHSA-5554-xpxf-j3jr) | moderate | `>=8.0.0-rc0 <8.24.10` | projection expressions |
| multer | [GHSA-q7qp-rjg7-q26m](https://github.com/advisories/GHSA-q7qp-rjg7-q26m) | high | `>=2.0.0 <2.5.0` | pending filter teardown |
| zod | [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) | high | `<4.6.6` | large constrained collections |
| body-parser | [GHSA-27r3-jxmh-p828](https://github.com/advisories/GHSA-27r3-jxmh-p828) | high | `<1.20.9` | compressed payload exhaustion |
| qs | [GHSA-6pq8-jhm2-2vcw](https://github.com/advisories/GHSA-6pq8-jhm2-2vcw) | moderate | `>=6.7.0 <=6.16.0` | comma array serialization |
| ip-address | [GHSA-rxp7-6hxx-x8q5](https://github.com/advisories/GHSA-rxp7-6hxx-x8q5) | moderate | `<=10.7.3` | IPv6 zone parsing |
| axios | [GHSA-6746-99mh-37fc](https://github.com/advisories/GHSA-6746-99mh-37fc) | high | `>=1.7.6 <1.21.0` | signal cleanup |
| follow-redirects | [GHSA-mrwp-f3q8-3g9p](https://github.com/advisories/GHSA-mrwp-f3q8-3g9p) | high | `>=1.16.0 <=1.16.1` | credential forwarding |
| react-router | [GHSA-2rq8-3rm6-2w8f](https://github.com/advisories/GHSA-2rq8-3rm6-2w8f) | high | `>=7.0.0 <7.18.5` | SSR manifest expansion |
| react-router | [GHSA-qhgm-jj2j-75wj](https://github.com/advisories/GHSA-qhgm-jj2j-75wj) | high | `>=7.0.0 <7.18.5` | stream deserialization |
| cross-spawn | [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) | critical | `>=7.0.0 <7.1.0` | Windows batch command handling |
| cross-spawn | [GHSA-m6qr-m48x-3xhh](https://github.com/advisories/GHSA-m6qr-m48x-3xhh) | high | `>=7.0.4 <7.1.0` | Windows argument parsing |
| cross-spawn | [GHSA-w3gc-668g-rf8f](https://github.com/advisories/GHSA-w3gc-668g-rf8f) | high | `>=7.0.0 <7.1.1` | Windows command-name handling |
| es-toolkit | [GHSA-mc5p-3gj7-h877](https://github.com/advisories/GHSA-mc5p-3gj7-h877) | high | `>=1.26.0 <1.53.1` | template compilation |
| vite | [GHSA-p4f5-76q4-ffq7](https://github.com/advisories/GHSA-p4f5-76q4-ffq7) | critical | `>=8.3.0 <8.3.7` | exposed development server |
| parse5 | [GHSA-wp8c-jm64-5g84](https://github.com/advisories/GHSA-wp8c-jm64-5g84) | high | `>=7.0.0 <8.1.1` | surrogate parsing |
| undici | [GHSA-4qv8-2p9j-2685](https://github.com/advisories/GHSA-4qv8-2p9j-2685) | moderate | `>=8.0.0 <8.12.2` | EventSource buffering |
| undici | [GHSA-f72v-6w45-q472](https://github.com/advisories/GHSA-f72v-6w45-q472) | moderate | `>=8.0.0 <8.12.2` | integrity algorithm case |
| undici | [GHSA-xjj6-f33q-929c](https://github.com/advisories/GHSA-xjj6-f33q-929c) | high | `>=8.0.0 <8.12.2` | content encoding depth |
| undici | [GHSA-4w7w-5xrc-9h26](https://github.com/advisories/GHSA-4w7w-5xrc-9h26) | high | `>=8.0.0 <8.12.2` | redirect cache scope |
| undici | [GHSA-2m5v-pch6-74hx](https://github.com/advisories/GHSA-2m5v-pch6-74hx) | high | `>=8.0.0 <8.12.2` | agent TLS settings |
| undici | [GHSA-qrxm-fqhp-jwvm](https://github.com/advisories/GHSA-qrxm-fqhp-jwvm) | high | `>=8.0.0 <8.12.2` | TLS renegotiation |
| undici | [GHSA-9fm3-97px-rjf6](https://github.com/advisories/GHSA-9fm3-97px-rjf6) | moderate | `>=8.0.0 <8.12.2` | WebSocket pong buffering |
| undici | [GHSA-55wc-3pg8-jfw6](https://github.com/advisories/GHSA-55wc-3pg8-jfw6) | moderate | `>=8.0.0 <8.12.2` | decompression exceptions |
| ws | [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr) | high | `>=8.0.0 <8.23.0` | automatic pong buffering |
