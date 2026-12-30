// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { ObjectId } from 'mongodb'
import { z } from 'zod'
import { PLAIN_TIMESERIES_DB } from '../../globalSetup'
import { collections, type MetricSnapshotDoc, type Platform } from '@/db'
import {
  lastCaptureStages,
  lastDayStages,
  queryChannelSeries,
  queryItemSeries,
  queryLatestItemMetrics,
  type ItemRef,
} from '@/lib/metrics/query'
import { toOverviewCharts, toPlatformCards, type DayAxis } from '@/components/dashboard/serialize'
import { platformDayKeys } from '@/lib/metrics/deltas'
import { OFFLINE, platformAccount } from '../../fixtures/dashboard'
import { REPORTS_METRICS } from '@/lib/connectors/youtube-analytics'

const MS_PER_DAY = 86400000
// The caller's instant. Most cases query 'all', where it is unused; the
// relative-age cases below place their fixtures against this same clock.
const NOW = new Date()

// Named generically (not "channelSnapshot") — reused for both channel- and
// item-scope docs across this file's describe blocks.
function snapshotDoc(overrides: Partial<MetricSnapshotDoc> = {}): MetricSnapshotDoc {
  return {
    capturedAt: new Date(),
    meta: {
      creatorId: new ObjectId().toHexString(),
      platform: 'twitch',
      scope: 'channel',
    },
    metrics: { followers: 10 },
    ...overrides,
  }
}

