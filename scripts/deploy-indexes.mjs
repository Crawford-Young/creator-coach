#!/usr/bin/env node
// First step of the Vercel build (`buildCommand` in vercel.json): a production
// deploy updates the production indexes before `next build`, by running
// scripts/db-indexes.mjs. If that fails, the build fails and the current site
// stays up. The one exception is a database that cannot be reached: after a few
// attempts the step prints a warning and the deploy goes on, because the daily
// sync creates missing indexes too. Preview and development builds skip the
// step. Without VERCEL_ENV the build fails: skipping could put production live
// without its indexes.
// An optional argument replaces the time limit, in ms (tests use it).

import { spawnSync } from 'node:child_process'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { UNREACHABLE_EXIT_CODE } from '../src/db/failure.mjs'

const SKIPPED_ENVIRONMENTS = ['preview', 'development']
const INDEX_SCRIPT = fileURLToPath(new URL('./db-indexes.mjs', import.meta.url))
const MAX_ATTEMPTS = 3
const PAUSE_MS = 5_000
// With less time left than this, another attempt would be cut off too early.
const MIN_ATTEMPT_MS = 5_000
// For all attempts together. The driver gives up on connecting after 30 s, so
// three attempts fit.
const TIME_LIMIT_MS = 115_000

/** @returns {Promise<number>} the exit code */
async function updateIndexes() {
  const deadline = Date.now() + (Number(process.argv[2]) || TIME_LIMIT_MS)
  for (let attempt = 1; ; attempt += 1) {
    const { status, signal, error, stderr } = spawnSync(
      process.execPath,
      [INDEX_SCRIPT, String(deadline - Date.now())],
      { stdio: ['ignore', 'inherit', 'pipe'], encoding: 'utf8' },
    )
    if (status === null) {
      const { code } = /** @type {{ code?: unknown }} */ (error ?? {})
      console.error(`Failed to update indexes: the script was stopped by ${signal ?? code}`)
      return 1
    }
    if (status !== UNREACHABLE_EXIT_CODE) {
      process.stderr.write(stderr)
      return status === 0 ? 0 : 1
    }
    const reason = stderr.trim().split('\n').at(-1)
    if (attempt === MAX_ATTEMPTS || deadline - Date.now() < PAUSE_MS + MIN_ATTEMPT_MS) {
      console.warn(
        `Warning: production indexes not updated, the database is unreachable ` +
          `(attempt ${attempt} of ${MAX_ATTEMPTS}). ${reason}. The deploy goes on. The next daily sync (/api/cron/daily-ingest) creates ` +
          'missing indexes; the next deploy or `just db-indexes` also drops superseded ones.',
      )
      return 0
    }
    console.log(`Attempt ${attempt} of ${MAX_ATTEMPTS}: ${reason}. Trying again.`)
    await pause(PAUSE_MS)
  }
}

const vercelEnv = process.env.VERCEL_ENV

if (vercelEnv === 'production') {
  process.exitCode = await updateIndexes()
} else if (vercelEnv && SKIPPED_ENVIRONMENTS.includes(vercelEnv)) {
  console.log('Not a production deploy: database indexes left alone')
} else {
  console.error(
    'VERCEL_ENV is missing or unknown, so this may be a production deploy: stopping. ' +
      'Turn on "Enable access to System Environment Variables" in the Vercel project settings.',
  )
  process.exitCode = 1
}
