// @ts-check
// The one source of the MongoDB index lists and the time-series collections.
// Plain .mjs so plain node can import it (scripts/db-indexes.mjs,
// tests/e2e/start-server.mjs) without TypeScript, @t3-oss/env or Next.
// src/db/indexes.ts re-exports what the app and the test setup use:
// DEFAULT_DB_NAME, TIMESERIES_COLLECTIONS, assertTimeseriesCollections and
// createIndexes.

/** @typedef {import('./indexes').IndexSpec} IndexSpec */

/** The database when MONGODB_DB is unset, for the app and the index script. */
export const DEFAULT_DB_NAME = 'creator-coach'

/**
 * Native time-series collections. Each must be created before anything inserts
 * into it or indexes it: MongoDB would auto-create a missing one plain.
 *
 * @type {readonly { readonly name: string, readonly options: import('mongodb').CreateCollectionOptions }[]}
 */
export const TIMESERIES_COLLECTIONS = [
  {
    name: 'metricSnapshots',
    options: { timeseries: { timeField: 'capturedAt', metaField: 'meta', granularity: 'hours' } },
  },
  // The raid finder's sightings (#40), read by the collab finder (#41).
  {
    name: 'channelSightings',
    options: { timeseries: { timeField: 'seenAt', metaField: 'meta', granularity: 'hours' } },
  },
]

/** Names collections only, so `scripts/db-indexes.mjs` may print its message. */
export class PlainTimeseriesCollectionError extends Error {
  /** @param {readonly string[]} names */
  constructor(names) {
    super(
      `${names.join(', ')}: not a time-series collection, and MongoDB cannot convert it. ` +
        'Something wrote to it before `just db-indexes` ran on this database. ' +
        'Move its rows out, drop it, then run `just db-indexes` again.',
    )
    this.name = 'PlainTimeseriesCollectionError'
  }
}

/**
 * Throws when a collection in TIMESERIES_COLLECTIONS exists as another type,
 * which an insert into the missing collection causes. MongoDB cannot convert
 * it, so what happens to its rows is a person's call. Reads only.
 *
 * @param {import('mongodb').Db} db
 * @returns {Promise<void>}
 */
export async function assertTimeseriesCollections(db) {
  const existing = await db.listCollections().toArray()
  const wrong = TIMESERIES_COLLECTIONS.map(({ name }) => name).filter((name) =>
    existing.some((found) => found.name === name && found.type !== 'timeseries'),
  )
  if (wrong.length === 0) return
  throw new PlainTimeseriesCollectionError(wrong)
}

/**
 * A production deploy builds these before its code is live, so a new one must
 * also accept the writes of the version it replaces.
 *
 * @type {readonly IndexSpec[]}
 */
export const UNIQUE_INDEXES = [
  { collection: 'creators', key: { userId: 1 } },
  { collection: 'personaProfiles', key: { creatorId: 1 } },
  { collection: 'platformAccounts', key: { creatorId: 1, platform: 1 } },
  { collection: 'contentItems', key: { platform: 1, externalId: 1 } },
  { collection: 'raidExclusions', key: { creatorId: 1, broadcasterId: 1 } },
  // Twitch may deliver one raid more than once; this keeps the first (#42).
  { collection: 'incomingRaids', key: { messageId: 1 } },
]

/**
 * Read-path indexes. `metricSnapshots` and `channelSightings` are native
 * time-series collections: they take secondary indexes on meta subfields and
 * the time field, never a unique one — so they must already exist as
 * time-series before this list is built, or createIndex would auto-create them
 * as plain collections.
 *
 * @type {readonly IndexSpec[]}
 */
export const NON_UNIQUE_INDEXES = [
  // /content's creator-scoped, newest-first bounded find (and the daily
  // ingest's recent-items read).
  { collection: 'contentItems', key: { creatorId: 1, publishedAt: -1, _id: -1 } },
  // The raid finder's "raided recently" read, newest first (#40).
  { collection: 'raidLog', key: { creatorId: 1, startedAt: -1 } },
  // The raid finder's "raided you" read, newest first (#42).
  { collection: 'incomingRaids', key: { creatorId: 1, receivedAt: -1 } },
  // The collab finder's 30-day read of one creator's sightings (#41).
  { collection: 'channelSightings', key: { 'meta.creatorId': 1, seenAt: -1 } },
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

/**
 * Indexes an earlier version of the lists above built and a later one
 * replaced, by server name. Only scripts/db-indexes.mjs drops them, after
 * building their replacements; the app never drops an index. A production
 * deploy drops them before its code is live, so a replacement must also serve
 * the reads of the version it replaces.
 *
 * @type {readonly { readonly collection: string, readonly name: string }[]}
 */
export const SUPERSEDED_INDEXES = [
  // Replaced by the read index that ends in _id.
  { collection: 'contentItems', name: 'creatorId_1_publishedAt_-1' },
]

/**
 * Builds UNIQUE_INDEXES and NON_UNIQUE_INDEXES. Every collection in
 * TIMESERIES_COLLECTIONS must already exist.
 *
 * @param {import('mongodb').Db} db
 * @param {(name: string) => void} [onCreated] called with `collection.indexName`
 * @returns {Promise<void>}
 */
export async function createIndexes(db, onCreated) {
  for (const { collection, key } of UNIQUE_INDEXES) {
    const name = await db.collection(collection).createIndex(key, { unique: true })
    onCreated?.(`${collection}.${name}`)
  }
  for (const { collection, key } of NON_UNIQUE_INDEXES) {
    const name = await db.collection(collection).createIndex(key)
    onCreated?.(`${collection}.${name}`)
  }
}
