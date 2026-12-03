import { z } from 'zod'
import type { Collection, Document } from 'mongodb'
import { collections, type MetricSnapshotDoc, type Platform } from '@/db'
import { rangeStart, type RangePreset } from '@/lib/metrics/range'
import { PLATFORMS } from '@/lib/vocab'

export interface DayMetrics {
  readonly day: string // 'YYYY-MM-DD' UTC
  readonly platform: Platform
  readonly metrics: Readonly<Record<string, number>>
}

const dayMetricsSchema = z.object({
  day: z.string(),
  platform: z.enum(PLATFORMS),
  metrics: z.record(z.string(), z.number()),
})

interface ChannelSeriesOptions {
  readonly platforms: readonly Platform[]
  readonly range: RangePreset
  /**
   * The instant the range is measured back from. Supplied by the caller rather
   * than read here so one request's query window and its rendered day axis are
   * derived from the SAME instant — two independent clock reads a few awaits
   * apart can straddle a UTC midnight, and the boundary day's rows are then
   * fetched only to be dropped by the axis that never included it.
   */
  readonly now: Date
}

interface ChannelMatchStage {
  readonly 'meta.creatorId': string
  readonly 'meta.scope': 'channel'
  readonly 'meta.platform': { $in: readonly Platform[] }
  readonly capturedAt?: { $gte: Date }
}

interface ItemMatchStage {
  readonly 'meta.creatorId': string
  readonly 'meta.scope': 'item'
  readonly 'meta.platform': Platform
  readonly 'meta.itemExternalId': string
  readonly capturedAt?: { $gte: Date }
}

interface ItemListMatchStage {
  readonly 'meta.creatorId': string
  readonly 'meta.scope': 'item'
  readonly 'meta.platform'?: Platform
}

// $mergeObjects folds every same-day/platform snapshot into one point, in
// capturedAt order (the preceding $sort), so a later ccv-only live-poll row
// (twitch.ts:437-442, written when checkLive finds the channel live) adds
// `ccv` onto that day's channel metrics instead of replacing them — a
// `$last`-whole-object dedupe would clobber that day's followers/views with
// `{ ccv }` whenever the live poll landed last. Shared by the channel series,
// the item series and the latest-item list via `mergedDayStages` below — only
// the $match stage and the bucket's extra keys differ between them.
// P-14: `views` on a YouTube channel-scope snapshot has two writers with
// opposite meanings that share one day+platform bucket with no
// discriminator — youtubeConnector.syncChannel writes a CUMULATIVE lifetime
// total at a real wall-clock capturedAt; the (now-retired) Analytics
// backfill wrote that DAY's own views, stamped at exact UTC midnight
// (youtube-backfill.ts: `new Date(`${dayKey}T00:00:00.000Z`)`).
// METRIC_KINDS classifies `views` 'point' (last-minus-first), true only of
// the connector's meaning — a stored backfill row's `views` would corrupt
// that math. A migration to strip it from storage is impossible (time-series
// collections reject $unset on a measurement field — server error 72), so
// this strips it at READ time instead: a row is backfill-origin when its
// platform is youtube, its scope is channel, and its capturedAt is exactly
// UTC midnight — the one stamp only that writer ever produces. `$$REMOVE`
// drops the field entirely rather than nulling it; item-scope rows (any
// platform) and non-midnight channel rows are untouched by the $eq guards.
const IS_BACKFILL_ORIGIN_YOUTUBE_VIEWS: Record<string, unknown> = {
  $and: [
    { $eq: ['$meta.platform', 'youtube'] },
    { $eq: ['$meta.scope', 'channel'] },
    { $eq: ['$capturedAt', { $dateTrunc: { date: '$capturedAt', unit: 'day' } }] },
  ],
}

/**
 * The shared prefix of every snapshot read: match, order by capture time,
 * strip backfill-origin YouTube views, then fold each day+platform bucket into
 * one merged metrics object. `extraGroupKeys` widens the bucket (the content
 * list adds the item id) without forking the dedupe rule — one definition of
 * "a day's reading", whichever surface asks.
 */
