import { ownAudience, type ReasonTone } from '@/lib/raids/score'

// Pure: no env, database or driver import, so client code may import it.

const HOUR_MS = 3_600_000

const OVERLAP_MAX_POINTS = 40
const OVERLAP_FULL_MS = 6 * HOUR_MS
const NO_OVERLAP_POINTS = -10

const SIZE_FIT_MAX_POINTS = 25
// Size fit, in doublings or halvings of your own audience.
const SIZE_FULL_WITHIN = 1
const SIZE_NONE_FROM = 3

const CATEGORY_MAX_POINTS = 25
const SAME_LANGUAGE_POINTS = 15
const OTHER_LANGUAGE_POINTS = -15
/** Twitch's value for any language not on its list, so two of them need not match. */
const UNLISTED_LANGUAGE = 'other'

/** `unknown` covers every reason hours can't be compared, and is never read as zero overlap. */
export type ScheduleFacts =
  { readonly status: 'posted'; readonly overlapMs: number } | { readonly status: 'unknown' }

export interface SeenCategory {
  readonly name: string
  /** Sightings in this category. */
  readonly count: number
}

export interface CollabFacts {
  readonly schedule: ScheduleFacts
  /** Null when they were never seen live. */
  readonly averageViewers: number | null
  readonly categories: readonly SeenCategory[]
  /** Empty when unknown. */
  readonly language: string
}

export interface OwnCollabFacts {
  readonly averageViewers: number | null
  readonly categories: readonly string[]
  readonly language: string
}

export interface CollabChip {
  readonly tone: ReasonTone
  readonly label: string
}

export interface CollabScore {
  readonly score: number
  readonly sharedCategories: readonly string[]
  readonly chips: readonly CollabChip[]
}

export interface RankedCollab {
  readonly score: number
  readonly sightings: number
  /** Null when you don't follow them. */
  readonly followedAtMs: number | null
  readonly broadcasterId: string
}

interface Factor {
  readonly points: number
  readonly label: string
}

/** Category names come from Twitch and from persona text, so case and spacing vary. */
export function categoryKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase()
}

function scheduleFactor(schedule: ScheduleFacts): Factor | null {
  if (schedule.status === 'unknown') return null
  if (schedule.overlapMs === 0) {
    return { points: NO_OVERLAP_POINTS, label: 'No shared stream hours' }
  }
  const share = Math.min(1, schedule.overlapMs / OVERLAP_FULL_MS)
  const hours = Math.floor(schedule.overlapMs / HOUR_MS)
  return {
    points: Math.round(OVERLAP_MAX_POINTS * share),
    label: `${hours === 0 ? 'Under 1' : hours} h a week at the same time`,
  }
}

function sizeFactor(theirs: number | null, own: number | null): Factor | null {
  if (theirs === null || own === null) return null
  const doublings = Math.log2(ownAudience(theirs) / ownAudience(own))
  const distance = Math.abs(doublings)
  const share = (SIZE_NONE_FROM - distance) / (SIZE_NONE_FROM - SIZE_FULL_WITHIN)
  const points = Math.round(SIZE_FIT_MAX_POINTS * Math.max(0, Math.min(1, share)))
  if (distance <= SIZE_FULL_WITHIN) return { points, label: 'Similar size to you' }
  return { points, label: doublings > 0 ? 'Bigger than you' : 'Smaller than you' }
}

function findShared(categories: readonly SeenCategory[], own: readonly string[]): SeenCategory[] {
  const ownKeys = new Set(own.map(categoryKey).filter((key) => key !== ''))
  return categories
    .filter(({ name }) => ownKeys.has(categoryKey(name)))
    .sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1))
}

function categoryFactor(
  categories: readonly SeenCategory[],
  shared: readonly SeenCategory[],
): Factor | null {
  if (shared.length === 0) return null
  const count = (seen: readonly SeenCategory[]): number =>
    seen.reduce((total, category) => total + category.count, 0)
  return {
    points: Math.round((CATEGORY_MAX_POINTS * count(shared)) / count(categories)),
    label: shared.length === 1 ? 'Same category' : `${shared.length} shared categories`,
  }
}

function languageFactor(theirs: string, own: string): Factor | null {
  if (theirs === '' || own === '') return null
  if (theirs === UNLISTED_LANGUAGE && own === UNLISTED_LANGUAGE) return null
  return theirs === own
    ? { points: SAME_LANGUAGE_POINTS, label: 'Same language' }
    : { points: OTHER_LANGUAGE_POINTS, label: 'Another language' }
}

function toneOf(points: number): ReasonTone {
  if (points === 0) return 'neutral'
  return points > 0 ? 'positive' : 'negative'
}

export function scoreCollab(facts: CollabFacts, own: OwnCollabFacts): CollabScore {
  const shared = findShared(facts.categories, own.categories)
  const factors = [
    scheduleFactor(facts.schedule),
    sizeFactor(facts.averageViewers, own.averageViewers),
    categoryFactor(facts.categories, shared),
    languageFactor(facts.language, own.language),
  ].filter((factor) => factor !== null)

  return {
    score: factors.reduce((total, factor) => total + factor.points, 0),
    sharedCategories: shared.map(({ name }) => name),
    chips: [...factors]
      .sort((a, b) => Math.abs(b.points) - Math.abs(a.points))
      .map(({ points, label }) => ({ tone: toneOf(points), label })),
  }
}

/** Best first. Ties never depend on the order Twitch or the database listed them in. */
export function compareCollabs(a: RankedCollab, b: RankedCollab): number {
  if (a.score !== b.score) return b.score - a.score
  if (a.sightings !== b.sightings) return b.sightings - a.sightings
  const aFollowed = a.followedAtMs ?? 0
  const bFollowed = b.followedAtMs ?? 0
  if (aFollowed !== bFollowed) return bFollowed - aFollowed
  if (a.broadcasterId === b.broadcasterId) return 0
  return a.broadcasterId < b.broadcasterId ? -1 : 1
}
