import { MongoServerError } from 'mongodb'
import { getDb } from '@/db'
import { UNIQUE_INDEXES } from '@/db/indexes'

/** Collections whose inserts are only right with their unique index. */
export type GuardedCollection = 'personaProfiles' | 'platformAccounts' | 'contentItems'

/** Sign-in goes on without the index on `accounts`, so its inserts are not guarded. */
type IndexedCollection = GuardedCollection | 'accounts'

const NAMESPACE_NOT_FOUND = 26

/** The database lacks the unique index this write relies on. The text is fixed: safe to log. */
export class CollectionNotWritableError extends Error {
  override readonly name = 'CollectionNotWritableError'

  constructor(collection: GuardedCollection) {
    super(`${collection} lacks the unique index its writes rely on: run \`just db-indexes\``)
  }
}

const verified = new Set<GuardedCollection>()

type IndexState = 'missing' | 'listed' | 'finished'

/**
 * An index still being built is listed like a finished one, but duplicates get
 * in. Only $collStats tells, and a shared Atlas tier may refuse it: then the
 * index stays `listed`.
 */
async function buildState(name: IndexedCollection, indexName: unknown): Promise<IndexState> {
  try {
    const [stats] = await getDb()
      .collection(name)
      .aggregate([{ $collStats: { storageStats: {} } }])
      .toArray()
    const unfinished: readonly unknown[] = stats?.storageStats?.indexBuilds ?? []
    return unfinished.includes(indexName) ? 'missing' : 'finished'
  } catch (error) {
    if (error instanceof MongoServerError) return 'listed'
    throw error
  }
}

async function uniqueIndexState(name: IndexedCollection): Promise<IndexState> {
  const wanted = JSON.stringify(UNIQUE_INDEXES.find(({ collection }) => collection === name)?.key)
  try {
    const index = (await getDb().collection(name).indexes()).find(
      ({ key, unique, sparse, partialFilterExpression }) =>
        JSON.stringify(key) === wanted && unique && !sparse && !partialFilterExpression,
    )
    return index ? await buildState(name, index.name) : 'missing'
  } catch (error) {
    if (error instanceof MongoServerError && error.code === NAMESPACE_NOT_FOUND) return 'missing'
    throw error
  }
}

/** Whether the unique index is there now. Asks the database every time, and remembers nothing. */
export async function hasUniqueIndex(name: IndexedCollection): Promise<boolean> {
  return (await uniqueIndexState(name)) !== 'missing'
}

/**
 * Call before an insert or upsert into these collections: throws
 * CollectionNotWritableError where the database cannot keep it right. It asks
 * the database, because a deploy goes on without its index step, and creates
 * nothing. Only a finished index is remembered, so a later fix is picked up.
 */
export async function assertWritable(...names: readonly GuardedCollection[]): Promise<void> {
  for (const name of names) {
    if (verified.has(name)) continue
    const state = await uniqueIndexState(name)
    if (state === 'missing') throw new CollectionNotWritableError(name)
    if (state === 'finished') verified.add(name)
  }
}