// `rangeStart` itself is exercised in tests/unit/metrics/range.test.ts, which
// owns the pure module. This file covers what only a real collection can show.
describe('queryChannelSeries', () => {
  // The caller owns the clock: the page resolves one instant and hands the SAME
  // one to the query and to the day axis. A query reading its own `new Date()`
  // can land on the far side of a UTC midnight from the axis, fetching a day
  // the axis then silently drops.
  it('bounds the window by the caller’s instant, not by the wall clock', async () => {
    const creatorId = new ObjectId().toHexString()
    await collections().metricSnapshots.insertOne(
      snapshotDoc({
        meta: { creatorId, platform: 'twitch', scope: 'channel' },
        capturedAt: new Date('2026-08-05T12:00:00.000Z'),
        metrics: { followers: 7 },
      }),
    )

    const wellAfter = await queryChannelSeries(creatorId, {
      platforms: ['twitch'],
      range: '7d',
      now: new Date('2026-08-20T00:00:00.000Z'),
    })
    const justAfter = await queryChannelSeries(creatorId, {
      platforms: ['twitch'],
      range: '7d',
      now: new Date('2026-08-06T00:00:00.000Z'),
    })

    expect(wellAfter).toHaveLength(0)
    expect(justAfter).toHaveLength(1)
  })

  it('dedupes duplicate same-day channel rows to one point, later capturedAt wins per key (TOCTOU #4 closure)', async () => {
    const creatorId = new ObjectId().toHexString()
    const earlier = new Date('2026-08-05T08:00:00.000Z')
    const later = new Date('2026-08-05T20:00:00.000Z')
    await collections().metricSnapshots.insertOne(
      snapshotDoc({
        meta: { creatorId, platform: 'twitch', scope: 'channel' },
        capturedAt: earlier,
        metrics: { followers: 10 },
      }),
    )
    await collections().metricSnapshots.insertOne(
      snapshotDoc({
        meta: { creatorId, platform: 'twitch', scope: 'channel' },
        capturedAt: later,
        metrics: { followers: 12 },
      }),
    )

    const series = await queryChannelSeries(creatorId, {
      platforms: ['twitch'],
      range: 'all',
      now: NOW,
    })

    expect(series).toHaveLength(1)
    expect(series[0]).toEqual({ day: '2026-08-05', platform: 'twitch', metrics: { followers: 12 } })
  })

  it('a later ccv-only row does not drop that day’s followers — merged object carries both keys', async () => {
    const creatorId = new ObjectId().toHexString()
    const earlier = new Date('2026-08-06T08:00:00.000Z')
    const later = new Date('2026-08-06T20:00:00.000Z')
    await collections().metricSnapshots.insertOne(
      snapshotDoc({
        meta: { creatorId, platform: 'twitch', scope: 'channel' },
        capturedAt: earlier,
        metrics: { followers: 10, subscribers: 5 },
      }),
    )
    await collections().metricSnapshots.insertOne(
      snapshotDoc({
        meta: { creatorId, platform: 'twitch', scope: 'channel' },
        capturedAt: later,
        metrics: { ccv: 42 },
      }),
    )

    const series = await queryChannelSeries(creatorId, {
      platforms: ['twitch'],
      range: 'all',
      now: NOW,
    })

    expect(series).toHaveLength(1)
    expect(series[0]?.metrics).toEqual({ followers: 10, subscribers: 5, ccv: 42 })
  })

  it('range filter: 7d excludes an 8-day-old row; all includes it', async () => {
    const creatorId = new ObjectId().toHexString()
    const eightDaysAgo = new Date(Date.now() - 8 * MS_PER_DAY)
    await collections().metricSnapshots.insertOne(
      snapshotDoc({
        meta: { creatorId, platform: 'twitch', scope: 'channel' },
        capturedAt: eightDaysAgo,
        metrics: { followers: 1 },
      }),
    )

    const sevenDay = await queryChannelSeries(creatorId, {
      platforms: ['twitch'],
      range: '7d',
      now: NOW,
    })
    const all = await queryChannelSeries(creatorId, {
      platforms: ['twitch'],
      range: 'all',
      now: NOW,
    })

    expect(sevenDay).toHaveLength(0)
    expect(all).toHaveLength(1)
  })

  it('tenant + scope isolation: other-creator rows and item-scope rows are excluded', async () => {
    const creatorId = new ObjectId().toHexString()
    const otherCreatorId = new ObjectId().toHexString()
    await collections().metricSnapshots.insertOne(
      snapshotDoc({
        meta: { creatorId, platform: 'twitch', scope: 'channel' },
        metrics: { followers: 1 },
      }),
    )
    await collections().metricSnapshots.insertOne(
      snapshotDoc({
        meta: { creatorId: otherCreatorId, platform: 'twitch', scope: 'channel' },
        metrics: { followers: 99 },
      }),
    )
    await collections().metricSnapshots.insertOne(
      snapshotDoc({
        meta: { creatorId, platform: 'twitch', scope: 'item', itemExternalId: 'vid-1' },
        metrics: { views: 5 },
      }),
    )

    const series = await queryChannelSeries(creatorId, {
      platforms: ['twitch'],
      range: 'all',
      now: NOW,
    })

    expect(series).toHaveLength(1)
    expect(series[0]?.metrics).toEqual({ followers: 1 })
  })

  it('zod: valid aggregation output parses; a non-numeric metric value rejects', async () => {
    const creatorId = new ObjectId().toHexString()
    await collections().metricSnapshots.insertOne(
      snapshotDoc({
        meta: { creatorId, platform: 'twitch', scope: 'channel' },
        metrics: { followers: 1 },
      }),
    )

    await expect(
      queryChannelSeries(creatorId, { platforms: ['twitch'], range: 'all', now: NOW }),
    ).resolves.toHaveLength(1)

    const badCreatorId = new ObjectId().toHexString()
    const badDoc = {
      capturedAt: new Date(),
      meta: { creatorId: badCreatorId, platform: 'twitch', scope: 'channel' },
      metrics: { followers: 'not-a-number' },
    } as unknown as MetricSnapshotDoc
    await collections().metricSnapshots.insertOne(badDoc)

    await expect(
      queryChannelSeries(badCreatorId, { platforms: ['twitch'], range: 'all', now: NOW }),
    ).rejects.toThrow()
  })
})

