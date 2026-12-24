import { MongoError } from 'mongodb'
import { collections, ensureTimeseries, type PlatformAccountDoc } from '@/db'
import { ReauthRequiredError } from '@/lib/connectors/token-refresh'
import {
  createHelixSession,
  getCategoryStreams,
  getContentLabels,
  getFollowedStreams,
  getOwnStream,
  recordOwnStream,
  type HelixSession,
  type LiveStream,
  type OwnStream,
  TwitchApiError,
  TwitchValidationError,
} from '@/lib/connectors/twitch'
import {
  compareRanked,
  INCOMING_RAID_WINDOW_MS,
  NEAR_EMPTY_MAX_VIEWERS,
  ownAudience,
  RECENT_RAID_WINDOW_MS,
  scoreCandidate,
  SIZE_RATIO_FLOOR,
  type CandidateScore,
  type IncomingRaid,
  type ReasonChip,
} from '@/lib/raids/score'
import { PENDING_RAID_WINDOW_MS } from '@/lib/raids/limits'
import { reportError } from '@/lib/report-error'

const HTTP_UNAUTHORIZED = 401
/** For all of a page's Twitch calls together. */
export const FINDER_TIMEOUT_MS = 15_000
const MAX_LISTED = 100

/** One listed row. Name, title, tags and category are untrusted text. */
export interface RaidCandidate {
  readonly broadcasterId: string
  readonly streamId: string
  readonly login: string
  readonly displayName: string
  readonly categoryName: string
  readonly title: string
  readonly tags: readonly string[]
  readonly viewers: number
  /** ISO 8601. */
  readonly startedAt: string
  readonly sizeRatio: number | null
  readonly chips: readonly ReasonChip[]
  /** Twitch's content classification labels; null means they could not be read. */
  readonly labels: readonly string[] | null
  readonly score: number
}

export interface PendingRaid {
  readonly toBroadcasterId: string
  readonly toLogin: string
  /** ISO 8601. */
  readonly startedAt: string
}

export interface ReadyRaidFinder {
  readonly status: 'ready'
  /** Null while you are offline. */
  readonly ownViewers: number | null
  readonly candidates: readonly RaidCandidate[]
  /** How many channels were ranked; more than `candidates` when the list was cut. */
  readonly poolSize: number
  /** Your category could not be read, so only followed channels are listed. */
  readonly isPartial: boolean
  readonly pendingRaid: PendingRaid | null
}

export interface UnavailableRaidFinder {
  readonly status: 'unavailable'
  /** `saved_data` when our own database failed; otherwise Twitch. */
  readonly cause?: 'saved_data'
}

export type RaidFinder = ReadyRaidFinder | UnavailableRaidFinder

/** Twitch refused the sign-in, even after a refresh. */
interface RefusedRaidFinder {
  readonly status: 'reauth'
}

interface RaidHistory {
  readonly lastRaidAt: ReadonlyMap<string, Date>
  readonly pendingRaid: PendingRaid | null
}

interface RankedStream extends CandidateScore {
  readonly stream: LiveStream
  readonly broadcasterId: string
  readonly viewers: number
}

/**
 * Lets one optional read fail without losing the page. A dead sign-in is not
 * optional: every raid action would fail too, so it goes on to the caller.
 */
export async function orNull<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read
  } catch (error) {
    if (error instanceof ReauthRequiredError) throw error
    reportError(error)
    return null
  }
}

/** A read of our own database that failed, so a page doesn't blame Twitch. */
class SavedDataError extends Error {}

export async function fromDatabase<T>(read: Promise<T>): Promise<T> {
  try {
    return await read
  } catch (cause) {
    throw new SavedDataError('Saved data could not be read', { cause })
  }
}

