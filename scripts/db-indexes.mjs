#!/usr/bin/env node
// Standalone ops script — creates the production MongoDB indexes, then drops
// the superseded ones. Safe to rerun.
// Invoke via `just db-indexes` (node --env-file=.env scripts/db-indexes.mjs).
// Production deploys run it too (scripts/deploy-indexes.mjs), so it changes
// indexes and creates missing collections, never documents, and its output
// (a build log) holds no connection details or stored values.
// The index lists live in src/db/index-specs.mjs, shared with the app and tests.
// Keep this script and that module free of @t3-oss/env-nextjs and Next.js.

import { MongoClient, MongoServerError } from 'mongodb'
import {
  createIndexes,
  DEFAULT_DB_NAME,
  METRIC_SNAPSHOTS_COLLECTION,
  METRIC_SNAPSHOTS_OPTIONS,
  SUPERSEDED_INDEXES,
} from '../src/db/index-specs.mjs'

// The server's "nothing to drop" verdicts: IndexNotFound, and NamespaceNotFound
// for a missing collection.
const NOTHING_TO_DROP_CODES = [27, 26]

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

/**
 * What went wrong, without the driver's message: that can name the hosts, or
 * hold the stored values that break a unique index.
 *
 * @param {unknown} error
 * @returns {string}
 */
function describeError(error) {
  if (!(error instanceof Error)) return 'unknown error'
  const { code, codeName } = /** @type {{ code?: unknown, codeName?: unknown }} */ (error)
  return [error.name, code, codeName].filter((part) => part !== undefined).join(' ')
}

const uri = process.env.MONGODB_URI
// Blank counts as unset, as in src/env.ts.
const dbName = process.env.MONGODB_DB || DEFAULT_DB_NAME

if (!uri) {
  console.error('MONGODB_URI is not set — aborting')
  process.exit(1)
}

/** @type {MongoClient | undefined} */
let client
let step = 'connecting'

try {
  client = new MongoClient(uri)
  await client.connect()
  const db = client.db(dbName)

  step = 'creating the time-series collection'
  // Native time-series collection, before any index: on a missing collection
  // the secondary index would auto-create it plain. createCollection throws on
  // an already existing collection, so this checks listCollections first.
  // Guards every second run of `just db-indexes` against crashing in prod ops.
  const metricSnapshotsExists = await db
    .listCollections({ name: METRIC_SNAPSHOTS_COLLECTION })
    .toArray()
  if (metricSnapshotsExists.length === 0) {
    await db.createCollection(METRIC_SNAPSHOTS_COLLECTION, METRIC_SNAPSHOTS_OPTIONS)
    console.log('metricSnapshots time-series collection created')
  } else {
    console.log('metricSnapshots time-series collection already exists')
  }

  step = 'building indexes, before the first one'
  await createIndexes(db, (name) => {
    console.log(`${name} created`)
    step = `building the index after ${name}`
  })
  // Last, so the replacements already serve reads.
  for (const { collection, name } of SUPERSEDED_INDEXES) {
    step = `dropping ${collection}.${name}`
    const dropped = await dropIndexIfPresent(db.collection(collection), name)
    const outcome = dropped ? 'dropped' : 'not present, nothing to drop'
    console.log(`${collection}.${name} ${outcome} (superseded)`)
  }
} catch (error) {
  console.error(`Failed to update indexes while ${step}: ${describeError(error)}`)
  process.exitCode = 1
} finally {
  await client?.close()
}