describe('queryChannelSeries — YouTube views read-time split (P-14)', () => {
  // Backfill-origin rows are stamped at exact UTC midnight
  // (youtube-backfill.ts: `new Date(`${dayKey}T00:00:00.000Z`)`); the
  // connector stamps real wall-clock capturedAt. This helper picks the
  // midnight instant for a given day string, matching backfill's own stamp.
  function utcMidnight(day: string): Date {
    return new Date(`${day}T00:00:00.000Z`)
  }

  it('a Twitch channel row at midnight UTC keeps its views (platform gate)', async () => {
    const creatorId = new ObjectId().toHexString()
    await collections().metricSnapshots.insertOne(
      snapshotDoc({
        meta: { creatorId, platform: 'twitch', scope: 'channel' },
        capturedAt: utcMidnight('2026-08-05'),
        metrics: { followers: 10, views: 500 },
      }),
    )

    const series = await queryChannelSeries(creatorId, {
      platforms: ['twitch'],
      range: 'all',
      now: NOW,
    })

    expect(series).toEqual([
      { day: '2026-08-05', platform: 'twitch', metrics: { followers: 10, views: 500 } },
    ])
  })

  it('a YouTube item-scope row at midnight UTC keeps its views (scope gate — shared-pipeline regression)', async () => {
    const creatorId = new ObjectId().toHexString()
    const itemExternalId = 'vid-midnight'
    await collections().metricSnapshots.insertOne(
      snapshotDoc({
        meta: { creatorId, platform: 'youtube', scope: 'item', itemExternalId },
        capturedAt: utcMidnight('2026-08-05'),
        metrics: { views: 500 },
      }),
    )

    const series = await queryItemSeries(creatorId, 'youtube', itemExternalId, 'all', NOW)

    expect(series).toEqual([{ day: '2026-08-05', platform: 'youtube', metrics: { views: 500 } }])
  })

  it('a non-midnight YouTube channel row keeps its views', async () => {
    const creatorId = new ObjectId().toHexString()
    await collections().metricSnapshots.insertOne(
      snapshotDoc({
        meta: { creatorId, platform: 'youtube', scope: 'channel' },
        capturedAt: new Date('2026-08-05T14:32:00.000Z'),
        metrics: { views: 12345, subscribers: 20 },
      }),
    )

    const series = await queryChannelSeries(creatorId, {
      platforms: ['youtube'],
      range: 'all',
      now: NOW,
    })

    expect(series).toEqual([
      { day: '2026-08-05', platform: 'youtube', metrics: { views: 12345, subscribers: 20 } },
    ])
  })

  it('a midnight-UTC YouTube channel row loses views but keeps its other metrics (backfill-origin strip)', async () => {
    const creatorId = new ObjectId().toHexString()
    await collections().metricSnapshots.insertOne(
      snapshotDoc({
        meta: { creatorId, platform: 'youtube', scope: 'channel' },
        capturedAt: utcMidnight('2026-08-05'),
        metrics: {
          views: 999999,
          watchTimeMin: 42,
          subscribersGained: 3,
          avgViewDurationSec: 120,
        },
      }),
    )

    const series = await queryChannelSeries(creatorId, {
      platforms: ['youtube'],
      range: 'all',
      now: NOW,
    })

    expect(series).toEqual([
      {
        day: '2026-08-05',
        platform: 'youtube',
        metrics: { watchTimeMin: 42, subscribersGained: 3, avgViewDurationSec: 120 },
      },
    ])
  })

  it('a day with both a backfill row (midnight) and a connector row (real capturedAt) yields the connector’s cumulative views, merged with the backfill day metrics', async () => {
    const creatorId = new ObjectId().toHexString()
    await collections().metricSnapshots.insertOne(
      snapshotDoc({
        meta: { creatorId, platform: 'youtube', scope: 'channel' },
        capturedAt: utcMidnight('2026-08-05'),
        metrics: { views: 999999, watchTimeMin: 42 },
      }),
    )
    await collections().metricSnapshots.insertOne(
      snapshotDoc({
        meta: { creatorId, platform: 'youtube', scope: 'channel' },
        capturedAt: new Date('2026-08-05T09:00:00.000Z'),
        metrics: { views: 5000, subscribers: 20 },
      }),
    )

    const series = await queryChannelSeries(creatorId, {
      platforms: ['youtube'],
      range: 'all',
      now: NOW,
    })

    expect(series).toEqual([
      {
        day: '2026-08-05',
        platform: 'youtube',
        metrics: { watchTimeMin: 42, views: 5000, subscribers: 20 },
      },
    ])
  })

  it('a midnight-UTC YouTube channel row whose only metric is views reduces to an empty metrics object, and the day still parses/appears', async () => {
    const creatorId = new ObjectId().toHexString()
    await collections().metricSnapshots.insertOne(
      snapshotDoc({
        meta: { creatorId, platform: 'youtube', scope: 'channel' },
        capturedAt: utcMidnight('2026-08-05'),
        metrics: { views: 999999 },
      }),
    )

    const series = await queryChannelSeries(creatorId, {
      platforms: ['youtube'],
      range: 'all',
      now: NOW,
    })

    expect(series).toEqual([{ day: '2026-08-05', platform: 'youtube', metrics: {} }])
  })
})

