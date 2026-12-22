#!/usr/bin/env node
// Standalone ops script — creates the production MongoDB indexes.
// Invoke via `just db-indexes` (node --env-file=.env scripts/db-indexes.mjs).
// The index lists live in src/db/index-specs.mjs, shared with the app and tests.
// Keep this script and that module free of @t3-oss/env-nextjs and Next.js.

import { MongoClient } from 'mongodb'
import {
  createIndexes,
  METRIC_SNAPSHOTS_COLLECTION,
  METRIC_SNAPSHOTS_OPTIONS,
} from '../src/db/index-specs.mjs'

const uri = process.env.MONGODB_URI
const dbName = process.env.MONGODB_DB

if (!uri) {
  console.error('MONGODB_URI is not set — aborting')
  process.exit(1)
}

if (!dbName) {
  console.error('MONGODB_DB is not set — aborting')
  process.exit(1)
}

const client = new MongoClient(uri)

try {
  await client.connect()
  const db = client.db(dbName)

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

  await createIndexes(db, (name) => console.log(`${name} created`))
} catch (error) {
  console.error('Failed to create indexes:', error)
  process.exitCode = 1
} finally {
  await client.close()
}
