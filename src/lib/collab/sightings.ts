import { collections } from '@/db'
import type { SeenCategory } from '@/lib/collab/score'

const DAY_MS = 24 * 60 * 60 * 1000
const HISTORY_MS = 30 * DAY_MS
const LEARNING_MS = 14 * DAY_MS
/** Most-seen channels first, so the cut only ever drops the least seen. */
const MAX_CHANNELS = 1000

export interface SeenChannel {
  /** From the newest sighting: a channel can change its login. */
  readonly login: string
  readonly sightings: number
  readonly averageViewers: number
  /** Most seen first. */
  readonly categories: readonly SeenCategory[]
  /** The one seen most often. */
  readonly language: string
}

export interface SightingHistory {
  /** The oldest sighting is under two weeks old, or there is none. */
  readonly isLearning: boolean
  readonly channels: ReadonlyMap<string, SeenChannel>
}

interface SightingGroup {
  readonly categoryName: string
  readonly language: string
  readonly count: number
}

interface ChannelRow {
  readonly _id: string
  readonly sightings: number
  readonly viewers: number
  readonly latest: { readonly login: string }
  readonly groups: readonly SightingGroup[]
}

/** Totals per name, largest first, then by name so equal counts never swap. */
function countBy(
  groups: readonly SightingGroup[],
  nameOf: (group: SightingGroup) => string,
): SeenCategory[] {
  const counts = new Map<string, number>()
  for (const group of groups) {
    const name = nameOf(group)
    counts.set(name, (counts.get(name) ?? 0) + group.count)
  }
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1))
}

async function readChannels(creatorId: string, now: Date): Promise<Map<string, SeenChannel>> {
  const since = new Date(now.getTime() - HISTORY_MS)
  const rows = await collections()
    .channelSightings.aggregate<ChannelRow>([
      { $match: { 'meta.creatorId': creatorId, seenAt: { $gte: since, $lte: now } } },
      {
        $group: {
          _id: {
            broadcasterId: '$meta.broadcasterId',
            categoryName: '$categoryName',
            language: '$language',
          },
          count: { $sum: 1 },
          viewers: { $sum: '$viewers' },
          // Compared field by field, so this is the login of the newest one.
          latest: { $max: { seenAt: '$seenAt', login: '$login' } },
        },
      },
      {
        $group: {
          _id: '$_id.broadcasterId',
          sightings: { $sum: '$count' },
          viewers: { $sum: '$viewers' },
          latest: { $max: '$latest' },
          groups: {
            $push: {
              categoryName: '$_id.categoryName',
              language: '$_id.language',
              count: '$count',
            },
          },
        },
      },
      { $sort: { sightings: -1, _id: 1 } },
      { $limit: MAX_CHANNELS },
    ])
    .toArray()

  return new Map(
    rows.map((row) => [
      row._id,
      {
        login: row.latest.login,
        sightings: row.sightings,
        averageViewers: row.viewers / row.sightings,
        categories: countBy(row.groups, (group) => group.categoryName),
        language: countBy(row.groups, (group) => group.language)[0]?.name ?? '',
      },
    ]),
  )
}

/** One sighting at least two weeks old answers what the oldest one would, without a sort. */
async function hasOldSighting(creatorId: string, now: Date): Promise<boolean> {
  const cutoff = new Date(now.getTime() - LEARNING_MS)
  const old = await collections().channelSightings.findOne(
    { 'meta.creatorId': creatorId, seenAt: { $lte: cutoff } },
    { projection: { _id: 1 } },
  )
  return old !== null
}

/** The channels the raid finder recorded for this creator in the last 30 days. */
export async function readSightings(creatorId: string, now: Date): Promise<SightingHistory> {
  const [channels, hasOld] = await Promise.all([
    readChannels(creatorId, now),
    hasOldSighting(creatorId, now),
  ])
  return { isLearning: !hasOld, channels }
}

/** Your average live viewers over the last 30 days; null when you were never seen live. */
export async function readOwnAverage(creatorId: string, now: Date): Promise<number | null> {
  const since = new Date(now.getTime() - HISTORY_MS)
  const [row] = await collections()
    .metricSnapshots.aggregate<{ readonly average: number | null }>([
      {
        $match: {
          'meta.creatorId': creatorId,
          'meta.scope': 'channel',
          'meta.platform': 'twitch',
          capturedAt: { $gte: since, $lte: now },
          'metrics.ccv': { $exists: true },
        },
      },
      { $group: { _id: null, average: { $avg: '$metrics.ccv' } } },
    ])
    .toArray()
  return row?.average ?? null
}