describe('REPORTS_METRICS — read-side coupling guard (P-14)', () => {
  it('never requests views — the exact-midnight YouTube channel strip above assumes no analytics row ever carries it', () => {
    // If `views` were ever added back to the Analytics reports.query request,
    // this file's `IS_BACKFILL_ORIGIN_YOUTUBE_VIEWS` $$REMOVE guard would
    // silently drop a legitimately fetched per-day figure from every
    // exact-midnight YouTube channel row, with nothing to catch it — this
    // test is that catch.
    expect(REPORTS_METRICS.split(',')).not.toContain('views')
  })
})

describe('queryItemSeries', () => {
  it('filters by scope:item + itemExternalId (excludes channel rows and other items) and dedupes same-day rows', async () => {
    const creatorId = new ObjectId().toHexString()
    const itemExternalId = 'vod-123'
    const earlier = new Date('2026-08-05T08:00:00.000Z')
    const later = new Date('2026-08-05T20:00:00.000Z')
    await collections().metricSnapshots.insertOne(
      snapshotDoc({
        meta: { creatorId, platform: 'twitch', scope: 'item', itemExternalId },
        capturedAt: earlier,
        metrics: { views: 100 },
      }),
    )
    await collections().metricSnapshots.insertOne(
      snapshotDoc({
        meta: { creatorId, platform: 'twitch', scope: 'item', itemExternalId },
        capturedAt: later,
        metrics: { views: 150 },
      }),
    )
    // channel-scope row for the same creator — must be excluded
    await collections().metricSnapshots.insertOne(
      snapshotDoc({
        meta: { creatorId, platform: 'twitch', scope: 'channel' },
        metrics: { followers: 1 },
      }),
    )
    // a different item's snapshot — must be excluded
    await collections().metricSnapshots.insertOne(
      snapshotDoc({
        meta: { creatorId, platform: 'twitch', scope: 'item', itemExternalId: 'other-vod' },
        metrics: { views: 999 },
      }),
    )

    const series = await queryItemSeries(creatorId, 'twitch', itemExternalId, 'all', NOW)

    expect(series).toEqual([{ day: '2026-08-05', platform: 'twitch', metrics: { views: 150 } }])
  })

  // externalId is unique only per platform (db-indexes: platform+externalId).
  // Keyed on the id alone, a YouTube video and a Twitch VOD sharing one would
  // chart into a single merged series.
  it('keys the item on (platform, externalId): a same-id item on another platform is excluded', async () => {
    const creatorId = new ObjectId().toHexString()
    const itemExternalId = 'shared-id'
    await collections().metricSnapshots.insertOne(
      snapshotDoc({
        meta: { creatorId, platform: 'twitch', scope: 'item', itemExternalId },
        capturedAt: new Date('2026-08-05T08:00:00.000Z'),
        metrics: { views: 10 },
      }),
    )
    await collections().metricSnapshots.insertOne(
      snapshotDoc({
        meta: { creatorId, platform: 'youtube', scope: 'item', itemExternalId },
        capturedAt: new Date('2026-08-05T20:00:00.000Z'),
        metrics: { views: 99, likes: 4 },
      }),
    )

    const series = await queryItemSeries(creatorId, 'twitch', itemExternalId, 'all', NOW)

    expect(series).toEqual([{ day: '2026-08-05', platform: 'twitch', metrics: { views: 10 } }])
  })

  it('range filter: 7d excludes an 8-day-old item row; all includes it', async () => {
    const creatorId = new ObjectId().toHexString()
    const itemExternalId = 'vod-old'
    const eightDaysAgo = new Date(Date.now() - 8 * MS_PER_DAY)
    await collections().metricSnapshots.insertOne(
      snapshotDoc({
        meta: { creatorId, platform: 'twitch', scope: 'item', itemExternalId },
        capturedAt: eightDaysAgo,
        metrics: { views: 5 },
      }),
    )

    const sevenDay = await queryItemSeries(creatorId, 'twitch', itemExternalId, '7d', NOW)
    const all = await queryItemSeries(creatorId, 'twitch', itemExternalId, 'all', NOW)

    expect(sevenDay).toHaveLength(0)
    expect(all).toHaveLength(1)
  })
})

