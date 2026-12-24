// @ts-check
// The one source of the MongoDB index lists and the time-series collections.
// Plain .mjs so plain node can import it (scripts/db-indexes.mjs,
// tests/e2e/start-server.mjs) without TypeScript, @t3-oss/env or Next.
// src/db/indexes.ts re-exports what the app and the test setup use:
// DEFAULT_DB_NAME, TIMESERIES_COLLECTIONS, UNIQUE_INDEXES and createIndexes.

import { MongoServerError } from 'mongodb'

/** @typedef {import('./indexes').IndexSpec} IndexSpec */

/** The database when MONGODB_DB is unset, for the app and the index script. */
export const DEFAULT_DB_NAME = 'creator-coach'

/**
 * Native time-series collections. Each must be created before anything inserts
 * into it or indexes it: MongoDB would auto-create a missing one plain, and
 * cannot convert it. A plain one is accepted, so code must be correct on both.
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

/**
 * A production deploy normally builds these before its code is live, so a new
 * one must also accept the writes of the version it replaces. The build can
 * fail and the deploy goes on, so the new code must be correct without them
 * too: see src/db/writable.ts.
 *
 * @type {readonly IndexSpec[]}
 */
export const UNIQUE_INDEXES = [
  { collection: 'creators', key: { userId: 1 } },
  { collection: 'personaProfiles', key: { creatorId: 1 } },
  { collection: 'platformAccounts', key: { creatorId: 1, platform: 1 } },
  { collection: 'contentItems', key: { platform: 1, externalId: 1 } },
  { collection: 'raidExclusions', key: { creatorId: 1, broadcasterId: 1 } },
  // One user per Twitch account: src/lib/auth-adapter.ts handles the sign-in
  // this turns away, and without it signs people in as it did before. Rows
  // stored twice keep it from being built until a person removes one. The one
  // exception to the rule above: it refuses the version before it a second row
  // for an account (two first sign-ins at once, or a row whose user is gone).
  // After two sign-ins at once a retry succeeds; the row waits for the new code.
  { collection: 'accounts', key: { provider: 1, providerAccountId: 1 } },
  // One Twitch account per user. Sign-in keeps to that without the index too;
  // a user stored with two keeps it from being built, and is left as they are.
  { collection: 'accounts', key: { userId: 1, provider: 1 } },
]

/**
 * Read-path indexes. `metricSnapshots` and `channelSightings` can be native
 * time-series collections: those take secondary indexes on meta subfields and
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
 * building every index above; the app never drops an index. A production deploy
 * normally drops them before its code is live, so a replacement must also serve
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
 * TIMESERIES_COLLECTIONS must already exist. An index the server refuses does
 * not keep the others from being built: the first error is thrown at the end.
 * Any other error is not about one index, and stops it at once.
 *
 * @param {import('mongodb').Db} db
 * @param {(name: string, error?: MongoServerError) => void} [onResult] called with `collection.indexName`
 * @returns {Promise<void>}
 */
export async function createIndexes(db, onResult) {
  const specs = [
    ...UNIQUE_INDEXES.map((spec) => ({ ...spec, options: { unique: true } })),
    ...NON_UNIQUE_INDEXES.map((spec) => ({ ...spec, options: {} })),
  ]
  /** @type {MongoServerError | undefined} */
  let firstError
  for (const { collection, key, options } of specs) {
    // The name the server gives it.
    const name = `${collection}.${Object.entries(key).flat().join('_')}`
    try {
      await db.collection(collection).createIndex(key, options)
      onResult?.(name)
    } catch (error) {
      if (!(error instanceof MongoServerError)) throw error
      firstError ??= error
      onResult?.(name, error)
    }
  }
  if (firstError) throw firstError
}
