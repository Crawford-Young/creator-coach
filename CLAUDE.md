# CLAUDE.md — creator-coach

**Inherits:** `~/code/CLAUDE.md` → `~/code/web/CLAUDE.md`. This file records only repo-specific deviations and conventions.

## Stack deviation: MongoDB, not Neon/Drizzle

**User decision 2026-08-08** (spec: `~/code/docs/web/creator-coach/specs/2026-08-08-multiplatform-stats-dashboard-design.md`): this repo runs MongoDB Atlas with the native `mongodb` driver v7 — no Drizzle, no Neon, no Mongoose. Zod validates documents at boundaries. The web-domain "Neon + Drizzle" default does NOT apply here.

## Error reporting and hosting (GCP move)

- **`reportError` (`src/lib/report-error.ts`) is the one seam for handled errors** (report, then skip). Sentry was dropped ahead of the GCP move; `reportError` logs at `error` through Pino, which Cloud Logging and Error Reporting read on Cloud Run. Wire a reporting client in there, never at call sites. Tests mock `@/lib/report-error`.
- **Hosting:** production is still Vercel. `apphosting.yaml` prepares Firebase App Hosting (Cloud Run underneath). Vercel's cron (`vercel.json`) has no App Hosting equivalent: at cutover, create a Cloud Scheduler job that sends `GET /api/cron/daily-ingest` daily at 06:00 UTC with `Authorization: Bearer <CRON_SECRET>`, then delete `vercel.json`. `engines.node` is `>=22.22.1`, the lint-staged floor; `@types/node` stays on the same major as that floor.

## Data layer conventions

