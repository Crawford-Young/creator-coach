#!/usr/bin/env node
// One-off idempotent migration: reclassify existing YouTube uploads with
// 0 < durationSec <= 180 as type 'short' (0 = P0D, never a short).
// Never flips a live broadcast (upcoming, live or finished): rows whose stored
// `raw` carries `liveStreamingDetails` or a live/upcoming
// `snippet.liveBroadcastContent` are excluded — those are 'vod'.
// Mirrors classifyYoutubeType — duplicated deliberately so this script runs without the Next.js toolchain.
// `raw` only carries the broadcast signals once a sync has run on code that
// requests them, so run this AFTER that code deploys AND one daily ingest has
// completed; a row whose `raw` predates that cannot be told apart from an upload.
// Invoke via `just migrate-shorts` (node --env-file=.env scripts/migrate-shorts.mjs).
import { MongoClient } from 'mongodb'

const SHORTS_MAX_DURATION_SEC = 180
const LIVE_OR_UPCOMING_STATES = ['live', 'upcoming']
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
        'raw.liveStreamingDetails': { $exists: false },
        // $nin also matches a missing field: an upload's payload may omit it.
        'raw.snippet.liveBroadcastContent': { $nin: LIVE_OR_UPCOMING_STATES },
      },
      { $set: { type: 'short' } },
    )
  console.log(`migrate-shorts: matched ${result.matchedCount}, modified ${result.modifiedCount}`)
} finally {
  await client.close()
}
