import { randomUUID } from 'node:crypto'
import { MongoClient, ObjectId, type Db } from 'mongodb'
import type { PlatformAccountStatus } from '@/db'
import type { PersonaProfile } from '@/lib/persona/schema'

const E2E_MONGO_URI = 'mongodb://127.0.0.1:27097'
const E2E_MONGO_DB = 'creator-coach-e2e'
const SESSION_LIFETIME_MS = 24 * 60 * 60 * 1000

const client = new MongoClient(E2E_MONGO_URI)
let connected: Promise<MongoClient> | undefined

async function db(): Promise<Db> {
  connected ??= client.connect()
  await connected
  return client.db(E2E_MONGO_DB)
}

export interface SeededSession {
  readonly sessionToken: string
  readonly userId: string
}

// Session shape must match `@auth/mongodb-adapter`'s read path exactly:
// - `getSessionAndUser` finds the session by plain `{ sessionToken }` match.
// - `format.from(session)` calls `session.userId.toHexString()` when converting the
//   read doc to the plain session object — this REQUIRES userId to be a BSON ObjectId
//   instance; a stored hex string would throw at that call.
// (verified: node_modules/.pnpm/@auth+mongodb-adapter@3.11.3_mongodb@7.10.0/node_modules/@auth/mongodb-adapter/index.js:85-89)
export async function seedSession(): Promise<SeededSession> {
  const database = await db()
  const userObjectId = new ObjectId()
  await database.collection('users').insertOne({
    _id: userObjectId,
    name: 'E2E Creator',
    email: 'e2e-creator@example.com',
    emailVerified: null,
  })
  const sessionToken = randomUUID()
  await database.collection('sessions').insertOne({
    sessionToken,
    userId: userObjectId,
    expires: new Date(Date.now() + SESSION_LIFETIME_MS),
  })
  return { sessionToken, userId: userObjectId.toHexString() }
}

export async function countSessions(userId: string): Promise<number> {
  const database = await db()
  return database.collection('sessions').countDocuments({ userId: new ObjectId(userId) })
}

export async function seedCreator(userId: string): Promise<string> {
  const database = await db()
  const creatorId = new ObjectId()
  await database.collection('creators').insertOne({
    _id: creatorId,
    userId,
    displayName: 'E2E Creator',
    timezone: 'UTC',
    platforms: ['twitch'],
    createdAt: new Date(),
  })
  return creatorId.toHexString()
}

const VALID_PERSONA_PROFILE: PersonaProfile = {
  identity: { mainDraw: 'community heart', archetype: 'community-heart' },
  contentPillars: {
    anchor: { name: 'CS2', mode: 'ranked + squad nights' },
    rotation: ['Valorant'],
  },
  voice: {
    toneWords: ['calm'],
    sampleLines: ['gg'],
    dos: ['uplift'],
    donts: ['rage'],
    wildcardDial: 6,
  },
  philosophy: { values: ['care'], statement: 'people first' },
  audience: { description: 'the campfire', servesWho: 'regulars' },
  constraints: {
    timezone: 'Europe/London',
    weeklySchedule: 'eves',
    collabAvailability: 'weekends',
  },
  sustainability: {
    energyPatterns: 'morning low',
    burnoutTriggers: ['over-streaming'],
    restNeeds: '1 day/wk',
  },
  platforms: { primary: { type: 'twitch', handle: 'x' }, clipTargets: ['tiktok'] },
}

export async function seedPersona(creatorId: string): Promise<void> {
  const database = await db()
  const now = new Date()
  await database.collection('personaProfiles').insertOne({
    _id: new ObjectId(),
    creatorId,
    archetype: VALID_PERSONA_PROFILE.identity.archetype,
    timezone: VALID_PERSONA_PROFILE.constraints.timezone,
    data: VALID_PERSONA_PROFILE,
    createdAt: now,
    updatedAt: now,
  })
}

export async function findPersonaProfile(creatorId: string): Promise<{ creatorId: string } | null> {
  const database = await db()
  return database.collection<{ creatorId: string }>('personaProfiles').findOne({ creatorId })
}

export interface StoredAccount {
  readonly externalId: string
  readonly handle: string
  readonly status: PlatformAccountStatus
  readonly accessToken: string
  readonly refreshToken?: string
}

export async function findYouTubeAccount(creatorId: string): Promise<StoredAccount | null> {
  const database = await db()
  return database
    .collection<StoredAccount & { creatorId: string; platform: string }>('platformAccounts')
    .findOne({ creatorId, platform: 'youtube' })
}

const DAY_MS = 24 * 60 * 60 * 1000
const MIDDAY_OFFSET_MS = 12 * 60 * 60 * 1000
const MINUTE_MS = 60 * 1000
const FIRST_CLIP_MS = Date.UTC(2026, 0, 1)