function itemSnapshot(
  creatorId: string,
  platform: Platform,
  itemExternalId: string,
  capturedAt: Date,
  metrics: MetricSnapshotDoc['metrics'],
): MetricSnapshotDoc {
  return { capturedAt, meta: { creatorId, platform, scope: 'item', itemExternalId }, metrics }
}

describe('queryLatestItemMetrics', () => {
  it('returns nothing for an empty item list', async () => {
    await expect(queryLatestItemMetrics(new ObjectId().toHexString(), [])).resolves.toEqual([])
  })

  it('returns nothing for listed items that were never measured', async () => {
    const creatorId = new ObjectId().toHexString()

    const latest = await queryLatestItemMetrics(creatorId, [
      { platform: 'twitch', externalId: 'never-measured' },
    ])

    expect(latest).toEqual([])
  })

  // The bound is the item list, never a capture window: the daily sync
  // measures only the newest items, so an older item's last reading can be
  // any age and must still reach its row.
  it('reads the merged last day of each listed item, however old that day is', async () => {
    const creatorId = new ObjectId().toHexString()
    await collections().metricSnapshots.insertMany([
      itemSnapshot(creatorId, 'twitch', 'old', new Date('2024-01-01T10:00:00Z'), {
        views: 1,
        comments: 9,
      }),
      itemSnapshot(creatorId, 'twitch', 'old', new Date('2024-03-01T08:00:00Z'), {
        views: 40,
        likes: 2,
      }),
      itemSnapshot(creatorId, 'twitch', 'old', new Date('2024-03-01T20:00:00Z'), { views: 41 }),
      itemSnapshot(creatorId, 'youtube', 'fresh', new Date('2026-08-04T12:00:00Z'), {
        views: 7,
      }),
      itemSnapshot(creatorId, 'youtube', 'fresh', new Date('2026-08-05T00:00:00Z'), {
        views: 8,
      }),
    ])

    const latest = await queryLatestItemMetrics(creatorId, [
      { platform: 'twitch', externalId: 'old' },
      { platform: 'youtube', externalId: 'fresh' },
    ])

    expect(latest).toHaveLength(2)
    expect(latest).toEqual(
      expect.arrayContaining([
        { platform: 'twitch', itemExternalId: 'old', metrics: { views: 41, likes: 2 } },
        { platform: 'youtube', itemExternalId: 'fresh', metrics: { views: 8 } },
      ]),
    )
  })

  // externalId is unique only per platform: listing a Twitch id must not pull
  // in a YouTube item that happens to share it, nor any unlisted item.
  it('reads only the listed (platform, externalId) pairs of the given creator', async () => {
    const creatorId = new ObjectId().toHexString()
    const capturedAt = new Date('2026-08-05T12:00:00Z')
    await collections().metricSnapshots.insertMany([
      itemSnapshot(creatorId, 'twitch', 'listed', capturedAt, { views: 1 }),
      itemSnapshot(creatorId, 'youtube', 'listed', capturedAt, { views: 2 }),
      itemSnapshot(creatorId, 'twitch', 'unlisted', capturedAt, { views: 3 }),
      itemSnapshot(new ObjectId().toHexString(), 'twitch', 'listed', capturedAt, { views: 4 }),
    ])

    const latest = await queryLatestItemMetrics(creatorId, [
      { platform: 'twitch', externalId: 'listed' },
    ])

    expect(latest).toEqual([
      { platform: 'twitch', itemExternalId: 'listed', metrics: { views: 1 } },
    ])
  })
})

