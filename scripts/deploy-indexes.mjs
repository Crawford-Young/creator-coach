#!/usr/bin/env node
// First step of the Vercel build (`buildCommand` in vercel.json): a production
// deploy updates the production indexes before `next build`, by running
// scripts/db-indexes.mjs. The build goes on whatever happens: writes that need
// an index check for it themselves (src/db/writable.ts), and the daily sync
// creates missing ones. Preview and development builds skip the step.
//
// Temporary: how the step ended is served as /index-step.json, one code of
// INDEX_STEP_STATUS and nothing else, because only the owner can read a build
// log. Remove the file once production reads `ok`.
//
// An optional argument replaces the time limit, in ms (tests use it).

import { spawnSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { INDEX_STEP_STATUS } from '../src/db/failure.mjs'

/** @typedef {import('../src/db/failure.mjs').IndexStepCode} IndexStepCode */

const SKIPPED_ENVIRONMENTS = ['preview', 'development']
const INDEX_SCRIPT = fileURLToPath(new URL('./db-indexes.mjs', import.meta.url))
const PUBLIC_DIR = 'public'
const RESULT_FILE = `${PUBLIC_DIR}/index-step.json`
/** An outage: these can pass. */
const RETRIED = ['unreachable', 'host_not_found']
const MAX_ATTEMPTS = 3
const PAUSE_MS = 5_000
// With less time left than this, another attempt would be cut off too early.
const MIN_ATTEMPT_MS = 5_000
// For all attempts together. The driver gives up on connecting after 30 s, so
// three attempts fit.
const TIME_LIMIT_MS = 115_000

const CODES = /** @type {IndexStepCode[]} */ (Object.keys(INDEX_STEP_STATUS))

/** @returns {Promise<IndexStepCode>} */
async function updateIndexes() {
  const deadline = Date.now() + (Number(process.argv[2]) || TIME_LIMIT_MS)
  for (let attempt = 1; ; attempt += 1) {
    const { status } = spawnSync(process.execPath, [INDEX_SCRIPT, String(deadline - Date.now())], {
      stdio: 'inherit',
    })
    const code = CODES.find((name) => INDEX_STEP_STATUS[name] === status) ?? 'other'
    const isLast = attempt === MAX_ATTEMPTS || deadline - Date.now() < PAUSE_MS + MIN_ATTEMPT_MS
    if (isLast || !RETRIED.includes(code)) return code
    console.log(`Attempt ${attempt} of ${MAX_ATTEMPTS} failed. Trying again.`)
    await pause(PAUSE_MS)
  }
}

// First, so an old result is never served.
rmSync(RESULT_FILE, { force: true })

const vercelEnv = process.env.VERCEL_ENV

if (vercelEnv && SKIPPED_ENVIRONMENTS.includes(vercelEnv)) {
  console.log('Not a production deploy: database indexes left alone')
} else {
  const code = vercelEnv === 'production' ? await updateIndexes() : 'vercel_env_missing'
  mkdirSync(PUBLIC_DIR, { recursive: true })
  writeFileSync(RESULT_FILE, JSON.stringify({ code }))
  if (code === 'vercel_env_missing') {
    console.warn(
      'VERCEL_ENV is missing or unknown, so this may be a production deploy. Turn on ' +
        '"Enable access to System Environment Variables" in the Vercel project settings.',
    )
  }
  if (code !== 'ok') {
    console.warn(
      `Warning: production indexes not updated (${code}). The deploy goes on. The next daily ` +
        'sync (/api/cron/daily-ingest) and the next deploy try again.',
    )
  }
}
