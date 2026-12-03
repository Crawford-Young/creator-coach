// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest'
import { ObjectId, type Collection, type Document } from 'mongodb'
import { getDb } from '@/db'
import {
  LIVE_OR_UPCOMING_STATES as SRC_LIVE_OR_UPCOMING_STATES,
  SHORTS_MAX_DURATION_SEC as SRC_SHORTS_MAX_DURATION_SEC,
} from '@/lib/connectors/youtube-type'
import {
  LIVE_OR_UPCOMING_STATES,
  migrateYoutubeTypes,
  SHORTS_MAX_DURATION_SEC,
} from '../../../scripts/youtube-type-migration.mjs'

// updateMany spans a whole collection, so each test gets its own scratch
// collection: the shared contentItems holds rows other suites seed in parallel.
const scratchCollections: Collection<Document>[] = []

function scratchCollection(): Collection<Document> {
  const collection = getDb().collection(`migrationScratch_${new ObjectId().toHexString()}`)
  scratchCollections.push(collection)
  return collection
}

afterEach(async () => {
  for (const collection of scratchCollections.splice(0)) {
    await collection.drop()
  }
})

const SHORT_SEC = 120
const LONG_SEC = 600

function youtubeRow(
  externalId: string,
  type: string,
  durationSec: number,
  raw: Record<string, unknown>,
): Document {
  return { platform: 'youtube', externalId, type, durationSec, raw }
}

const UPLOAD_RAW = { snippet: { liveBroadcastContent: 'none' } }
const LEGACY_RAW = { snippet: {} }
const ENDED_BROADCAST_RAW = {
  snippet: { liveBroadcastContent: 'none' },
  liveStreamingDetails: { actualEndTime: '2026-01-15T12:03:00Z' },
}

async function typesById(collection: Collection<Document>): Promise<Record<string, string>> {
  const rows = await collection.find({}).toArray()
  return Object.fromEntries(rows.map((row) => [row.externalId, row.type]))
}

describe('migrateYoutubeTypes', () => {
  it('mirrors the classifier constants in src', () => {
    expect(SHORTS_MAX_DURATION_SEC).toBe(SRC_SHORTS_MAX_DURATION_SEC)
    expect(LIVE_OR_UPCOMING_STATES).toEqual(SRC_LIVE_OR_UPCOMING_STATES)
  })

  it('types every stored broadcast that is not yet a vod as vod, including earlier shorts', async () => {
    const collection = scratchCollection()
    await collection.insertMany([
      youtubeRow('ended-short', 'short', SHORT_SEC, ENDED_BROADCAST_RAW),
      youtubeRow('ended-video', 'video', LONG_SEC, ENDED_BROADCAST_RAW),
      youtubeRow('live', 'video', 0, { snippet: { liveBroadcastContent: 'live' } }),
      youtubeRow('upcoming', 'video', 0, { snippet: { liveBroadcastContent: 'upcoming' } }),
      youtubeRow('already-vod', 'vod', LONG_SEC, ENDED_BROADCAST_RAW),
      youtubeRow('long-upload', 'video', LONG_SEC, UPLOAD_RAW),
      { ...youtubeRow('twitch-row', 'clip', SHORT_SEC, ENDED_BROADCAST_RAW), platform: 'twitch' },
    ])

    const result = await migrateYoutubeTypes(collection)

    expect(result.vod).toEqual({ matched: 4, modified: 4 })
    expect(await typesById(collection)).toMatchObject({
      'ended-short': 'vod',
      'ended-video': 'vod',
      live: 'vod',
      upcoming: 'vod',
      'already-vod': 'vod',
      'long-upload': 'video',
      'twitch-row': 'clip',
    })
  })

  it('types 1-180 s uploads as shorts and never a broadcast, a zero duration or a long upload', async () => {
    const collection = scratchCollection()
    await collection.insertMany([
      youtubeRow('short-upload', 'video', SHORT_SEC, UPLOAD_RAW),
      youtubeRow('ceiling-upload', 'video', SHORTS_MAX_DURATION_SEC, UPLOAD_RAW),
      youtubeRow('legacy-short-upload', 'video', SHORT_SEC, LEGACY_RAW),
      youtubeRow('zero-upload', 'video', 0, UPLOAD_RAW),
      youtubeRow('long-upload', 'video', SHORTS_MAX_DURATION_SEC + 1, UPLOAD_RAW),
      youtubeRow('short-broadcast', 'video', SHORT_SEC, ENDED_BROADCAST_RAW),
      { ...youtubeRow('twitch-row', 'video', SHORT_SEC, UPLOAD_RAW), platform: 'twitch' },
    ])

    const result = await migrateYoutubeTypes(collection)

    expect(result.shorts).toEqual({ matched: 3, modified: 3 })
    expect(await typesById(collection)).toMatchObject({
      'short-upload': 'short',
      'ceiling-upload': 'short',
      'legacy-short-upload': 'short',
      'zero-upload': 'video',
      'long-upload': 'video',
      'short-broadcast': 'vod',
      'twitch-row': 'video',
    })
  })

  it('changes nothing on a second pass', async () => {
    const collection = scratchCollection()
    await collection.insertMany([
      youtubeRow('ended-short', 'short', SHORT_SEC, ENDED_BROADCAST_RAW),
      youtubeRow('short-upload', 'video', SHORT_SEC, UPLOAD_RAW),
    ])
    await migrateYoutubeTypes(collection)

    const second = await migrateYoutubeTypes(collection)

    expect(second).toEqual({
      vod: { matched: 0, modified: 0 },
      shorts: { matched: 0, modified: 0 },
    })
  })
})
