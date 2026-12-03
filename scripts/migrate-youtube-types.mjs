#!/usr/bin/env node
// One-off idempotent migration bringing existing YouTube contentItems in line
// with classifyYoutubeType (#69); the updates live in youtube-type-migration.mjs:
//   1. a row whose stored `raw` shows a live broadcast (liveStreamingDetails,
//      or liveBroadcastContent live/upcoming) and is not 'vod' becomes 'vod',
//      including rows an earlier migrate-shorts run set to 'short';
//   2. a non-broadcast 'video' upload with 0 < durationSec <= 180 becomes 'short'.
// RUN ORDER: only AFTER the #69 code deploys AND one daily ingest has completed.
// `raw` carries the broadcast signals only once a sync on that code refreshed
// it; an older payload cannot be told apart from an upload.
// Invoke via `just migrate-youtube-types` (alias: `just migrate-shorts`).
import { MongoClient } from 'mongodb'
import { migrateYoutubeTypes } from './youtube-type-migration.mjs'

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
  const { vod, shorts } = await migrateYoutubeTypes(client.db(dbName).collection('contentItems'))
  console.log(
    `migrate-youtube-types: broadcasts -> vod: matched ${vod.matched}, modified ${vod.modified}`,
  )
  console.log(
    `migrate-youtube-types: uploads -> short: matched ${shorts.matched}, modified ${shorts.modified}`,
  )
} finally {
  await client.close()
}