// Placeholder only: the dashboard read path never decrypts tokens, and
// un-prefixed values pass through token-crypto as legacy plaintext.
const PLACEHOLDER_TOKEN = 'e2e-placeholder-token'

export async function seedPlatformAccount(
  creatorId: string,
  platform: 'twitch' | 'youtube',
  handle: string,
  status: PlatformAccountStatus = 'active',
  externalId = `${platform}-${randomUUID()}`,
): Promise<void> {
  const database = await db()
  await database.collection('platformAccounts').insertOne({
    _id: new ObjectId(),
    creatorId,
    platform,
    externalId,
    handle,
    accessToken: PLACEHOLDER_TOKEN,
    scopes: [],
    status,
    linkedAt: new Date(),
  })
}

// One channel-scope snapshot per UTC day, ending today, with metrics produced
// by `metricsForDay(dayIndex)` (0 = oldest day).
export async function seedChannelDays(
  creatorId: string,
  platform: 'twitch' | 'youtube',
  days: number,
  metricsForDay: (dayIndex: number) => Record<string, number>,
): Promise<void> {
  const database = await db()
  const now = new Date()
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  const docs = Array.from({ length: days }, (_, dayIndex) => ({
    capturedAt: new Date(todayUtc - (days - 1 - dayIndex) * DAY_MS + MIDDAY_OFFSET_MS),
    meta: { creatorId, platform, scope: 'channel' },
    metrics: metricsForDay(dayIndex),
  }))
  await database.collection('metricSnapshots').insertMany(docs)
}

export interface SeedContentItem {
  readonly platform: 'twitch' | 'youtube'
  readonly type: 'video' | 'short' | 'vod' | 'clip'
  readonly title: string
  readonly publishedAt: Date
}

/** One contentItems doc; returns its externalId for item-scope snapshots. */
export async function seedContentItem(creatorId: string, item: SeedContentItem): Promise<string> {
  const database = await db()
  const externalId = `${item.platform}-item-${randomUUID()}`
  const now = new Date()
  await database.collection('contentItems').insertOne({
    _id: new ObjectId(),
    creatorId,
    platform: item.platform,
    type: item.type,
    externalId,
    title: item.title,
    publishedAt: item.publishedAt,
    url: `https://example.com/${externalId}`,
    raw: {},
    firstSeenAt: now,
    lastSyncAt: now,
  })
  return externalId
}

/** Many clips in one write, one minute apart: "Clip 1" is the oldest. */
export async function seedClips(creatorId: string, count: number): Promise<void> {
  const database = await db()
  const now = new Date()
  await database.collection('contentItems').insertMany(
    Array.from({ length: count }, (_, index) => ({
      _id: new ObjectId(),
      creatorId,
      platform: 'twitch',
      type: 'clip',
      externalId: `twitch-item-${randomUUID()}`,
      title: `Clip ${index + 1}`,
      publishedAt: new Date(FIRST_CLIP_MS + index * MINUTE_MS),
      url: 'https://example.com/clip',
      raw: {},
      firstSeenAt: now,
      lastSyncAt: now,
    })),
  )
}

// One item-scope snapshot per UTC day, ending today — the shape the daily
// syncMetrics pass writes.
export async function seedItemDays(
  creatorId: string,
  platform: 'twitch' | 'youtube',
  itemExternalId: string,
  days: number,
  metricsForDay: (dayIndex: number) => Record<string, number>,
): Promise<void> {
  const database = await db()
  const now = new Date()
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  const docs = Array.from({ length: days }, (_, dayIndex) => ({
    capturedAt: new Date(todayUtc - (days - 1 - dayIndex) * DAY_MS + MIDDAY_OFFSET_MS),
    meta: { creatorId, platform, scope: 'item', itemExternalId },
    metrics: metricsForDay(dayIndex),
  }))
  await database.collection('metricSnapshots').insertMany(docs)
}

/** One item-scope snapshot taken `ageDays` days ago. */
export async function seedItemReading(
  creatorId: string,
  platform: 'twitch' | 'youtube',
  itemExternalId: string,
  ageDays: number,
  metrics: Record<string, number>,
): Promise<void> {
  const database = await db()
  await database.collection('metricSnapshots').insertOne({
    capturedAt: new Date(Date.now() - ageDays * DAY_MS),
    meta: { creatorId, platform, scope: 'item', itemExternalId },
    metrics,
  })
}

const SEEDED_COLLECTIONS = [
  'users',
  'sessions',
  'accounts',
  'creators',
  'personaProfiles',
  'platformAccounts',
  'contentItems',
  'metricSnapshots',
  'channelSightings',
  'raidLog',
  'raidExclusions',
  'incomingRaids',
]

// Empties rather than drops, so the collections keep the indexes and the
// time-series shape start-server.mjs gave them.
export async function wipe(): Promise<void> {
  const database = await db()
  await Promise.all(SEEDED_COLLECTIONS.map((name) => database.collection(name).deleteMany({})))
}
