// Pure: no env, database or driver import, so client code may import it.

const BASE_SCORE = 50
const SAME_CATEGORY_POINTS = 30
const SIZE_FIT_MAX_POINTS = 25
const NEAR_EMPTY_POINTS = -10
const FOLLOWED_POINTS = 15
const RECENT_RAID_POINTS = -20
const LONG_UPTIME_POINTS = -5
const INCOMING_RAID_POINTS = 20

// Size fit, as their viewers over yours: full points between the two ideal
// bounds, falling linearly to none at the outer two.
/** Below this ratio a channel's size earns nothing. */
export const SIZE_RATIO_FLOOR = 0.1
const SIZE_RATIO_IDEAL_MIN = 0.3
const SIZE_RATIO_IDEAL_MAX = 1.5
// The points start at the ideal minimum, but a channel under half is not "similar".
const SIMILAR_SIZE_MIN_RATIO = 0.5
const SIZE_RATIO_CEILING = 5
/** At or below this many viewers a channel is penalised instead of size-scored. */
export const NEAR_EMPTY_MAX_VIEWERS = 1

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
export const RECENT_RAID_WINDOW_MS = 7 * DAY_MS
export const INCOMING_RAID_WINDOW_MS = 14 * DAY_MS
const LONG_UPTIME_MS = 6 * HOUR_MS

const MAX_CHIPS = 3
const MIN_CHIPS = 2

export interface IncomingRaid {
  readonly receivedAt: Date
  readonly viewers: number
}

export interface ScorableChannel {
  readonly viewers: number
  /** Empty when no category is set. */
  readonly gameId: string
  readonly startedAt: Date
  readonly isFollowed: boolean
  /** The newest raid you started there and did not cancel. */
  readonly lastRaidAt: Date | null
  /** The newest raid they sent you. */
  readonly lastIncomingRaid: IncomingRaid | null
}

/** Your own live stream; `null` in its place means you are offline. */
export interface OwnChannel {
  readonly viewers: number
  readonly gameId: string
}

export type ReasonKind = 'category' | 'size' | 'followed' | 'raid' | 'incoming_raid' | 'uptime'
export type ReasonTone = 'positive' | 'negative' | 'neutral'

export interface ReasonChip {
  readonly kind: ReasonKind
  readonly tone: ReasonTone
  readonly label: string
}

export interface CandidateScore {
  readonly score: number
  /** Their viewers over yours, or null while you are offline. */
  readonly sizeRatio: number | null
  readonly chips: readonly ReasonChip[]
}

export interface RankedChannel {
  readonly score: number
  readonly viewers: number
  readonly broadcasterId: string
}

interface Factor {
  readonly kind: ReasonKind
  readonly points: number
  readonly label: string
}

/** The divisor for every size comparison: an empty channel of your own counts as one viewer. */
export function ownAudience(ownViewers: number): number {
  return Math.max(1, ownViewers)
}

function sizeFitPoints(ratio: number): number {
  const rise = (ratio - SIZE_RATIO_FLOOR) / (SIZE_RATIO_IDEAL_MIN - SIZE_RATIO_FLOOR)
  const fall = (SIZE_RATIO_CEILING - ratio) / (SIZE_RATIO_CEILING - SIZE_RATIO_IDEAL_MAX)
  const share = Math.max(0, Math.min(1, rise, fall))
  return Math.round(SIZE_FIT_MAX_POINTS * share)
}

function sizeFactor(viewers: number, ratio: number): Factor {
  if (viewers <= NEAR_EMPTY_MAX_VIEWERS) {
    return { kind: 'size', points: NEAR_EMPTY_POINTS, label: 'Almost no viewers' }
  }
  const points = sizeFitPoints(ratio)
  if (ratio < SIMILAR_SIZE_MIN_RATIO) return { kind: 'size', points, label: 'Smaller than you' }
  if (ratio > SIZE_RATIO_IDEAL_MAX) return { kind: 'size', points, label: 'Bigger than you' }
  return { kind: 'size', points, label: 'Similar size to you' }
}

function elapsedMs(since: Date, now: Date): number {
  return Math.max(0, now.getTime() - since.getTime())
}

