import type { PlatformAccountDoc } from '@/db'
import { writeDrafts, type CollabDrafts, type DraftPick } from '@/lib/collab/drafts'
import {
  formatRange,
  resolveTimeZone,
  overlapRanges,
  planWeek,
  slotRanges,
  type TimeRange,
} from '@/lib/collab/overlap'
import { readCollabPersona, readPersonaHours, type CollabPersona } from '@/lib/collab/persona'
import {
  compareCollabs,
  scoreCollab,
  type CollabChip,
  type CollabScore,
  type OwnCollabFacts,
  type RankedCollab,
  type ScheduleFacts,
} from '@/lib/collab/score'
import { readOwnAverage, readSightings, type SeenChannel } from '@/lib/collab/sightings'
import { ReauthRequiredError } from '@/lib/connectors/token-refresh'
import { createHelixSession, HELIX_PAGE_SIZE, type HelixSession } from '@/lib/connectors/twitch'
import {
  getChannelProfiles,
  getFollowedChannels,
  getSchedule,
  type ChannelProfile,
  type FollowedChannel,
  type StreamPlan,
} from '@/lib/connectors/twitch-collab'
import { plainText } from '@/lib/plain-text'
import { FINDER_TIMEOUT_MS, needsSignIn, orNull, readExcludedIds } from '@/lib/raids/finder'
import { truncate } from '@/lib/raids/sentences'
import { reportError } from '@/lib/report-error'

const MIN_SIGHTINGS = 2
const MAX_SCHEDULE_CALLS = 20
const MAX_PICKS = 10
const DEFAULT_TIME_ZONE = 'UTC'
const MAX_TIME_ZONE_TEXT = 40
const UNKNOWN: ScheduleFacts = { status: 'unknown' }

/** Where your own hours came from. `missing` and `unreadable` mean overlap is unknown. */
export type OwnHours =
  | { readonly status: 'twitch' }
  | { readonly status: 'persona'; readonly windows: readonly string[] }
  | { readonly status: 'missing' }
  | { readonly status: 'unreadable' }

export type PickSchedule =
  | { readonly status: 'overlap'; readonly windows: readonly string[] }
  | { readonly status: 'no_overlap' }
  /** They posted no schedule. */
  | { readonly status: 'none' }
  | { readonly status: 'unreadable' }
  /** They posted one, but your own hours are unknown. */
  | { readonly status: 'posted' }

/** One listed row. Names and categories are untrusted text. */
export interface CollabPick {
  readonly broadcasterId: string
  readonly login: string
  readonly displayName: string
  readonly isFollowed: boolean
  readonly sightings: number
  /** Null when they were never seen live. */
  readonly averageViewers: number | null
  readonly sharedCategories: readonly string[]
  readonly schedule: PickSchedule
  readonly chips: readonly CollabChip[]
}

export interface ReadyCollabFinder {
  readonly status: 'ready'
  /** Under two weeks of sightings, so only channels you follow are listed. */
  readonly isLearning: boolean
  readonly picks: readonly CollabPick[]
  /** How many channels were ranked; more than `picks` when the list was cut. */
  readonly poolSize: number
  /** Every window is written in this zone. */
  readonly timeZone: string
  /**
   * What your profile says when that names no zone we know, cut short; then
   * `timeZone` is UTC. Null when the zone is known, or there is no profile.
   */
  readonly unknownTimeZone: string | null
  readonly ownHours: OwnHours
}

export type CollabFinder =
  | ReadyCollabFinder
  /** `saved_data` when our own database could not be read; otherwise Twitch. */
  | { readonly status: 'unavailable'; readonly cause?: 'saved_data' }
  /** Twitch refused the sign-in, even after a refresh. */
  | { readonly status: 'reauth' }

export interface CollabTab {
  readonly finder: CollabFinder
  /** By broadcaster id. Neither promise rejects. */
  readonly sentences: Promise<CollabDrafts['sentences']>
  readonly intros: Promise<CollabDrafts['intros']>
}

interface ComparedWeek {
  readonly shown: PickSchedule
  readonly facts: ScheduleFacts
}

interface Candidate {
  readonly broadcasterId: string
  readonly follow: FollowedChannel | undefined
  readonly seen: SeenChannel | undefined
  readonly profile?: ChannelProfile
  /** Once their schedule was read. */
  readonly week?: ComparedWeek
}

interface ComparedCandidate extends Candidate {
  readonly week: ComparedWeek
}

interface ScheduledCandidate extends Candidate {
  readonly posted: PostedSchedule
}

type Ranked<T extends Candidate> = T & CollabScore & RankedCollab

type PostedSchedule =
  | { readonly status: 'posted'; readonly plans: readonly StreamPlan[] }
  | { readonly status: 'none' }
  | { readonly status: 'unreadable' }

interface OwnWeek {
  readonly hours: OwnHours
  /** Null when overlap can't be worked out. */
  readonly ranges: readonly TimeRange[] | null
}

