# Creator Coach

AI-powered creator coaching companion — multi-tenant Next.js application.

## Stack

- **Framework**: Next.js 16 (App Router)
- **Language**: TypeScript (strict)
- **Styling**: Tailwind CSS + dark mode (next-themes)
- **UI**: `@crawfordyoung/ui` via `@/lib/ui`
- **Database**: MongoDB Atlas + native `mongodb` driver v7 (no ODM — Zod validates documents)
- **Auth**: Auth.js v5 with Twitch OAuth (`@auth/mongodb-adapter`, database sessions)
- **Platform connectors**: Twitch Helix + YouTube Data/Analytics ingestion (see below)
- **Error monitoring**: `reportError` (`src/lib/report-error.ts`) logs via Pino; on GCP that is Cloud Logging / Error Reporting
- **Testing**: Vitest + Playwright (E2E on `mongodb-memory-server`); Storybook for `src/components/ui/**`
- **Deployment**: Vercel. Only `main` and `preview/**` branches deploy (`vercel.json`).

## Getting Started

1. Copy `.env.example` to `.env` and fill in values:

   | Variable                                | Notes                                                                                                                                                                                                                                                                                                                                                                                                                           |
   | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `MONGODB_URI`                           | Atlas connection string. `mongodb+srv://` normally; if SRV DNS lookups fail on your machine (`querySrv ECONNREFUSED` — Node's resolver list contains a dead entry), use the seedlist form instead: `mongodb://user:pass@host1:27017,host2:27017,host3:27017/?tls=true&replicaSet=<rs>&authSource=admin&retryWrites=true&w=majority`. Find the replica-set name in the TXT record of the cluster host. Vercel uses the srv form. |
   | `MONGODB_DB`                            | Database name (defaults to `creator-coach`)                                                                                                                                                                                                                                                                                                                                                                                     |
   | `AUTH_SECRET`                           | `openssl rand -base64 32`. Also gives the key Twitch signs raid messages with, so after changing it call the daily ingest route once (see Raid finder).                                                                                                                                                                                                                                                                         |
   | `AUTH_TWITCH_ID` / `AUTH_TWITCH_SECRET` | Twitch OAuth app credentials (redirect URL: `<origin>/api/auth/callback/twitch`)                                                                                                                                                                                                                                                                                                                                                |
   | `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET` | Google Cloud OAuth 2.0 Web client for the YouTube link flow (redirect URI: `<origin>/api/connections/google/callback`; enable YouTube Data API v3 + YouTube Analytics API)                                                                                                                                                                                                                                                      |
   | `TOKEN_ENC_KEY`                         | 32-byte base64 key encrypting platform tokens at rest — `openssl rand -base64 32`                                                                                                                                                                                                                                                                                                                                               |
   | `CRON_SECRET`                           | Bearer token guarding `/api/cron/*` — `openssl rand -base64 32`. Also a Vercel env var at deploy.                                                                                                                                                                                                                                                                                                                               |
   | `ANTHROPIC_API_KEY`                     | Optional. Claude API key for the raid and collab sentences, intro drafts and reading your stream hours from your profile. Unset, both tabs show reason chips only and Copy intro uses a plain intro.                                                                                                                                                                                                                            |
   | `NEXT_PUBLIC_APP_URL`                   | Your app URL                                                                                                                                                                                                                                                                                                                                                                                                                    |

   **Twitch sign-in on a deployed site.** Three things have to match, and only the owner can check them:
   - In the Twitch developer console, the app's OAuth Redirect URL is exactly `https://<host>/api/auth/callback/twitch`, with the host people open in the browser; for production that is `https://creator-coach.crawfordyoung.dev/api/auth/callback/twitch`. A preview deployment has its own host, so its sign-in fails unless that URL is added too.
   - The production environment has `MONGODB_URI`, `AUTH_SECRET`, `AUTH_TWITCH_ID`, `AUTH_TWITCH_SECRET` and `TOKEN_ENC_KEY`.
   - `AUTH_URL` and `NEXTAUTH_URL` are absent: Auth.js reads the host from the request. An old value sends people back to a host that does not have their cookies. Outside Vercel, also set `AUTH_TRUST_HOST=true`.

   A failed sign-in returns to `/signin` with a reason and writes one `sign-in step failed` log line, with the step and the error's name and code. When Twitch refused the request the line ends with its HTTP status: 403 usually means a wrong `AUTH_TWITCH_SECRET`, 400 a redirect address or code Twitch did not accept.

   Blank lines in `.env` (`KEY=`) are treated as **unset**, not empty strings — env validation (`src/env.ts`) uses `emptyStringAsUndefined`, so optional vars can stay blank without failing startup.

   On Atlas, **Network Access must allow the addresses the app connects from**. Vercel's change, so a deployment there needs `0.0.0.0/0` with a strong database password, unless the plan has static egress addresses. A blocked address shows in the log as `ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR` on the `Database unreachable` line.

2. Install dependencies:

   ```bash
   pnpm install
   ```

3. Create the indexes and the time-series collections, `metricSnapshots` and `channelSightings` (once per database). Production deploys on Vercel do this themselves before `next build`. A failure never stops the deploy (an unreachable database gets 3 attempts); the next daily ingest creates missing indexes. How the step ended is served as `/index-step.json`: one code of `INDEX_STEP_STATUS` in `src/db/failure.mjs`, such as `{"code":"ok"}`. That file is temporary and goes away once production reads `ok`. On any other database, rerun after an index is added or changed: until then `/content` does a blocking sort (slower, not broken), and without the unique indexes the daily ingest, new platform links and persona saves refuse to write. Sign-in goes on without the two on `accounts`: two first sign-ins with one Twitch account at the same moment can then make two users. If the step says `duplicates`, rows stored earlier break one of them (the log names it); they stay until a person removes one. The raids page and the daily ingest create a missing time-series collection themselves; one that already exists as a plain collection stays as it is, with a warning. It also drops the indexes a newer one replaced (`SUPERSEDED_INDEXES`); a rerun with nothing to do is harmless:

   ```bash
   just db-indexes
   ```

4. Run the development server:
   ```bash
   just dev
   ```

## Commands

| Command                      | Description                                                                                                                                                                                        |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `just dev`                   | Start dev server                                                                                                                                                                                   |
| `just test`                  | Run Vitest with coverage                                                                                                                                                                           |
| `just e2e`                   | Run Playwright E2E tests                                                                                                                                                                           |
| `just lint`                  | ESLint + Prettier check                                                                                                                                                                            |
| `just typecheck`             | TypeScript type check                                                                                                                                                                              |
| `just build-check`           | `next build` with placeholder env (no `.env` needed); CI gate                                                                                                                                      |
| `just storybook`             | Storybook dev server                                                                                                                                                                               |
| `just storybook-build`       | Static Storybook build; CI gate                                                                                                                                                                    |
| `just check`                 | Run all checks (lint, typecheck, test, build-check, e2e)                                                                                                                                           |
| `just db-indexes`            | Create MongoDB indexes, drop superseded ones (reads `.env`); production deploys do it themselves                                                                                                   |
| `just migrate-youtube-types` | One-off: type existing YouTube broadcasts as `vod` and non-broadcast uploads of 1-180s as `short`; run after deploying AND one completed daily ingest (reads `.env`). Alias: `just migrate-shorts` |

## Dashboard (W2)

- **`/`** (Overview): a reauth banner per expired link, one card per platform (a Connect YouTube card while only another platform is linked), the trend charts. Range picker `7d`/`30d`/`90d`/`all` via `?range=` (default `90d`).
- **`/content`**: the content library table, sortable by column and filterable by platform and content type. It shows the newest 500 items; `?page=2` and up go further back.
- **`/content/[id]`**: one item's drill-down: header, per-metric charts (YouTube views/likes/comments; Twitch views only), its own range picker (default `30d`). An unknown, malformed or other creator's id is a 404.
- **Series colors**: `--series-twitch`/`--series-youtube` in `src/app/globals.css`, defined per theme; `SERIES_COLOR` (`src/components/ui/chart/series-color.ts`) maps to them. Rules: `CLAUDE.md`, UI boundary and layout.

## Raid finder

`/raids` ("Raids & collabs" in the sidebar) lists live channels that suit a raid from you: ones you follow and ones in your category, ranked, with the reasons as chips. The top five also get a sentence from Claude when `ANTHROPIC_API_KEY` is set. Raid queues the raid on Twitch after a confirm step, and Cancel raid takes it back during Twitch's countdown. The page needs two Twitch permissions the first sign-in may not have asked for; it says so and offers the sign-in again. Offline, it lists followed channels only and raids are off.

In production, Twitch also tells the app when someone raids you, and a live channel that raided you in the last 14 days ranks higher. Each creator is subscribed at sign-in, and the daily ingest recreates a missing, failed or revoked subscription, or one made with another key. Only Vercel's production deployment (`VERCEL_ENV=production`) or a Cloud Run service subscribes, and only when `NEXT_PUBLIC_APP_URL` is a public https address. The key comes from `AUTH_SECRET`, so changing that means subscribing again. The next daily ingest does it, and raids until then are lost: call `GET /api/cron/daily-ingest` right after the change.

## Collab finder

The Collab tab (`/raids?tab=collab`) ranks channels to message about a collab: ones you follow, plus ones the raid tab has seen live at least twice in the last 30 days. Each pick shows the hours you are both live in the week from tomorrow, in your profile's time zone, from both Twitch schedules. Common abbreviations (BST, EST, "Pacific time") are read as a region; for any other text that is not a time zone, times are in UTC and the page says so. Without a Twitch schedule of your own, your hours are read from your profile text when `ANTHROPIC_API_KEY` is set. Until there are two weeks of sightings it lists followed channels only and says so. **Copy intro** puts a short message on your clipboard; the app never sends anything.

## Connector architecture (W1)

Platform data flows through a shared connector contract (`src/lib/connectors/types.ts`):

- **`PlatformConnector`** — `syncChannel` (channel-level metric snapshot), `syncContent` (upsert content items), `syncMetrics` (per-item metric snapshots). Implemented by `twitchConnector` (`src/lib/connectors/twitch.ts`) and `youtubeConnector` (`src/lib/connectors/youtube.ts`); `checkLive` (Twitch CCV) is a standalone export.
- **Tokens** are encrypted at rest (`src/lib/token-crypto.ts`, `v1:` AES-256-GCM format) and refreshed through `getFreshTwitchToken`/`getFreshGoogleToken` (`src/lib/connectors/token-refresh.ts`). A provider 401 forces one refresh-and-retry; a second 401 is a hard error. When the refresh grant itself is rejected, `ReauthRequiredError` flips the account to `reauth_required` and reports to reportError — callers just skip the account.
- **Storage**: `contentItems` upserts on the unique `(platform, externalId)` index; `metricSnapshots` is a MongoDB **time-series** collection, except in production, where it is a plain one and stays so (code must work on both: no upserts, no unique indexes) — idempotency is query-before-insert, owned by each writer.
- **Content types**: Twitch archives are `vod`, clips `clip`. A YouTube live broadcast (upcoming, live or finished) is also `vod`, so the VOD filter means past streams on both platforms; other YouTube uploads are `short` at 1-180 s, else `video`. Rules and the one-time reclassification of a broadcast first seen live: `CLAUDE.md` → YouTube content type.
- **YouTube backfill**: connecting YouTube on the dashboard or on `/settings` ("Connect YouTube") runs `backfillYouTubeChannel` once the OAuth callback has answered (`after()`) — full channel-history day series from the YouTube Analytics API, chunked 365 days per request, skipping days already present so re-linking never duplicates the series.

### Cron / live-poll ops

- **Daily ingest** — Vercel cron (`vercel.json`) hits `GET /api/cron/daily-ingest` at 06:00 UTC. It first creates missing indexes (a failure is reported; if the unique index of `contentItems` is missing, no account is synced and the index row says `database_not_ready`); then every active account gets `syncChannel` + `syncContent` + `syncMetrics` (50 newest clips, 50 newest other items). Accounts are isolated — one failure never blocks siblings; the route returns one row for the index step (`{ "step": "indexes", "ok": true }`), then one per account. A failure appears there only as an `IngestErrorCode` (`reauth_required`, `refresh_failed`, `rate_limited`, `api_error`, `envelope_invalid`, `database_not_ready`, `internal_error`), never as a raw error message. Where raids are logged (production on a public https address), the index row is followed by one `task: 'raid_subscription'` row per connected Twitch id, or a single failed one when Twitch's list could not be read, and then the account rows. The raid rows are there even when no account is synced.
- **Live poll** — `GET /api/cron/live-poll`: Twitch accounts get a `checkLive` CCV snapshot while streaming. Currently has **no scheduler** — the GitHub Actions workflow that curled it every 10 minutes was removed 2026-08-21 (it had never run successfully: the `APP_URL` repo variable was never set, so every scheduled run failed before reaching the app). Trigger manually with `curl -H "Authorization: Bearer $CRON_SECRET" <app-url>/api/cron/live-poll`; the dashboard LIVE badge stays dormant until a scheduler is reinstated.
- Both routes require `Authorization: Bearer <CRON_SECRET>` (constant-time compare) and 401 otherwise.

### Weekly Google re-link ritual

The Google OAuth app runs in **Testing** status, so refresh tokens expire every 7 days. When YouTube sync starts failing with `reauth_required`, use "Reconnect YouTube" on the dashboard or on `/settings` — the backfill's skip-existing-days idempotency makes re-linking safe.

## E2E pattern

Playwright boots the dev server through `tests/e2e/start-server.mjs`, which spins up an in-memory MongoDB (`mongodb-memory-server`, port 27097) and injects placeholder env vars — a server booted this way never touches a real Atlas cluster and needs no real credentials. Outside CI, Playwright instead reuses whatever already holds :3000, so stop your own dev server first. Specs authenticate by seeding a session document directly into the memory database (database session strategy), not by driving the Twitch OAuth flow.

Every page route (`/signin`, `/onboarding`, `/`, `/content`, `/content/[id]`, `/settings`, `/raids` and its Collab tab, `/privacy`, `/terms`) has a browser-axe sweep in both themes that first asserts the `<html>` theme class; `/` is swept both empty and seeded.

Twitch, Google and Claude are stubbed inside the server: `start-server.mjs` preloads `tests/e2e/helpers/stub-upstreams.mjs`, which answers their hosts and throws on any other non-local one (logged as `e2e stub: no answer for ...`). The first digit of the seeded Twitch id picks the scenario; the list is at the top of that file.
