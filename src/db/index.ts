import {
  MongoServerError,
  type Collection,
  type Db,
  type MongoClient,
  type ObjectId,
} from 'mongodb'
import { env } from '@/env'
import { createClient } from '@/db/client'
import { createIndexes, TIMESERIES_COLLECTIONS } from '@/db/indexes'
import type { WeeklySlot } from '@/lib/collab/overlap'
import type { PersonaProfile } from '@/lib/persona/schema'

export interface CreatorDoc {
  _id: ObjectId
  userId: string
  displayName: string
  timezone: string
  platforms: string[]
  createdAt: Date
}

/** What Claude read from the persona's free-text schedule, and the text it read (#41). */
export interface PersonaScheduleSlots {
  readonly sourceText: string
  readonly timeZone: string
  /** Empty when the text states no hours. */
  readonly slots: readonly WeeklySlot[]
}

export interface PersonaProfileDoc {
  _id: ObjectId
  creatorId: string
  archetype: string
  timezone: string
  data: PersonaProfile
  /** A persona save leaves this alone: its source text says when it is out of date. */
  scheduleSlots?: PersonaScheduleSlots
  createdAt: Date
  updatedAt: Date
}

export interface Creator {
  id: string
  userId: string
  displayName: string
  timezone: string
  platforms: string[]
  createdAt: Date
}

export type Platform = 'twitch' | 'youtube' | 'tiktok' | 'instagram'
export type PlatformAccountStatus = 'active' | 'reauth_required' | 'disconnected'
export type ContentType = 'video' | 'short' | 'vod' | 'clip' | 'stream'

export interface RaidSubscriptionState {
  id: string
  // Twitch's own word for a live one, or revoked once Twitch says so.
  status: 'enabled' | 'webhook_callback_verification_pending' | 'revoked'
  // Tells whether the subscription was made with the current signing key.
  secretFingerprint: string
}

export interface PlatformAccountDoc {
  _id: ObjectId
  creatorId: string // hex string per repo ObjectId contract
  platform: Platform
  externalId: string
  handle: string
  accessToken: string // encrypted v1: format — NEVER plaintext
  refreshToken?: string // encrypted
  tokenExpiresAt?: Date
  scopes: string[]
  status: PlatformAccountStatus
  linkedAt: Date
  lastSyncAt?: Date
  uploadsPlaylistId?: string
  // Set while one raid request is in flight, so a double click sends Twitch one
  // request instead of two (src/lib/raids/commands.ts). Lapses on its own.
  raidClaimedAt?: Date
  // The channel.raid EventSub subscription as last seen; the daily cron corrects it.
  raidSubscription?: RaidSubscriptionState
}

export interface ContentItemDoc {
  _id: ObjectId
  creatorId: string
  platform: Platform
  type: ContentType
  externalId: string
  title: string
  publishedAt: Date
  url: string
  thumbnailUrl?: string
  durationSec?: number
  raw: unknown // verbatim provider item, pre-validation (unknown fields kept)
  firstSeenAt: Date
  lastSyncAt: Date
}

// metricSnapshots is a native MongoDB time-series collection wherever
// ensureTimeseries (below) made it, but a plain one in production: code must be
// correct on both kinds. Time-series collections support NO unique
// indexes and no upserts — write-path idempotency here is a
// query-before-insert design, owned by the ingestion tasks, not this file.
export interface MetricSnapshotDoc {
  capturedAt: Date // timeField
  meta: {
    creatorId: string
    platform: Platform
    scope: 'channel' | 'item'
    itemExternalId?: string
  }
  metrics: {
    views?: number
    likes?: number
    comments?: number
    shares?: number
    followers?: number
    subscribers?: number
    subPoints?: number
    watchTimeMin?: number
    avgViewDurationSec?: number
    ccv?: number
    // ORCHESTRATOR AMENDMENT (W1 T9): the YouTube Analytics reports.query
    // day-series exposes this as a day-delta metric (subscribers gained
    // that day, can be negative) — distinct from `subscribers`, the
    // point-in-time channel total from channels.list statistics.
    subscribersGained?: number
  }
}

// One raid Twitch accepted. `startedAt` is when it was QUEUED: nothing here
// says the raid fired, only the Channel Raid EventSub event would (#42).
export interface RaidLogDoc {
  _id: ObjectId
  creatorId: string
  toBroadcasterId: string
  toLogin: string
  viewersAtStart: number
  startedAt: Date
  canceledAt?: Date
}