/** A read of our own database that failed, so the page doesn't blame Twitch. */
class SavedDataError extends Error {}

async function fromDatabase<T>(read: Promise<T>): Promise<T> {
  try {
    return await read
  } catch (cause) {
    throw new SavedDataError('Collab finder: saved data could not be read', { cause })
  }
}

async function readSchedule(
  account: PlatformAccountDoc,
  broadcasterId: string,
  session: HelixSession,
): Promise<PostedSchedule> {
  const read = getSchedule(account, broadcasterId, session).then((plans): PostedSchedule =>
    plans ? { status: 'posted', plans } : { status: 'none' },
  )
  return (await orNull(read)) ?? { status: 'unreadable' }
}

function buildPool(
  followed: readonly FollowedChannel[],
  seen: ReadonlyMap<string, SeenChannel>,
  isLearning: boolean,
  hiddenIds: ReadonlySet<string>,
): Candidate[] {
  const follows = new Map(followed.map((channel) => [channel.broadcasterId, channel]))
  const regulars = isLearning
    ? []
    : [...seen].filter(([, channel]) => channel.sightings >= MIN_SIGHTINGS).map(([id]) => id)
  return [...new Set([...follows.keys(), ...regulars])]
    .filter((id) => !hiddenIds.has(id))
    .map((id) => ({ broadcasterId: id, follow: follows.get(id), seen: seen.get(id) }))
}

function rank<T extends Candidate>(candidates: readonly T[], own: OwnCollabFacts): Ranked<T>[] {
  return candidates
    .map((candidate) => {
      const { seen, profile, follow, week } = candidate
      const facts = {
        schedule: week?.facts ?? UNKNOWN,
        averageViewers: seen?.averageViewers ?? null,
        // A channel never seen live still says what it last streamed.
        categories: seen?.categories ?? [{ name: profile?.categoryName ?? '', count: 1 }],
        language: seen?.language || profile?.language || '',
      }
      return {
        ...candidate,
        ...scoreCollab(facts, own),
        sightings: seen?.sightings ?? 0,
        followedAtMs: follow?.followedAtMs ?? null,
      }
    })
    .sort(compareCollabs)
}

async function readOwnWeek(
  creatorId: string,
  posted: PostedSchedule,
  persona: CollabPersona | null,
  week: TimeRange,
  timeZone: string,
): Promise<OwnWeek> {
  if (posted.status === 'posted') return { hours: { status: 'twitch' }, ranges: posted.plans }
  if (posted.status === 'unreadable') return { hours: { status: 'unreadable' }, ranges: null }
  const slots = persona && (await orNull(readPersonaHours(creatorId, persona)))
  if (!slots) return { hours: { status: 'missing' }, ranges: null }
  const ranges = slotRanges(slots, week, timeZone)
  const windows = overlapRanges(ranges, ranges, week).map((range) =>
    formatRange(range, timeZone, week),
  )
  return { hours: { status: 'persona', windows }, ranges }
}

function compareWeeks(
  posted: PostedSchedule,
  own: readonly TimeRange[] | null,
  week: TimeRange,
  timeZone: string,
): ComparedWeek {
  if (posted.status !== 'posted') return { shown: { status: posted.status }, facts: UNKNOWN }
  if (!own) return { shown: { status: 'posted' }, facts: UNKNOWN }
  const shared = overlapRanges(own, posted.plans, week)
  const overlapMs = shared.reduce((total, { startMs, endMs }) => total + endMs - startMs, 0)
  return {
    shown:
      shared.length === 0
        ? { status: 'no_overlap' }
        : { status: 'overlap', windows: shared.map((range) => formatRange(range, timeZone, week)) },
    facts: { status: 'posted', overlapMs },
  }
}

function toPick(row: Ranked<ComparedCandidate>): CollabPick {
  const { broadcasterId, follow, seen, profile } = row
  const login = profile?.login ?? follow?.login ?? seen?.login ?? broadcasterId
  return {
    broadcasterId,
    login,
    displayName: profile?.displayName || follow?.displayName || login,
    isFollowed: follow !== undefined,
    sightings: row.sightings,
    averageViewers: seen?.averageViewers ?? null,
    sharedCategories: row.sharedCategories,
    schedule: row.week.shown,
    chips: row.chips,
  }
}

/** What the model is told about a pick, kept apart because the page shows none of the rest. */
function toDraftPick(row: Ranked<ComparedCandidate>, pick: CollabPick): DraftPick {
  const { profile, seen } = row
  return {
    broadcasterId: pick.broadcasterId,
    displayName: pick.displayName,
    categoryName: profile?.categoryName || seen?.categories[0]?.name || '',
    title: profile?.title ?? '',
    tags: profile?.tags ?? [],
    sharedCategories: pick.sharedCategories,
  }
}

