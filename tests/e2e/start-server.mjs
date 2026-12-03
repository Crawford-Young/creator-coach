import { spawn } from 'node:child_process'
import { MongoClient } from 'mongodb'
import { MongoMemoryServer } from 'mongodb-memory-server'

const mongod = await MongoMemoryServer.create({ instance: { port: 27097 } })

// metricSnapshots is a native time-series collection in production
// (scripts/db-indexes.mjs). Create it the same way here, as tests/globalSetup.ts
// does for unit tests: a seed insert into a missing collection would otherwise
// auto-create it plain, and the dashboard e2e would read the wrong shape.
const setupClient = new MongoClient(mongod.getUri())
try {
  await setupClient.db('creator-coach-e2e').createCollection('metricSnapshots', {
    timeseries: { timeField: 'capturedAt', metaField: 'meta', granularity: 'hours' },
  })
} finally {
  await setupClient.close()
}

// `src/env.ts` requires AUTH_TWITCH_ID/SECRET as non-empty — a checkout whose
// `.env` leaves them blank cannot boot the dev server. Explicit env set here
// beats `.env` in Next (same precedent as MONGODB_URI below), so this placeholder
// keeps E2E independent of real Twitch credentials — the service is not
// exercised by the seeded-session onboarding flow.
const dev = spawn('pnpm', ['dev'], {
  stdio: 'inherit',
  shell: true,
  env: {
    ...process.env,
    MONGODB_URI: 'mongodb://127.0.0.1:27097',
    MONGODB_DB: 'creator-coach-e2e',
    AUTH_TWITCH_ID: 'e2e-placeholder-client-id',
    AUTH_TWITCH_SECRET: 'e2e-placeholder-client-secret',
    AUTH_GOOGLE_ID: 'e2e-placeholder-google-client-id',
    AUTH_GOOGLE_SECRET: 'e2e-placeholder-google-client-secret',
    // CI has no .env, and Auth.js throws MissingSecret at runtime even when
    // SKIP_ENV_VALIDATION lets the server boot — locally .env supplied this,
    // which is exactly why the gap only ever failed in CI.
    AUTH_SECRET: 'e2e-placeholder-secret-not-production',
    // Must decode to exactly 32 bytes — src/env.ts only checks non-empty, but
    // token-crypto's own length check runs at server boot via other modules.
    TOKEN_ENC_KEY: Buffer.alloc(32, 1).toString('base64'),
    // Same class as AUTH_SECRET above: local e2e boots WITHOUT
    // SKIP_ENV_VALIDATION and reads `.env` directly — a checkout whose
    // `.env` lacks CRON_SECRET fails env validation at boot.
    CRON_SECRET: 'e2e-placeholder-cron-secret',
  },
})
dev.on('exit', (code) => {
  void mongod.stop().then(() => process.exit(code ?? 0))
})