function mergedDayStages(
  match: ChannelMatchStage | ItemMatchStage | ItemListMatchStage,
  extraGroupKeys: Readonly<Record<string, string>> = {},
): Document[] {
  return [
    { $match: match },
    { $sort: { capturedAt: 1 } },
    {
      $set: {
        'metrics.views': {
          $cond: [IS_BACKFILL_ORIGIN_YOUTUBE_VIEWS, '$$REMOVE', '$metrics.views'],
        },
      },
    },
    {
      $group: {
        _id: {
          day: { $dateToString: { format: '%Y-%m-%d', date: '$capturedAt' } },
          platform: '$meta.platform',
          ...extraGroupKeys,
        },
        metrics: { $mergeObjects: '$metrics' },
      },
    },
  ]
}

async function aggregateDaySeries(
  metricSnapshots: Collection<MetricSnapshotDoc>,
  match: ChannelMatchStage | ItemMatchStage,
): Promise<DayMetrics[]> {
  const rows = await metricSnapshots
    .aggregate([
      ...mergedDayStages(match),
      { $project: { _id: 0, day: '$_id.day', platform: '$_id.platform', metrics: 1 } },
      { $sort: { day: 1 } },
    ])
    .toArray()
  return z.array(dayMetricsSchema).parse(rows)
}

export async function queryChannelSeries(
  creatorId: string,
  options: ChannelSeriesOptions,
): Promise<DayMetrics[]> {
  const { metricSnapshots } = collections()
  const start = rangeStart(options.range, options.now)
  const match: ChannelMatchStage = {
    'meta.creatorId': creatorId,
    'meta.scope': 'channel',
    'meta.platform': { $in: options.platforms },
    ...(start !== null && { capturedAt: { $gte: start } }),
  }
  return aggregateDaySeries(metricSnapshots, match)
}

/**
 * One item's day series. The item is keyed on (platform, externalId) because
 * externalId is unique only per platform (scripts/db-indexes.mjs). `now`
 * carries the same caller-owns-the-clock contract as `ChannelSeriesOptions`.
 */
export async function queryItemSeries(
  creatorId: string,
  platform: Platform,
  itemExternalId: string,
  range: RangePreset,
  now: Date,
): Promise<DayMetrics[]> {
  const { metricSnapshots } = collections()
  const start = rangeStart(range, now)
  const match: ItemMatchStage = {
    'meta.creatorId': creatorId,
    'meta.scope': 'item',
    'meta.platform': platform,
    'meta.itemExternalId': itemExternalId,
    ...(start !== null && { capturedAt: { $gte: start } }),
  }
  return aggregateDaySeries(metricSnapshots, match)
}

export interface ItemLatestMetrics {
  readonly platform: Platform
  readonly itemExternalId: string
  readonly metrics: Readonly<Record<string, number>>
}

const itemLatestMetricsSchema = z.object({
  platform: z.enum(PLATFORMS),
  itemExternalId: z.string(),
  metrics: z.record(z.string(), z.number()),
})

/**
 * Every item's latest reading for one creator: the LAST day bucket of the
 * same merged day series `queryItemSeries` charts, so a table figure always
 * equals the drill-down chart's final point. A key absent from that last day
 * is absent here, not carried forward from an older day. Unbounded in time —
 * revisit with a window if the item history grows slow to scan.
 */
export async function queryLatestItemMetrics(
  creatorId: string,
  platform?: Platform,
): Promise<ItemLatestMetrics[]> {
  const { metricSnapshots } = collections()
  const match: ItemListMatchStage = {
    'meta.creatorId': creatorId,
    'meta.scope': 'item',
    ...(platform !== undefined && { 'meta.platform': platform }),
  }
  const rows = await metricSnapshots
    .aggregate([
      ...mergedDayStages(match, { itemExternalId: '$meta.itemExternalId' }),
      // $last inside $group follows input order, which this sort fixes.
      { $sort: { '_id.day': 1 } },
      {
        $group: {
          _id: { platform: '$_id.platform', itemExternalId: '$_id.itemExternalId' },
          metrics: { $last: '$metrics' },
        },
      },
      {
        $project: {
          _id: 0,
          platform: '$_id.platform',
          itemExternalId: '$_id.itemExternalId',
          metrics: 1,
        },
      },
    ])
    .toArray()
  return z.array(itemLatestMetricsSchema).parse(rows)
}