async function readRaidHistory(creatorId: string, now: Date): Promise<RaidHistory> {
  const since = new Date(now.getTime() - RECENT_RAID_WINDOW_MS)
  const raids = await collections()
    .raidLog.find({ creatorId, startedAt: { $gte: since }, canceledAt: { $exists: false } })
    .sort({ startedAt: -1 })
    .toArray()

  const lastRaidAt = new Map<string, Date>()
  for (const raid of raids) {
    if (!lastRaidAt.has(raid.toBroadcasterId)) lastRaidAt.set(raid.toBroadcasterId, raid.startedAt)
  }

  const [newest] = raids
  const isPending =
    newest !== undefined && now.getTime() - newest.startedAt.getTime() < PENDING_RAID_WINDOW_MS
  return {
    lastRaidAt,
    pendingRaid: isPending
      ? {
          toBroadcasterId: newest.toBroadcasterId,
          toLogin: newest.toLogin,
          startedAt: newest.startedAt.toISOString(),
        }
      : null,
  }
}

/** The newest raid from each channel that raided you lately. */
async function readIncomingRaids(
  creatorId: string,
  now: Date,
): Promise<ReadonlyMap<string, IncomingRaid>> {
  const since = new Date(now.getTime() - INCOMING_RAID_WINDOW_MS)
  const raids = await collections()
    .incomingRaids.find({ creatorId, receivedAt: { $gte: since } })
    .sort({ receivedAt: 1 })
    .toArray()
  return new Map(raids.map((raid) => [raid.fromBroadcasterId, raid]))
}

export async function readExcludedIds(creatorId: string): Promise<string[]> {
  const exclusions = await collections().raidExclusions.find({ creatorId }).toArray()
  return exclusions.map((exclusion) => exclusion.broadcasterId)
}

/** Null when the read failed; empty when there is no category to read. */
async function readCategoryStreams(
  account: PlatformAccountDoc,
  own: OwnStream | null,
  session: HelixSession,
): Promise<LiveStream[] | null> {
  if (!own || own.gameId === '') return []
  const minViewers = Math.max(
    NEAR_EMPTY_MAX_VIEWERS + 1,
    ownAudience(own.viewerCount) * SIZE_RATIO_FLOOR,
  )
  const filter = { gameId: own.gameId, language: own.language, minViewers }
  return orNull(getCategoryStreams(account, filter, session))
}

/** One entry per channel. A followed channel's own read wins over the category's. */
function buildPool(
  followed: readonly LiveStream[],
  category: readonly LiveStream[],
  hiddenIds: ReadonlySet<string>,
): LiveStream[] {
  const pool = new Map<string, LiveStream>()
  for (const stream of [...followed, ...category]) {
    if (hiddenIds.has(stream.broadcasterId) || pool.has(stream.broadcasterId)) continue
    pool.set(stream.broadcasterId, stream)
  }
  return [...pool.values()]
}

/**
 * Creates the time-series collections this page writes to, before its first
 * write: an insert into a missing one would create it plain, for good.
 */
async function prepareStorage(): Promise<boolean> {
  try {
    await ensureTimeseries()
    return true
  } catch (error) {
    reportError(error)
    return false
  }
}

async function recordSightings(
  creatorId: string,
  streams: readonly LiveStream[],
  now: Date,
): Promise<void> {
  if (streams.length === 0) return
  await collections().channelSightings.insertMany(
    streams.map((stream) => ({
      seenAt: now,
      meta: { creatorId, broadcasterId: stream.broadcasterId },
      login: stream.login,
      gameId: stream.gameId,
      categoryName: stream.categoryName,
      viewers: stream.viewers,
      language: stream.language,
    })),
  )
}

function toCandidate(
  { stream, score, sizeRatio, chips }: RankedStream,
  labels: ReadonlyMap<string, readonly string[]> | null,
): RaidCandidate {
  return {
    broadcasterId: stream.broadcasterId,
    streamId: stream.streamId,
    login: stream.login,
    displayName: stream.displayName,
    categoryName: stream.categoryName,
    title: stream.title,
    tags: stream.tags,
    viewers: stream.viewers,
    startedAt: stream.startedAt.toISOString(),
    sizeRatio,
    chips,
    labels: labels?.get(stream.broadcasterId) ?? null,
    score,
  }
}

