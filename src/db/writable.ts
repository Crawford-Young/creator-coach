import { MongoServerError } from 'mongodb'
import { getDb } from '@/db'
import { UNIQUE_INDEXES } from '@/db/indexes'

/** Collections whose inserts are only right with their unique index. */
export type GuardedCollection = 'personaProfiles' | 'platformAccounts' | 'contentItems'

const NAMESPACE_NOT_FOUND = 26

/** The database lacks the unique index this write relies on. The text is fixed: safe to log. */
export class CollectionNotWritableError extends Error {
  override readonly name = 'CollectionNotWritableError'

  constructor(collection: GuardedCollection) {
    super(`${collection} lacks the unique index its writes rely on: run \`just db-indexes\``)
  }
}

const verified = new Set<GuardedCollection>()

async function hasUniqueIndex(name: GuardedCollection): Promise<boolean> {
  const wanted = JSON.stringify(UNIQUE_INDEXES.find(({ collection }) => collection === name)?.key)
  const collection = getDb().collection(name)
  try {
    const index = (await collection.indexes()).find(
      ({ key, unique, sparse, partialFilterExpression }) =>
        JSON.stringify(key) === wanted && unique && !sparse && !partialFilterExpression,
    )
    if (!index) return false
    // An index still being built is listed like a finished one, but duplicates get in.
    const [stats] = await collection.aggregate([{ $collStats: { storageStats: {} } }]).toArray()
    const unfinished: readonly unknown[] = stats?.storageStats?.indexBuilds ?? []
    return !unfinished.includes(index.name)
  } catch (error) {
    if (error instanceof MongoServerError && error.code === NAMESPACE_NOT_FOUND) return false
    throw error
  }
}

/**
 * Call before an insert or upsert into these collections: throws
 * CollectionNotWritableError where the database cannot keep it right. It asks
 * the database, because a deploy goes on without its index step, and creates
 * nothing. Only a pass is remembered, so a later fix is picked up.
 */
export async function assertWritable(...names: readonly GuardedCollection[]): Promise<void> {
  for (const name of names) {
    if (verified.has(name)) continue
    if (!(await hasUniqueIndex(name))) throw new CollectionNotWritableError(name)
    verified.add(name)
  }
}
