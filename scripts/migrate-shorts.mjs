#!/usr/bin/env node
// One-off idempotent migration: reclassify existing YouTube uploads with
// 0 < durationSec <= 180 as type 'short' (0 = live/upcoming broadcast).
// Mirrors classifyYoutubeType — duplicated deliberately so this script runs without the Next.js toolchain.
// Invoke via `just migrate-shorts` (node --env-file=.env scripts/migrate-shorts.mjs).
import { MongoClient } from 'mongodb'

const SHORTS_MAX_DURATION_SEC = 180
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
  const result = await client
    .db(dbName)
    .collection('contentItems')
    .updateMany(
      {
        platform: 'youtube',
        type: 'video',
        durationSec: { $gt: 0, $lte: SHORTS_MAX_DURATION_SEC },
      },
      { $set: { type: 'short' } },
    )
  console.log(`migrate-shorts: matched ${result.matchedCount}, modified ${result.modifiedCount}`)
} finally {
  await client.close()
}
