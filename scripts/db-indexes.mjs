#!/usr/bin/env node
// Standalone ops script — creates the production MongoDB indexes, then drops
// the superseded ones. Safe to rerun.
// Invoke via `just db-indexes` (node --env-file=.env scripts/db-indexes.mjs).
// Production deploys run it too (scripts/deploy-indexes.mjs), so it changes
// indexes and creates missing collections, never documents, and its output
// (a build log) holds no connection details or stored values.
// Every failure exits non-zero, with the status INDEX_STEP_STATUS gives it.
// An optional argument replaces the time limit, in ms (the deploy step sets it).
// The index lists live in src/db/index-specs.mjs, shared with the app and tests.
// Keep this script and that module free of @t3-oss/env-nextjs and Next.js.

import { MongoClient, MongoServerError } from 'mongodb'
import {
  createIndexes,
  DEFAULT_DB_NAME,
  SUPERSEDED_INDEXES,
  TIMESERIES_COLLECTIONS,
} from '../src/db/index-specs.mjs'
import { classifyFailure, describeError, INDEX_STEP_STATUS } from '../src/db/failure.mjs'

// The server's "nothing to drop" verdicts: IndexNotFound, and NamespaceNotFound
// for a missing collection.
const NOTHING_TO_DROP_CODES = [27, 26]
const NAMESPACE_EXISTS_CODE = 48
const MS_PER_SECOND = 1_000
const DEFAULT_TIME_LIMIT_MS = 600_000
const CONNECTING = 'connecting'
const timeLimitMs = Number(process.argv[2]) || DEFAULT_TIME_LIMIT_MS

/**
 * Creates a time-series collection if it is missing. It creates first and looks
 * second, so two runs at once cannot both create it. A plain one is accepted
 * (production's metricSnapshots is one), because the app is correct on both
 * kinds. A view fails at its index.
 *
 * @param {import('mongodb').Db} db
 * @param {string} name
 * @param {import('mongodb').CreateCollectionOptions} options
 * @returns {Promise<void>}
 */
async function ensureTimeseries(db, name, options) {
  try {
    await db.createCollection(name, options)
  } catch (error) {
    if (!(error instanceof MongoServerError && error.code === NAMESPACE_EXISTS_CODE)) throw error
  }
  const [existing] = await db.listCollections({ name }).toArray()
  if (existing?.type === 'timeseries') console.log(`${name} time-series collection ready`)
  if (existing?.type === 'collection') {
    console.warn(
      `Warning: ${name} is a plain collection, not a time-series one. It stays as it is.`,
    )
  }
}

/**
 * Whether there was an index to drop. It looks first because MongoDB 8.3
 * answers `ok` for a missing index, where older servers throw IndexNotFound.
 *
 * @param {import('mongodb').Collection} collection
 * @param {string} name
 * @returns {Promise<boolean>}
 */
async function dropIndexIfPresent(collection, name) {
  try {
    const present = await collection.indexExists(name)
    if (present) await collection.dropIndex(name)
    return present
  } catch (error) {
    if (error instanceof MongoServerError && NOTHING_TO_DROP_CODES.includes(error.code)) {
      return false
    }
    throw error
  }
}

let step = 'starting'
/** @type {Set<string>} */
const answered = new Set()

/**
 * The one way out on failure, so the driver's own text never reaches the log.
 *
 * @param {unknown} error
 * @param {import('../src/db/failure.mjs').IndexStepCode} [code]
 * @returns {never}
 */
function fail(error, code = classifyFailure(error, { answered, loggedIn: step !== CONNECTING })) {
  console.error(`Failed to update indexes while ${step}: ${describeError(error)}`)
  process.exit(INDEX_STEP_STATUS[code])
}

// Node would print the raw message of anything the driver throws, rejects or
// warns about outside the `try` below. This also gets unhandled rejections.
process.on('uncaughtException', (error) => fail(error))
process.removeAllListeners('warning')
process.on('warning', (warning) => console.warn(`Warning: ${describeError(warning)}`))

// These make the driver log hosts and commands.
for (const name of Object.keys(process.env)) {
  if (name.startsWith('MONGODB_LOG_')) delete process.env[name]
}

const uri = process.env.MONGODB_URI
// Blank counts as unset, as in src/env.ts.
const dbName = process.env.MONGODB_DB || DEFAULT_DB_NAME

if (!uri) {
  console.error('MONGODB_URI is not set — aborting')
  process.exit(INDEX_STEP_STATUS.uri_missing)
}

// The driver waits forever on a server that accepts a command and never answers.
// Once connected that is no outage: the usual cause is an index build that is
// slow, or waits for a replica set member that is down.
setTimeout(() => {
  const seconds = Math.round(timeLimitMs / MS_PER_SECOND)
  const isConnecting = step === CONNECTING
  const reason = isConnecting
    ? `no answer within ${seconds} s`
    : `not finished within ${seconds} s. The database answered, so it may still be working on it; ` +
      'a later run finds it done'
  console.error(`Failed to update indexes while ${step}: ${reason}`)
  process.exit(isConnecting ? INDEX_STEP_STATUS.unreachable : INDEX_STEP_STATUS.timed_out)
}, timeLimitMs).unref()

/**
 * @param {string} address
 * @returns {MongoClient}
 */
function createClient(address) {
  try {
    return new MongoClient(address)
  } catch (error) {
    fail(error, 'uri_invalid')
  }
}

try {
  step = CONNECTING
  const client = createClient(uri)
  client.on('serverHeartbeatSucceeded', ({ connectionId }) => answered.add(connectionId))
  await client.connect()
  step = 'opening the database'
  const db = client.db(dbName)

  // Before any index: on a missing collection the secondary index would
  // auto-create it plain.
  for (const { name, options } of TIMESERIES_COLLECTIONS) {
    step = `creating ${name}`
    await ensureTimeseries(db, name, options)
  }

  step = 'building indexes'
  await createIndexes(db, (name, error) => {
    if (error) console.error(`${name} failed: ${describeError(error)}`)
    else console.log(`${name} created`)
  })
  // Last, and only after every index above, so the replacements already serve reads.
  for (const { collection, name } of SUPERSEDED_INDEXES) {
    step = `dropping ${collection}.${name}`
    const dropped = await dropIndexIfPresent(db.collection(collection), name)
    const outcome = dropped ? 'dropped' : 'not present, nothing to drop'
    console.log(`${collection}.${name} ${outcome} (superseded)`)
  }

  step = 'closing the connection'
  await client.close()
} catch (error) {
  fail(error)
}
