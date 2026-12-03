// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { getDb } from '@/db'

// Never calls ensureIndexes(): the unique indexes must already exist when a
// worker starts. Without them, a parallel suite's concurrent upserts insert
// duplicate creators, and the next ensureIndexes() then fails with E11000
// (issue #70). Run in isolation, this file proves globalSetup built them.
const EXPECTED_UNIQUE_INDEXES = [
  { collection: 'creators', key: { userId: 1 } },
  { collection: 'personaProfiles', key: { creatorId: 1 } },
  { collection: 'platformAccounts', key: { creatorId: 1, platform: 1 } },
  { collection: 'contentItems', key: { platform: 1, externalId: 1 } },
] as const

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