// One raid Twitch told us about; written only by /api/eventsub/twitch.
export interface IncomingRaidDoc {
  _id: string // Twitch's message id: a redelivery finds it taken
  creatorId: string
  fromBroadcasterId: string
  fromLogin: string // untrusted text
  viewers: number
  receivedAt: Date
}

// One "don't suggest" choice: one row per creator and channel.
export interface RaidExclusionDoc {
  _id: string // `<creatorId>:<broadcasterId>`: one row even without our index
  creatorId: string
  broadcasterId: string
  createdAt: Date
}

// Time-series or plain, like metricSnapshots, so no upserts and no unique
// indexes either. One row per listed raid candidate per page open; the collab
// finder (#41) reads it.
export interface ChannelSightingDoc {
  seenAt: Date // timeField
  meta: {
    creatorId: string
    broadcasterId: string
  }
  login: string
  gameId: string
  categoryName: string
  viewers: number
  language: string
}

const globalForMongo = globalThis as unknown as { mongoClient?: MongoClient }

// The driver closes a client's topology for good when its first server
// selection fails, and every later call on that client fails at once even with
// the database back. A closed client therefore leaves the cache, and the next
// call here gets a new one. Losing a server after a good connect closes nothing.
export function getClient(): MongoClient {
  if (globalForMongo.mongoClient) return globalForMongo.mongoClient
  const client = createClient(env.MONGODB_URI)
  client.once('topologyClosed', () => {
    if (globalForMongo.mongoClient === client) globalForMongo.mongoClient = undefined
  })
  globalForMongo.mongoClient = client
  return client
}

export function getDb(): Db {
  return getClient().db(env.MONGODB_DB)
}

export function collections(): {
  creators: Collection<CreatorDoc>
  personaProfiles: Collection<PersonaProfileDoc>
  platformAccounts: Collection<PlatformAccountDoc>
  contentItems: Collection<ContentItemDoc>
  metricSnapshots: Collection<MetricSnapshotDoc>
  raidLog: Collection<RaidLogDoc>
  raidExclusions: Collection<RaidExclusionDoc>
  incomingRaids: Collection<IncomingRaidDoc>
  channelSightings: Collection<ChannelSightingDoc>
} {
  const db = getDb()
  return {
    creators: db.collection<CreatorDoc>('creators'),
    personaProfiles: db.collection<PersonaProfileDoc>('personaProfiles'),
    platformAccounts: db.collection<PlatformAccountDoc>('platformAccounts'),
    contentItems: db.collection<ContentItemDoc>('contentItems'),
    metricSnapshots: db.collection<MetricSnapshotDoc>('metricSnapshots'),
    raidLog: db.collection<RaidLogDoc>('raidLog'),
    raidExclusions: db.collection<RaidExclusionDoc>('raidExclusions'),
    incomingRaids: db.collection<IncomingRaidDoc>('incomingRaids'),
    channelSightings: db.collection<ChannelSightingDoc>('channelSightings'),
  }
}

export function toCreator(doc: CreatorDoc): Creator {
  return {
    id: doc._id.toHexString(),
    userId: doc.userId,
    displayName: doc.displayName,
    timezone: doc.timezone,
    platforms: doc.platforms,
    createdAt: doc.createdAt,
  }
}

// The time-series collections come first: a secondary index on a missing one
// would auto-create it as a plain collection.
export async function ensureIndexes(): Promise<void> {
  await ensureTimeseries()
  await createIndexes(getDb())
}

const NAMESPACE_EXISTS_ERROR_CODE = 48

function isNamespaceExistsError(error: unknown): boolean {
  return error instanceof MongoServerError && error.code === NAMESPACE_EXISTS_ERROR_CODE
}

// Creates every native time-series collection that is missing; an existing
// plain one is accepted as it is. Idempotent AND
// concurrency-safe: a listCollections pre-check would leave a
// check-then-create window where two concurrent callers (parallel vitest
// workers, simultaneous `just db-indexes` runs) both see "absent" and one
// crashes — so this creates unconditionally and swallows only
// NamespaceExists, the server's own "already created" verdict.
export async function ensureTimeseries(): Promise<void> {
  for (const { name, options } of TIMESERIES_COLLECTIONS) {
    try {
      await getDb().createCollection(name, options)
    } catch (error) {
      if (!isNamespaceExistsError(error)) {
        throw error
      }
    }
  }
}