// Issue #73: the latest-metrics read used to unpack every item snapshot the
// creator ever had. Each phase must now walk the metricSnapshots secondary
// index (src/db/index-specs.mjs) over the listed items only, and the second phase
// must fetch only the bucket holding each item's last day.
describe('queryLatestItemMetrics — query plan on a long history (#73)', () => {
  const ITEM_COUNT = 30
  const LISTED_COUNT = 5
  const HISTORY_DAYS = 120
  // Granularity 'hours' caps a bucket at a 30-day span, so a 120-day history
  // holds at most 5 buckets per item (4 full spans plus a straddle).
  const MAX_BUCKETS_PER_ITEM = 5
  // A plain collection has no buckets: its index holds one key per reading.
  const isPlain = process.env.MONGODB_DB === PLAIN_TIMESERIES_DB
  const MAX_KEYS_PER_ITEM = isPlain ? HISTORY_DAYS : MAX_BUCKETS_PER_ITEM
  const FIRST_DAY = Date.UTC(2026, 0, 1)
  const HOUR_MS = 3600000

  interface PlanStats {
    readonly stages: readonly string[]
    readonly docsExamined: number
    readonly keysExamined: number
  }

  const totalsSchema = z.object({ totalDocsExamined: z.number(), totalKeysExamined: z.number() })

  // Classic and SBE explain output nest differently, so walk the whole tree
  // for stage names. The totals come from the FIRST executionStats object
  // only: SBE repeats them on inner stages, and summing would double-count.
  function planStats(explain: unknown): PlanStats {
    const stages: string[] = []
    let totals: z.infer<typeof totalsSchema> | undefined
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) {
        node.forEach(walk)
        return
      }
      if (node === null || typeof node !== 'object') return
      for (const [key, value] of Object.entries(node)) {
        if (key === 'stage' && typeof value === 'string') stages.push(value)
        if (key === 'executionStats' && totals === undefined) totals = totalsSchema.parse(value)
        walk(value)
      }
    }
    walk(explain)
    if (totals === undefined) throw new Error('explain carried no executionStats')
    return {
      stages,
      docsExamined: totals.totalDocsExamined,
      keysExamined: totals.totalKeysExamined,
    }
  }

  async function seedHistory(creatorId: string): Promise<ItemRef[]> {
    const docs: MetricSnapshotDoc[] = []
    for (let item = 0; item < ITEM_COUNT; item++) {
      for (let day = 0; day < HISTORY_DAYS; day++) {
        const capturedAt = new Date(FIRST_DAY + day * MS_PER_DAY + HOUR_MS)
        docs.push(itemSnapshot(creatorId, 'twitch', `item-${item}`, capturedAt, { views: day }))
      }
    }
    await collections().metricSnapshots.insertMany(docs)
    return Array.from({ length: LISTED_COUNT }, (_, item) => ({
      platform: 'twitch' as const,
      externalId: `item-${item}`,
    }))
  }

  it('finds each listed item’s last capture through the index, never a collection scan', async () => {
    const creatorId = new ObjectId().toHexString()
    const listed = await seedHistory(creatorId)

    const stats = planStats(
      await collections()
        .metricSnapshots.aggregate(lastCaptureStages(creatorId, listed))
        .explain('executionStats'),
    )

    expect(stats.stages).not.toContain('COLLSCAN')
    expect(stats.stages).toContain('IXSCAN')
    // Keys of the listed items only: unlisted items and other
    // creators' buckets are never visited.
    expect(stats.keysExamined).toBeGreaterThan(0)
    expect(stats.keysExamined).toBeLessThanOrEqual(LISTED_COUNT * MAX_KEYS_PER_ITEM)
  })

  it('fetches only the bucket holding each listed item’s last day', async () => {
    const creatorId = new ObjectId().toHexString()
    const listed = await seedHistory(creatorId)
    const lastAt = new Date(FIRST_DAY + (HISTORY_DAYS - 1) * MS_PER_DAY + HOUR_MS)
    const captures = listed.map((item) => ({
      platform: item.platform,
      itemExternalId: item.externalId,
      lastAt,
    }))

    const stats = planStats(
      await collections()
        .metricSnapshots.aggregate(lastDayStages(creatorId, captures))
        .explain('executionStats'),
    )

    expect(stats.stages).not.toContain('COLLSCAN')
    expect(stats.stages).toContain('IXSCAN')
    expect(stats.docsExamined).toBe(LISTED_COUNT)
  })

  it('still returns each listed item’s final day on that history', async () => {
    const creatorId = new ObjectId().toHexString()
    const listed = await seedHistory(creatorId)

    const latest = await queryLatestItemMetrics(creatorId, listed)

    expect(latest).toHaveLength(LISTED_COUNT)
    for (const entry of latest) {
      expect(entry.metrics).toEqual({ views: HISTORY_DAYS - 1 })
    }
  })
})

