import type { Db } from 'mongodb'

// Pure module (no env import) so tests/globalSetup.ts can build the same
// indexes as ensureIndexes() before any vitest worker runs.
// scripts/db-indexes.mjs mirrors these lists for prod ops — keep them in sync.

export interface IndexSpec {
  readonly collection: string
  readonly key: Readonly<Record<string, 1 | -1>>
}

export const UNIQUE_INDEXES: readonly IndexSpec[] = [
  { collection: 'creators', key: { userId: 1 } },
  { collection: 'personaProfiles', key: { creatorId: 1 } },
  { collection: 'platformAccounts', key: { creatorId: 1, platform: 1 } },
  { collection: 'contentItems', key: { platform: 1, externalId: 1 } },
]

/**
 * Read-path indexes. `metricSnapshots` is a native time-series collection: it
 * takes secondary indexes on meta subfields and the time field, never a unique
 * one — so it must already exist as time-series before this list is built,
 * or createIndex would auto-create it as a plain collection.
 */
export const NON_UNIQUE_INDEXES: readonly IndexSpec[] = [
  // /content's creator-scoped, newest-first bounded find (and the daily
  // ingest's recent-items read).
  { collection: 'contentItems', key: { creatorId: 1, publishedAt: -1 } },
  // Per-item snapshot reads: the latest-metrics phases and the item series.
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
]

export async function createIndexes(db: Db): Promise<void> {
  for (const { collection, key } of UNIQUE_INDEXES) {
    await db.collection(collection).createIndex(key, { unique: true })
  }
  for (const { collection, key } of NON_UNIQUE_INDEXES) {
    await db.collection(collection).createIndex(key)
  }
}
