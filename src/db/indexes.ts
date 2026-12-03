import type { Db } from 'mongodb'

// Pure module (no env import) so tests/globalSetup.ts can build the same
// indexes as ensureIndexes() before any vitest worker runs.
// scripts/db-indexes.mjs mirrors this list for prod ops — keep the two in sync.

export interface UniqueIndexSpec {
  readonly collection: string
  readonly key: Readonly<Record<string, 1>>
}

export const UNIQUE_INDEXES: readonly UniqueIndexSpec[] = [
  { collection: 'creators', key: { userId: 1 } },
  { collection: 'personaProfiles', key: { creatorId: 1 } },
  { collection: 'platformAccounts', key: { creatorId: 1, platform: 1 } },
  { collection: 'contentItems', key: { platform: 1, externalId: 1 } },
]

export async function createUniqueIndexes(db: Db): Promise<void> {
  for (const { collection, key } of UNIQUE_INDEXES) {
    await db.collection(collection).createIndex(key, { unique: true })
  }
}
