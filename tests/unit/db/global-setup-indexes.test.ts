// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { getDb } from '@/db'

// Never calls ensureIndexes(): the indexes must already exist when a
// worker starts. Without them, a parallel suite's concurrent upserts insert
// duplicate creators, and the next ensureIndexes() then fails with E11000
// (issue #70). Run in isolation, this file proves globalSetup built them.
const EXPECTED_UNIQUE_INDEXES = [
  { collection: 'creators', key: { userId: 1 } },
  { collection: 'personaProfiles', key: { creatorId: 1 } },
  { collection: 'platformAccounts', key: { creatorId: 1, platform: 1 } },
  { collection: 'contentItems', key: { platform: 1, externalId: 1 } },
  { collection: 'raidExclusions', key: { creatorId: 1, broadcasterId: 1 } },
  { collection: 'accounts', key: { provider: 1, providerAccountId: 1 } },
  { collection: 'accounts', key: { userId: 1, provider: 1 } },
] as const

// The /content read path (issues #73, #82): the item list's creator-scoped,
// newest-first find, and the per-item metricSnapshots reads. The time-series
// one is a plain secondary index — that collection takes no unique index.
const EXPECTED_NON_UNIQUE_INDEXES = [
  { collection: 'contentItems', key: { creatorId: 1, publishedAt: -1, _id: -1 } },
  { collection: 'raidLog', key: { creatorId: 1, startedAt: -1 } },
  { collection: 'incomingRaids', key: { creatorId: 1, receivedAt: -1 } },
  { collection: 'channelSightings', key: { 'meta.creatorId': 1, seenAt: -1 } },
  {
    collection: 'metricSnapshots',
    key: {
      'meta.creatorId': 1,
      'meta.scope': 1,
      'meta.platform': 1,
      'meta.itemExternalId': 1,
      capturedAt: -1,
    },
  },
] as const

describe('globalSetup non-unique indexes', () => {
  it.each(EXPECTED_NON_UNIQUE_INDEXES)(
    'pre-builds the $collection read index before any worker runs',
    async ({ collection, key }) => {
      const indexes = await getDb().collection(collection).indexes()

      const found = indexes.find((index) => JSON.stringify(index.key) === JSON.stringify(key))
      expect(found).toBeDefined()
      expect(found?.unique).toBeUndefined()
    },
  )
})

describe('globalSetup time-series collections', () => {
  it.each([
    { name: 'metricSnapshots', timeField: 'capturedAt' },
    { name: 'channelSightings', timeField: 'seenAt' },
  ])('pre-creates $name as time-series on $timeField', async ({ name, timeField }) => {
    const [found] = await getDb().listCollections({ name }, { nameOnly: false }).toArray()
    expect(found?.options?.timeseries).toMatchObject({ timeField, metaField: 'meta' })
  })
})

describe('globalSetup unique indexes', () => {
  it.each(EXPECTED_UNIQUE_INDEXES)(
    'pre-builds the unique $collection index before any worker runs',
    async ({ collection, key }) => {
      const db = getDb()
      const found = await db.listCollections({ name: collection }, { nameOnly: true }).toArray()
      expect(found).toHaveLength(1)

      const indexes = await db.collection(collection).indexes()
      expect(indexes).toContainEqual(expect.objectContaining({ key, unique: true }))
    },
  )
})