// "Last 7 days" compares the newest nightly reading with the one seven days
// before it, whatever time the page is opened.
describe('a bounded range at different times of day', () => {
  const TODAY = '2026-08-20'
  const TIMES = ['00:00', '05:59', '06:01', '23:59'] as const
  const day = (age: number): string =>
    new Date(Date.parse(`${TODAY}T00:00:00.000Z`) - age * MS_PER_DAY).toISOString().slice(0, 10)

  /** 06:00 readings up to `now`, and midnight analytics rows settled three days back. */
  async function seed(now: Date): Promise<string> {
    const creatorId = new ObjectId().toHexString()
    const meta = { creatorId, platform: 'youtube' as const, scope: 'channel' as const }
    const rows: MetricSnapshotDoc[] = []
    for (let age = 0; age <= 12; age += 1) {
      const capturedAt = new Date(`${day(age)}T06:00:00.000Z`)
      if (capturedAt <= now) {
        rows.push({ capturedAt, meta, metrics: { subscribers: 1000 - age * 5 } })
      }
      // Today's sync settles day -3; before it runs, the newest is day -4.
      if (age >= (now.getUTCHours() < 6 ? 4 : 3)) {
        rows.push({
          capturedAt: new Date(`${day(age)}T00:00:00.000Z`),
          meta,
          metrics: { watchTimeMin: 100 },
        })
      }
    }
    await collections().metricSnapshots.insertMany(rows)
    return creatorId
  }

  it.each(TIMES)('at %s UTC, 7d covers seven days of change and of watch time', async (time) => {
    const now = new Date(`${TODAY}T${time}:00.000Z`)
    const series = await queryChannelSeries(await seed(now), {
      platforms: ['youtube'],
      range: '7d',
      now,
    })
    const rangeDays = platformDayKeys('7d', now, series, 'youtube')
    const axisOf = (): DayAxis => ({ days: rangeDays, baselineDay: rangeDays[0] })
    const account = platformAccount({ platform: 'youtube' })
    const [card] = toPlatformCards([account], series, axisOf, OFFLINE)
    const subscribers = card.metrics.find((metric) => metric.key === 'subscribers')
    const watchTime = card.metrics.find((metric) => metric.key === 'watchTimeMin')
    const charts = toOverviewCharts(series, ['youtube'], axisOf)
    const watchChart = charts.find((chart) => chart.id === 'watch-time')

    expect(rangeDays).toHaveLength(8)
    expect(subscribers?.delta).toBe(35)
    // Every column of the level chart has its reading; none is cut off.
    expect(subscribers?.points.every((point) => point.v !== null)).toBe(true)
    // Seven days are summed, the newest three of them not yet settled.
    expect(watchTime?.points).toHaveLength(7)
    expect(watchChart?.series[0]?.points).toHaveLength(7)
    expect(watchTime?.value).toBe(400)
  })

  it('gives each platform its own seven days when only one has read today', async () => {
    const now = new Date(`${TODAY}T06:01:00.000Z`)
    const creatorId = new ObjectId().toHexString()
    const readings = (platform: Platform, newest: number): MetricSnapshotDoc[] =>
      Array.from({ length: 12 }, (_, index) =>
        snapshotDoc({
          meta: { creatorId, platform, scope: 'channel' },
          capturedAt: new Date(`${day(newest + index)}T06:00:00.000Z`),
          metrics: { subscribers: 1000 - index },
        }),
      )
    await collections().metricSnapshots.insertMany([
      ...readings('twitch', 0),
      ...readings('youtube', 1),
    ])

    const series = await queryChannelSeries(creatorId, {
      platforms: ['twitch', 'youtube'],
      range: '7d',
      now,
    })

    const daysOf = (platform: Platform): string[] =>
      series.filter((point) => point.platform === platform).map((point) => point.day)
    expect([daysOf('twitch')[0], daysOf('twitch').at(-1)]).toEqual([day(7), day(0)])
    expect([daysOf('youtube')[0], daysOf('youtube').at(-1)]).toEqual([day(8), day(1)])
  })

  it('ends today when neither today nor yesterday has a reading', async () => {
    const now = new Date(`${TODAY}T05:00:00.000Z`)
    const creatorId = new ObjectId().toHexString()
    await collections().metricSnapshots.insertMany(
      [8, 7].map((age) =>
        snapshotDoc({
          meta: { creatorId, platform: 'twitch', scope: 'channel' },
          capturedAt: new Date(`${day(age)}T06:00:00.000Z`),
          metrics: { followers: 1 },
        }),
      ),
    )

    const series = await queryChannelSeries(creatorId, { platforms: ['twitch'], range: '7d', now })

    expect(series.map((point) => point.day)).toEqual([day(7)])
  })

  it.each(TIMES)('at %s UTC, an item’s 7d starts seven days before its newest', async (time) => {
    const now = new Date(`${TODAY}T${time}:00.000Z`)
    const creatorId = new ObjectId().toHexString()
    const rows = Array.from({ length: 13 }, (_, age) =>
      itemSnapshot(creatorId, 'youtube', 'vid', new Date(`${day(age)}T06:00:00.000Z`), {
        views: 100 - age,
      }),
    ).filter((row) => row.capturedAt <= now)
    await collections().metricSnapshots.insertMany(rows)

    const series = await queryItemSeries(creatorId, 'youtube', 'vid', '7d', now)

    const newest = time < '06:00' ? 1 : 0
    expect(series).toHaveLength(8)
    expect(series[0]?.day).toBe(day(newest + 7))
    expect(series.at(-1)?.day).toBe(day(newest))
  })
})