- **`collections()` accessors** (`src/db/index.ts`): all collection access goes through the typed `collections()` factory — never `getDb().collection('...')` inline. New collections: add the `*Doc` interface + entry there.
- **`requireCreator` chokepoint** (`src/lib/tenant.ts`): every tenant-scoped server action/route resolves the creator via `requireCreator()` — identity comes from `auth()` inside it, never from parameters. Throws `UnauthorizedError` on no session or no tenant.
- **ObjectId hex-id contract**: `*Doc` types carry `_id: ObjectId`; public `Creator`/domain types carry `id: string` (`toHexString()`). Cross-document references (`PersonaProfileDoc.creatorId`) store the hex string, not an ObjectId. Convert at the `toCreator`-style mapper, nowhere else.
- **Indexes are code** (one source, `src/db/index-specs.mjs`: `UNIQUE_INDEXES`, `NON_UNIQUE_INDEXES`, the `metricSnapshots` time-series options and `createIndexes()`; plain `.mjs` so plain node can import it. `src/db/indexes.ts` re-exports it for `ensureIndexes()` and the test globalSetup; `scripts/db-indexes.mjs` (prod ops) and `tests/e2e/start-server.mjs` import it directly): `creators.userId`, `personaProfiles.creatorId`, `platformAccounts.(creatorId, platform)` and `contentItems.(platform, externalId)` are unique. Read-path indexes (#73, #82): `contentItems.(creatorId, publishedAt -1)` and the `metricSnapshots` secondary index `(meta.creatorId, meta.scope, meta.platform, meta.itemExternalId, capturedAt -1)`. A time-series index is built only after the collection exists as time-series (`ensureIndexes()` runs `ensureTimeseries()` first; the script, the e2e server and globalSetup create it before `createIndexes()`), or createIndex auto-creates the collection plain. New indexes go in `index-specs.mjs` and run via `just db-indexes` — Atlas is never hand-configured.
- **`/content` reads are bounded** (#73, #82): `listContent` reads the newest `CONTENT_LIST_LIMIT` (500, `src/lib/content-query.ts`) items of the filtered library and sorts that window; the page says so when older items were left out. `queryLatestItemMetrics` reads only those items' snapshots in two phases — each item's last capture (`$max` on bucket summaries, index-only), then only the snapshots from that capture's UTC day. Never bound it by a capture window: the daily sync measures only the 50 newest items per platform, so an older item's last reading can be any age.

## Connector conventions (W1)

- **`PlatformConnector` contract** (`src/lib/connectors/types.ts`): `syncChannel`/`syncContent`/`syncMetrics(account, items)`. New platforms implement it and register in `run-daily.ts`'s `CONNECTORS` map; `checkLive` (Twitch) is a standalone export, not part of the contract.
- **`metricSnapshots` is a native time-series collection — NO upserts, NO unique indexes.** Write-path idempotency is query-before-insert, owned by each writer (backfill queries existing day keys; daily sync just inserts — a re-run within a day adds a second same-day snapshot by design). Never add an upsert or unique index against it; the driver/server will reject them.
- **Token discipline**: platform tokens are AES-256-GCM encrypted at rest (`src/lib/token-crypto.ts`, `v1:` prefix; un-prefixed values pass through as legacy). Connectors get plaintext tokens ONLY via `getFreshTwitchToken`/`getFreshGoogleToken(account, {forceRefresh?})` — in-memory, never persisted or logged (logger calls carry ids only). Provider 401 → one `forceRefresh` retry → second 401 is a hard error. `ReauthRequiredError` already flips account status + reports (`reportError`) at refresh time — callers catch it and continue, never re-capture.
- **YouTube content type** (`src/lib/connectors/youtube-type.ts`; #69): a live broadcast (upcoming, live or ended) is `'vod'`, as Twitch past broadcasts are. Broadcasts are detected from explicit API signals (`snippet.liveBroadcastContent` `live`/`upcoming`, or `liveStreamingDetails` present), never from duration. Other uploads: `0 < durationSec <= 180` is `'short'`, else `'video'`. Known limits: landscape uploads of 3 min or less read as shorts; Premieres read as `vod`. Type is written with `$setOnInsert`, with ONE exception: a row whose stored `raw` is still live/upcoming is retyped to `vod` when a sync sees it ended. That update runs before the upsert overwrites `raw`, so it effectively fires once and is idempotent. Existing rows are fixed by the one-off `just migrate-youtube-types` (alias `migrate-shorts`); its run order is in the README and the script header.
- **External API responses are Zod-validated per item**: envelope failure = typed error; per-item failure = `reportError` + skip, never abort the run. Any non-OK ≠401 response throws a TYPED error carrying the status — parsing a non-OK body as payload masks quota errors (T8 review Major).
- **Multi-id request params are chunked at the provider's page size** (Twitch `HELIX_PAGE_SIZE` 100, YouTube `YT_VIDEOS_BATCH_SIZE` 50) — unchunked >limit requests silently truncate (T7 review Major).
- **Cron surfaces**: `/api/cron/daily-ingest` (Vercel cron, `vercel.json`) and `/api/cron/live-poll` (no scheduler since 2026-08-21 — the GH Actions live-poll workflow was removed after failing on every run with `APP_URL` unset; the route stays for manual/future scheduling, and the LIVE badge is dormant until one exists). Both guarded by `Authorization: Bearer <CRON_SECRET>` with a constant-time compare (sha256 digests + `timingSafeEqual`). Routes stay thin — logic lives in `src/lib/ingest/`. Per-account failures surface in the cron JSON only as a closed `IngestErrorCode` (`src/lib/ingest/error-code.ts`, `classifyIngestError`); raw error messages never leave the process — new error classes get a classifier branch and a test.

## Test conventions

- **Unit tests share one memory server, unique IDs per test**: suites connect to a shared `mongodb-memory-server` and isolate by generating fresh ObjectIds/userIds per test — never by wiping collections between tests (parallel files share the db).
- **`tests/globalSetup.ts` pre-creates `metricSnapshots` as a time-series collection before any worker runs.** An insert into a not-yet-created collection auto-creates it PLAIN, and vitest's parallel workers have no file order — per-suite `ensureTimeseries()` guards cannot fix this race (W1 issue #5). New time-series collections get the same globalSetup pre-create. **It builds the indexes (`createIndexes`) there too** (issue #70): without `creators.userId` unique, `provision.test`'s concurrent upserts can both insert, and any parallel suite's `ensureIndexes()` then fails E11000 over the duplicate.
- **E2E = seeded-session pattern**: `tests/e2e/start-server.mjs` boots a memory server (port 27097) and injects `tests/placeholder.env` plus its own `MONGODB_DB`, over any `.env`. A new required var goes in that file: CI has no `.env` (and Auth.js throws MissingSecret at runtime even under `SKIP_ENV_VALIDATION`), so a var supplied only by local `.env` fails ONLY in CI. Specs authenticate by inserting a session document (database session strategy) — never by driving Twitch OAuth.
- **E2E vs real data**: an Atlas-connected dev server holding :3000 + `reuseExistingServer` means the e2e seed `wipe()` destroys real data. Kill the port holder before any e2e/gate battery.
- **`just build-check` is a CI gate** (`check` job, after tests): `next build` with `tests/placeholder.env` (the file the e2e server reads; its own `MONGODB_DB`) and `SKIP_ENV_VALIDATION` unset, so env validation runs and passes with no `.env`. `just check` includes it. The recipe sources the file with `sh`, so keep it to plain `KEY=value` lines. Without env, `src/lib/auth.ts` builds `MongoDBAdapter(getClient())` at import and page-data collection dies (`startsWith` of undefined, surfacing on `/api/connections/google/*` via `tenant.ts` -> `auth.ts`; not google-link). Left eager on purpose: production always has env. It rewrites `.next/types`, so `just typecheck` after it is safe.
- Coverage: branches threshold is **97** (rest 100) — `vitest.config.ts` is the authority.

## Auth lessons (bind W1 YouTube OAuth too)

- **OIDC scope override REPLACES defaults**: Twitch (and Google) providers are OIDC — setting `authorization.params.scope` replaces the default `openid ...` set. Omit `openid` and the provider returns no `id_token` → callback 500s. Any scope customization must re-include the provider's OIDC defaults.
- **CSP `form-action` governs the WHOLE redirect chain** of a form POST in Chrome, and the console error names the ORIGINAL action URL, not the violating hop. The sign-in form's chain crosses `id.twitch.tv`, `www.twitch.tv`, `auth.twitch.tv` — every host needs allow-listing in `next.config.ts`, or drive sign-in via `fetch` + `X-Auth-Return-Redirect: 1` + JS navigation (Auth.js client `signIn()` pattern), which `form-action` does not govern. `next.config.ts` is not hot-reloaded — restart the dev server after CSP edits. **Doc-vs-config parity:** this bullet and `next.config.ts` `form-action` must list the SAME hosts — W1 shipped with the doc at 3 hosts and the config at 2 because nothing gated the divergence (auth.twitch.tv only appears on new-scope consent, so already-authorized sign-ins passed); when either side changes, update the other in the same edit and curl-verify the served header.
- **No middleware**: `middleware.ts` was deleted in W0 — the mongodb driver cannot run on the edge runtime. Auth gating happens per-route via `requireCreator()`/`auth()`; do not reintroduce middleware for auth.

## Environment quirks

- `src/env.ts` validates `MONGODB_URI` with a scheme regex, not `.url()` — multi-host seedlist URIs are legal connection strings but fail WHATWG URL parsing.
- `emptyStringAsUndefined` is on: blank `.env` lines are unset, not empty strings.
- **This dev machine cannot resolve `mongodb+srv://`** (Node c-ares resolver has a dead `127.0.0.1` entry → `querySrv ECONNREFUSED`): local `.env` uses the seedlist URI form; Vercel gets the srv form.

## Scaffold status

- **Storybook 11** (`@storybook/nextjs-vite`) returned in W2 with the chart stories; `pnpm build-storybook` is a gate, and every `src/components/ui/**` component gets a story.

## UI boundary and layout

- **`@/lib/ui` is a `'use client'` barrel** (`src/lib/ui.ts`): `@crawfordyoung/ui` ships no client banner, and Server Components import it. So every export is a client reference: a Server Component may render its components with serializable props only — never pass a function prop (Server Actions excepted, passed directly as the prop: a function whose own body opens with `'use server'` — inline, or a function declaration or function-initialized variable, local or imported — any binding in a module with a top-level `'use server'` banner, or `.bind(...)` on either; `tests/helpers/rsc-boundary.ts` still flags one reached through a spread, an alias or an object prop), and never call a non-component value (`cn`, `toast`, `buttonVariants`, `MOTION`) from server code. Both fail at request time, invisible to happy-dom and `next build`. `export *` in a client boundary works under Turbopack only; webpack's flight loader rejects it. Drop the banner when the library ships its own.
- **`rsc-boundary` known false positives**: the guard also flags two legal Server Action shapes from the Next docs: a conditional bind (`cond ? act.bind(null, id) : undefined`) and an action forwarded through a server component's props. It has no allowlist: restructure so the action reaches the client prop directly (bind unconditionally, or import the action where the client element renders). Other limits are listed in the helper's header.
- **AppShell's scrolling `<main>` is unpositioned**: the `(app)` layout wraps children in a `relative` div so absolutely positioned descendants (the charts' `sr-only` tables) stay inside the scroller. `tests/e2e/dashboard.spec.ts` asserts `scrollHeight === innerHeight`.
- **E2E runs one worker**: every spec `wipe()`s the same e2e database. `start-server.mjs` pre-creates `metricSnapshots` as time-series and builds the indexes, as `tests/globalSetup.ts` does. `wipe()` empties collections and never drops them, so both survive it.
- CI `pnpm audit --audit-level=high` is blocking (escape hatch removed in the dep-housekeeping wave, 2026-08-09). Transitive pins live in `pnpm-workspace.yaml` `overrides` (pnpm 11 dropped the package.json `pnpm` field) — currently `fast-uri` via ajv; drop when the chain floors it.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