/** Each step reads more about fewer channels: one page of profiles, then the capped schedule calls. */
async function readShortlist(
  account: PlatformAccountDoc,
  pool: readonly Candidate[],
  own: OwnCollabFacts,
  session: HelixSession,
): Promise<ScheduledCandidate[]> {
  const profiled = rank(pool, own).slice(0, HELIX_PAGE_SIZE)
  const profiledIds = profiled.map((row) => row.broadcasterId)
  const profiles = await orNull(getChannelProfiles(account, profiledIds, session))
  const shortlist = rank(
    profiled.map((row) => ({ ...row, profile: profiles?.get(row.broadcasterId) })),
    own,
  ).slice(0, MAX_SCHEDULE_CALLS)
  return Promise.all(
    shortlist.map(async (row) => ({
      ...row,
      posted: await readSchedule(account, row.broadcasterId, session),
    })),
  )
}

interface BuiltFinder {
  readonly finder: ReadyCollabFinder
  readonly draftPicks: readonly DraftPick[]
}

async function buildFinder(
  account: PlatformAccountDoc,
  persona: CollabPersona | null,
  now: Date,
): Promise<BuiltFinder> {
  const { creatorId, externalId } = account
  const session = createHelixSession(account, { timeoutMs: FINDER_TIMEOUT_MS })
  const zoneText = persona?.profile.constraints.timezone ?? DEFAULT_TIME_ZONE
  const knownZone = resolveTimeZone(zoneText)
  const timeZone = knownZone ?? DEFAULT_TIME_ZONE
  const week = planWeek(now, timeZone)

  const [followed, history, ownAverage, excludedIds, ownProfiles, ownPosted] = await Promise.all([
    getFollowedChannels(account, session),
    fromDatabase(readSightings(creatorId, now)),
    fromDatabase(readOwnAverage(creatorId, now)),
    fromDatabase(readExcludedIds(creatorId)),
    orNull(getChannelProfiles(account, [externalId], session)),
    readSchedule(account, externalId, session),
  ])

  const ownProfile = ownProfiles?.get(externalId)
  const pillars = persona?.profile.contentPillars
  const own: OwnCollabFacts = {
    averageViewers: ownAverage,
    categories: [
      ownProfile?.categoryName ?? '',
      ...(ownPosted.status === 'posted' ? ownPosted.plans.map((plan) => plan.categoryName) : []),
      ...(pillars ? [pillars.anchor.name, ...pillars.rotation] : []),
    ],
    language: ownProfile?.language ?? '',
  }

  const hiddenIds = new Set([externalId, ...excludedIds])
  const pool = buildPool(followed, history.channels, history.isLearning, hiddenIds)

  // Together: your hours can take a slow model call.
  const [ownWeek, shortlist] = await Promise.all([
    readOwnWeek(creatorId, ownPosted, persona, week, timeZone),
    readShortlist(account, pool, own, session),
  ])
  const compared = shortlist.map((row) => ({
    ...row,
    week: compareWeeks(row.posted, ownWeek.ranges, week, timeZone),
  }))
  const listed = rank(compared, own)
    .slice(0, MAX_PICKS)
    .map((row) => ({ row, pick: toPick(row) }))

  return {
    finder: {
      status: 'ready',
      isLearning: history.isLearning,
      picks: listed.map(({ pick }) => pick),
      poolSize: pool.length,
      timeZone,
      unknownTimeZone:
        knownZone === null ? truncate(plainText(zoneText), MAX_TIME_ZONE_TEXT) : null,
      ownHours: ownWeek.hours,
    },
    draftPicks: listed.map(({ row, pick }) => toDraftPick(row, pick)),
  }
}

/**
 * Channels ranked for a collab, for an account whose raid scopes the caller has
 * already checked. Never rejects: without your follows there is nothing to
 * list, and the finder is `unavailable`, or `reauth` when only a new sign-in
 * can help. It is `unavailable` too when the database can't be read.
 */
export async function loadCollabTab(account: PlatformAccountDoc, now: Date): Promise<CollabTab> {
  try {
    const persona = await fromDatabase(readCollabPersona(account.creatorId))
    const { finder, draftPicks } = await buildFinder(account, persona, now)
    // Not awaited: the list must not wait for the model.
    const drafts = writeDrafts(account.creatorId, persona, draftPicks)
    return {
      finder,
      sentences: drafts.then(({ sentences }) => sentences),
      intros: drafts.then(({ intros }) => intros),
    }
  } catch (error) {
    const isSavedData = error instanceof SavedDataError
    // A refused sign-in was already reported where the refresh failed.
    if (!(error instanceof ReauthRequiredError)) reportError(isSavedData ? error.cause : error)
    let finder: CollabFinder = { status: needsSignIn(error) ? 'reauth' : 'unavailable' }
    if (isSavedData) finder = { status: 'unavailable', cause: 'saved_data' }
    return {
      finder,
      sentences: Promise.resolve({}),
      intros: Promise.resolve({}),
    }
  }
}