// "Started", never "raided": raidLog records what Twitch queued, not what fired.
function raidLabel(ageMs: number): string {
  const days = Math.floor(ageMs / DAY_MS)
  if (days === 0) return 'You started a raid here less than a day ago'
  return `You started a raid here ${days} ${days === 1 ? 'day' : 'days'} ago`
}

function incomingRaidLabel(ageMs: number, viewers: number): string {
  const days = Math.floor(ageMs / DAY_MS)
  const when = days === 0 ? 'less than a day ago' : `${days} ${days === 1 ? 'day' : 'days'} ago`
  const audience = `${viewers.toLocaleString('en-US')} ${viewers === 1 ? 'viewer' : 'viewers'}`
  return `Raided you ${when} (${audience})`
}

function uptimeLabel(uptimeMs: number): string {
  return uptimeMs < HOUR_MS
    ? `Live for ${Math.floor(uptimeMs / MINUTE_MS)} min`
    : `Live for ${Math.floor(uptimeMs / HOUR_MS)} h`
}

function toChips(factors: readonly Factor[], uptimeMs: number): ReasonChip[] {
  const chips: ReasonChip[] = [...factors]
    .sort((a, b) => Math.abs(b.points) - Math.abs(a.points))
    .slice(0, MAX_CHIPS)
    .map(({ kind, points, label }) => ({
      kind,
      tone: points > 0 ? 'positive' : 'negative',
      label,
    }))
  if (chips.length < MIN_CHIPS && !chips.some((chip) => chip.kind === 'uptime')) {
    chips.push({ kind: 'uptime', tone: 'neutral', label: uptimeLabel(uptimeMs) })
  }
  return chips
}

export function scoreCandidate(
  channel: ScorableChannel,
  own: OwnChannel | null,
  now: Date,
): CandidateScore {
  const factors: Factor[] = []
  const sizeRatio = own ? channel.viewers / ownAudience(own.viewers) : null
  const uptimeMs = elapsedMs(channel.startedAt, now)

  if (own && own.gameId !== '' && own.gameId === channel.gameId) {
    factors.push({ kind: 'category', points: SAME_CATEGORY_POINTS, label: 'Same category' })
  }
  if (sizeRatio !== null) factors.push(sizeFactor(channel.viewers, sizeRatio))
  if (channel.isFollowed) {
    factors.push({ kind: 'followed', points: FOLLOWED_POINTS, label: 'You follow them' })
  }
  if (channel.lastRaidAt) {
    const ageMs = elapsedMs(channel.lastRaidAt, now)
    if (ageMs <= RECENT_RAID_WINDOW_MS) {
      factors.push({ kind: 'raid', points: RECENT_RAID_POINTS, label: raidLabel(ageMs) })
    }
  }
  if (channel.lastIncomingRaid) {
    const { receivedAt, viewers } = channel.lastIncomingRaid
    const ageMs = elapsedMs(receivedAt, now)
    if (ageMs <= INCOMING_RAID_WINDOW_MS) {
      const label = incomingRaidLabel(ageMs, viewers)
      factors.push({ kind: 'incoming_raid', points: INCOMING_RAID_POINTS, label })
    }
  }
  if (uptimeMs > LONG_UPTIME_MS) {
    const label = `${uptimeLabel(uptimeMs)}, may end soon`
    factors.push({ kind: 'uptime', points: LONG_UPTIME_POINTS, label })
  }

  const scoring = factors.filter((factor) => factor.points !== 0)
  return {
    score: scoring.reduce((total, factor) => total + factor.points, BASE_SCORE),
    sizeRatio,
    chips: toChips(scoring, uptimeMs),
  }
}

/**
 * Best first. Equal scores go to the bigger channel, then to the id, so the
 * order never depends on how Twitch happened to list the channels.
 */
export function compareRanked(a: RankedChannel, b: RankedChannel): number {
  if (a.score !== b.score) return b.score - a.score
  if (a.viewers !== b.viewers) return b.viewers - a.viewers
  if (a.broadcasterId === b.broadcasterId) return 0
  return a.broadcasterId < b.broadcasterId ? -1 : 1
}