async function buildFinder(account: PlatformAccountDoc, now: Date): Promise<ReadyRaidFinder> {
  const { creatorId } = account
  const session = createHelixSession(account, { timeoutMs: FINDER_TIMEOUT_MS })
  const canRecord = await prepareStorage()
  const [own, followed, history, excludedIds, incomingRaids] = await Promise.all([
    canRecord ? recordOwnStream(account, session) : getOwnStream(account, session),
    getFollowedStreams(account, session),
    fromDatabase(readRaidHistory(creatorId, now)),
    fromDatabase(readExcludedIds(creatorId)),
    orNull(readIncomingRaids(creatorId, now)),
  ])
  const category = await readCategoryStreams(account, own, session)

  const ownChannel = own && { viewers: own.viewerCount, gameId: own.gameId }
  const followedIds = new Set(followed.map((stream) => stream.broadcasterId))
  const pool = buildPool(followed, category ?? [], new Set([account.externalId, ...excludedIds]))
  const listed = pool
    .map((stream): RankedStream => {
      const { broadcasterId, viewers, gameId, startedAt } = stream
      const channel = {
        viewers,
        gameId,
        startedAt,
        isFollowed: followedIds.has(broadcasterId),
        lastRaidAt: history.lastRaidAt.get(broadcasterId) ?? null,
        lastIncomingRaid: incomingRaids?.get(broadcasterId) ?? null,
      }
      return { ...scoreCandidate(channel, ownChannel, now), stream, broadcasterId, viewers }
    })
    .sort(compareRanked)
    .slice(0, MAX_LISTED)

  const listedIds = listed.map((row) => row.broadcasterId)
  const listedStreams = listed.map((row) => row.stream)
  const [labels] = await Promise.all([
    orNull(getContentLabels(account, listedIds, session)),
    canRecord ? orNull(recordSightings(creatorId, listedStreams, now)) : null,
  ])

  return {
    status: 'ready',
    ownViewers: own && own.viewerCount,
    candidates: listed.map((row) => toCandidate(row, labels)),
    poolSize: pool.length,
    isPartial: category === null,
    pendingRaid: history.pendingRaid,
  }
}

/** Twitch refused the sign-in, even after a refresh, so only a new one can help. */
function needsSignIn(error: unknown): boolean {
  return (
    error instanceof ReauthRequiredError ||
    error instanceof TwitchValidationError ||
    (error instanceof TwitchApiError && error.status === HTTP_UNAUTHORIZED)
  )
}

/** What a page shows when it could not be built, reported once. */
export function failedFinder(error: unknown): UnavailableRaidFinder | RefusedRaidFinder {
  // A token refresh reads and writes our database too, outside `fromDatabase`.
  if (error instanceof SavedDataError || error instanceof MongoError) {
    reportError(error instanceof SavedDataError ? error.cause : error)
    return { status: 'unavailable', cause: 'saved_data' }
  }
  // Already reported where the refresh failed.
  if (!(error instanceof ReauthRequiredError)) reportError(error)
  return { status: needsSignIn(error) ? 'reauth' : 'unavailable' }
}

/**
 * Live channels ranked for a raid, for an account whose raid scopes the caller
 * has already checked. Never rejects: without your own stream or your follows
 * there is nothing worth ranking, and the result is `unavailable`, or `reauth`
 * when only a new sign-in can help.
 */
export async function loadRaidFinder(
  account: PlatformAccountDoc,
  now: Date,
): Promise<RaidFinder | RefusedRaidFinder> {
  try {
    return await buildFinder(account, now)
  } catch (error) {
    return failedFinder(error)
  }
}
