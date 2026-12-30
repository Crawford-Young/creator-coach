// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { FindCursor, ObjectId } from 'mongodb'
import { ZodError } from 'zod'
import { collections, type ContentItemDoc, type MetricSnapshotDoc, type Platform } from '@/db'
import { listContent } from '@/lib/metrics/content-list'
import { CONTENT_LIST_LIMIT, MAX_CONTENT_PAGE } from '@/lib/content-query'

const NEWEST_FIRST = { sort: 'publishedAt', dir: 'desc' } as const

function newCreatorId(): string {
  return new ObjectId().toHexString()
}

async function insertItem(
  creatorId: string,
  overrides: Partial<ContentItemDoc> = {},
): Promise<ContentItemDoc> {
  const now = new Date()
  const doc: ContentItemDoc = {
    _id: new ObjectId(),
    creatorId,
    platform: 'twitch',
    type: 'vod',
    externalId: `ext-${randomUUID()}`,
    title: 'A stream',
    publishedAt: new Date('2026-08-01T12:00:00.000Z'),
    url: 'https://www.twitch.tv/videos/1',
    raw: { secret: 'verbatim payload' },
    firstSeenAt: now,
    lastSyncAt: now,
    ...overrides,
  }
  await collections().contentItems.insertOne(doc)
  return doc
}

async function insertItemSnapshot(
  creatorId: string,
  platform: Platform,
  itemExternalId: string,
  capturedAt: string,
  metrics: MetricSnapshotDoc['metrics'],
): Promise<void> {
  await collections().metricSnapshots.insertOne({
    capturedAt: new Date(capturedAt),
    meta: { creatorId, platform, scope: 'item', itemExternalId },
    metrics,
  })
}

describe('listContent', () => {
  it('maps a content item to a row: hex id, display fields, no raw payload', async () => {
    const creatorId = newCreatorId()
    const item = await insertItem(creatorId, {
      platform: 'youtube',
      type: 'video',
      title: 'Patch notes',
      url: 'https://www.youtube.com/watch?v=abc',
      thumbnailUrl: 'https://i.ytimg.com/vi/abc/hqdefault.jpg',
      durationSec: 600,
    })

    const { rows } = await listContent(creatorId, NEWEST_FIRST)

    expect(rows).toEqual([
      {
        id: item._id.toHexString(),
        platform: 'youtube',
        type: 'video',
        title: 'Patch notes',
        publishedAt: item.publishedAt,
        url: 'https://www.youtube.com/watch?v=abc',
        thumbnailUrl: 'https://i.ytimg.com/vi/abc/hqdefault.jpg',
        durationSec: 600,
        metrics: {},
      },
    ])
  })

  // "Latest" is the last day bucket, merged — the same per-day dedupe the
  // item drill-down charts, so the table's figure is that chart's last point.
  it('joins the latest day’s merged item metrics: later same-day rows win per key', async () => {
    const creatorId = newCreatorId()
    const item = await insertItem(creatorId)
    await insertItemSnapshot(creatorId, 'twitch', item.externalId, '2026-08-04T12:00:00.000Z', {
      views: 100,
      likes: 5,
      comments: 3,
    })
    await insertItemSnapshot(creatorId, 'twitch', item.externalId, '2026-08-05T08:00:00.000Z', {
      views: 150,
      likes: 7,
    })
    await insertItemSnapshot(creatorId, 'twitch', item.externalId, '2026-08-05T20:00:00.000Z', {
      views: 160,
    })

    const {
      rows: [row],
    } = await listContent(creatorId, NEWEST_FIRST)

    expect(row?.metrics).toEqual({ views: 160, likes: 7 })
  })

  // externalId is unique only per platform (db-indexes: platform+externalId),
  // so a join on externalId alone would hand one item the other's numbers.
  it('joins on (platform, externalId), never on externalId alone', async () => {
    const creatorId = newCreatorId()
    const sharedId = `shared-${randomUUID()}`
    await insertItem(creatorId, { platform: 'twitch', externalId: sharedId, title: 'On Twitch' })
    await insertItem(creatorId, { platform: 'youtube', externalId: sharedId, title: 'On YouTube' })
    await insertItemSnapshot(creatorId, 'twitch', sharedId, '2026-08-05T12:00:00.000Z', {
      views: 11,
    })
    await insertItemSnapshot(creatorId, 'youtube', sharedId, '2026-08-06T12:00:00.000Z', {
      views: 22,
    })

    const { rows } = await listContent(creatorId, NEWEST_FIRST)
    const byTitle = Object.fromEntries(rows.map((row) => [row.title, row.metrics]))

    expect(byTitle).toEqual({ 'On Twitch': { views: 11 }, 'On YouTube': { views: 22 } })
  })

  it('returns only the given creator’s items and metrics', async () => {
    const creatorId = newCreatorId()
    const otherCreatorId = newCreatorId()
    const mine = await insertItem(creatorId, { title: 'Mine' })
    await insertItem(otherCreatorId, { title: 'Theirs' })
    await insertItemSnapshot(otherCreatorId, 'twitch', mine.externalId, '2026-08-05T12:00:00Z', {
      views: 999,
    })

    const { rows } = await listContent(creatorId, NEWEST_FIRST)

    expect(rows.map((row) => row.title)).toEqual(['Mine'])
    expect(rows[0]?.metrics).toEqual({})
  })

  // The channel-scope backfill strip keys on midnight capturedAt; it must
  // never reach item rows, which share the pipeline prefix.
  it('keeps a YouTube item’s views captured at exact UTC midnight', async () => {
    const creatorId = newCreatorId()
    const item = await insertItem(creatorId, { platform: 'youtube', type: 'video' })
    await insertItemSnapshot(creatorId, 'youtube', item.externalId, '2026-08-05T00:00:00.000Z', {
      views: 500,
    })

    const {
      rows: [row],
    } = await listContent(creatorId, NEWEST_FIRST)

    expect(row?.metrics).toEqual({ views: 500 })
  })

  it('filters by platform', async () => {
    const creatorId = newCreatorId()
    await insertItem(creatorId, { platform: 'twitch', title: 'Twitch VOD' })
    await insertItem(creatorId, { platform: 'youtube', type: 'video', title: 'YouTube video' })

    const { rows } = await listContent(creatorId, { ...NEWEST_FIRST, platform: 'youtube' })

    expect(rows.map((row) => row.title)).toEqual(['YouTube video'])
  })

  it('filters by type', async () => {
    const creatorId = newCreatorId()
    await insertItem(creatorId, { type: 'vod', title: 'The VOD' })
    await insertItem(creatorId, { type: 'clip', title: 'The clip' })

    const { rows } = await listContent(creatorId, { ...NEWEST_FIRST, type: 'clip' })

    expect(rows.map((row) => row.title)).toEqual(['The clip'])
  })

  describe('sorting', () => {
    async function seedThree(creatorId: string): Promise<void> {
      const a = await insertItem(creatorId, {
        title: 'Bravo',
        publishedAt: new Date('2026-08-01T00:00:00Z'),
      })
      const b = await insertItem(creatorId, {
        title: 'alpha',
        publishedAt: new Date('2026-08-03T00:00:00Z'),
      })
      await insertItem(creatorId, {
        title: 'Charlie',
        publishedAt: new Date('2026-08-02T00:00:00Z'),
      })
      await insertItemSnapshot(creatorId, 'twitch', a.externalId, '2026-08-05T12:00:00Z', {
        views: 50,
      })
      await insertItemSnapshot(creatorId, 'twitch', b.externalId, '2026-08-05T12:00:00Z', {
        views: 900,
      })
    }

    it('defaults to newest first', async () => {
      const creatorId = newCreatorId()
      await seedThree(creatorId)

      const { rows } = await listContent(creatorId, NEWEST_FIRST)

      expect(rows.map((row) => row.title)).toEqual(['alpha', 'Charlie', 'Bravo'])
    })

    it('sorts publishedAt ascending', async () => {
      const creatorId = newCreatorId()
      await seedThree(creatorId)

      const { rows } = await listContent(creatorId, { sort: 'publishedAt', dir: 'asc' })

      expect(rows.map((row) => row.title)).toEqual(['Bravo', 'Charlie', 'alpha'])
    })

    it('sorts titles case-insensitively', async () => {
      const creatorId = newCreatorId()
      await seedThree(creatorId)

      const { rows: asc } = await listContent(creatorId, { sort: 'title', dir: 'asc' })
      const { rows: desc } = await listContent(creatorId, { sort: 'title', dir: 'desc' })

      expect(asc.map((row) => row.title)).toEqual(['alpha', 'Bravo', 'Charlie'])
      expect(desc.map((row) => row.title)).toEqual(['Charlie', 'Bravo', 'alpha'])
    })

    // The table shows "Untitled Clip" for a blank title and trims whitespace,
    // so the sort orders what the reader sees, not the stored string.
    it('sorts titles by the displayed title', async () => {
      const creatorId = newCreatorId()
      await insertItem(creatorId, { type: 'clip', title: '' })
      await insertItem(creatorId, { title: 'Zulu' })
      await insertItem(creatorId, { title: '   bravo' })

      const { rows: asc } = await listContent(creatorId, { sort: 'title', dir: 'asc' })

      expect(asc.map((row) => row.title)).toEqual(['   bravo', '', 'Zulu'])
    })

    it('breaks title ties newest first in either direction', async () => {
      const creatorId = newCreatorId()
      await insertItem(creatorId, {
        title: 'same',
        publishedAt: new Date('2026-08-01T00:00:00Z'),
      })
      await insertItem(creatorId, {
        title: 'Same',
        publishedAt: new Date('2026-08-02T00:00:00Z'),
      })

      const { rows: asc } = await listContent(creatorId, { sort: 'title', dir: 'asc' })
      const { rows: desc } = await listContent(creatorId, { sort: 'title', dir: 'desc' })

      expect(asc.map((row) => row.title)).toEqual(['Same', 'same'])
      expect(desc.map((row) => row.title)).toEqual(['Same', 'same'])
    })

    // An item with no reading is unknown, not zero: it sinks to the bottom in
    // both directions rather than posing as the smallest figure.
    it('sorts by a metric with unmeasured items last in either direction', async () => {
      const creatorId = newCreatorId()
      await seedThree(creatorId)

      const { rows: desc } = await listContent(creatorId, { sort: 'views', dir: 'desc' })
      const { rows: asc } = await listContent(creatorId, { sort: 'views', dir: 'asc' })

      expect(desc.map((row) => row.title)).toEqual(['alpha', 'Bravo', 'Charlie'])
      expect(asc.map((row) => row.title)).toEqual(['Bravo', 'alpha', 'Charlie'])
    })

    // The comparator sees pairs in whatever order the sort algorithm picks,
    // which follows storage order — pin the rule from the other side too.
    it('keeps unmeasured items last whatever order the items were stored in', async () => {
      const creatorId = newCreatorId()
      await insertItem(creatorId, { title: 'Unmeasured, stored first' })
      const measured = await insertItem(creatorId, { title: 'Measured, stored second' })
      await insertItemSnapshot(creatorId, 'twitch', measured.externalId, '2026-08-05T12:00:00Z', {
        views: 3,
      })

      const { rows: desc } = await listContent(creatorId, { sort: 'views', dir: 'desc' })
      const { rows: asc } = await listContent(creatorId, { sort: 'views', dir: 'asc' })

      const expected = ['Measured, stored second', 'Unmeasured, stored first']
      expect(desc.map((row) => row.title)).toEqual(expected)
      expect(asc.map((row) => row.title)).toEqual(expected)
    })

    it('breaks metric ties newest first', async () => {
      const creatorId = newCreatorId()
      await insertItem(creatorId, {
        title: 'Older',
        publishedAt: new Date('2026-08-01T00:00:00Z'),
      })
      await insertItem(creatorId, {
        title: 'Newer',
        publishedAt: new Date('2026-08-02T00:00:00Z'),
      })

      const { rows: asc } = await listContent(creatorId, { sort: 'likes', dir: 'asc' })
      const { rows: desc } = await listContent(creatorId, { sort: 'likes', dir: 'desc' })

      expect(asc.map((row) => row.title)).toEqual(['Newer', 'Older'])
      expect(desc.map((row) => row.title)).toEqual(['Newer', 'Older'])
    })

    it('rejects a sort column outside the whitelist', async () => {
      await expect(
        listContent(newCreatorId(), { sort: 'raw.secret', dir: 'desc' }),
      ).rejects.toBeInstanceOf(ZodError)
    })
  })

  // Issue #82: the read is bounded to the newest CONTENT_LIST_LIMIT items of
  // the filtered library; sorting ranks that window, and the caller is told
  // when older items were left out.
  describe('bounded read', () => {
    const DAY_MS = 86400000
    const FIRST_PUBLISHED = Date.UTC(2025, 0, 1)

    async function insertMany(creatorId: string, count: number): Promise<ContentItemDoc[]> {
      const now = new Date()
      const docs: ContentItemDoc[] = Array.from({ length: count }, (_, index) => ({
        _id: new ObjectId(),
        creatorId,
        platform: 'twitch',
        type: 'clip',
        externalId: `ext-${randomUUID()}`,
        title: `Clip ${index}`,
        publishedAt: new Date(FIRST_PUBLISHED + index * DAY_MS),
        url: 'https://clips.twitch.tv/x',
        raw: {},
        firstSeenAt: now,
        lastSyncAt: now,
      }))
      await collections().contentItems.insertMany(docs)
      return docs
    }

    it('reports an untruncated list when the library fits the bound', async () => {
      const creatorId = newCreatorId()
      await insertMany(creatorId, CONTENT_LIST_LIMIT)

      const { rows, truncated } = await listContent(creatorId, NEWEST_FIRST)

      expect(rows).toHaveLength(CONTENT_LIST_LIMIT)
      expect(truncated).toBe(false)
    })

    it('keeps only the newest items and flags the list as truncated', async () => {
      const creatorId = newCreatorId()
      const docs = await insertMany(creatorId, CONTENT_LIST_LIMIT + 1)
      const oldestId = docs[0]?._id.toHexString()

      const { rows, truncated } = await listContent(creatorId, { sort: 'title', dir: 'asc' })

      expect(oldestId).toBeDefined()
      expect(rows).toHaveLength(CONTENT_LIST_LIMIT)
      expect(truncated).toBe(true)
      expect(rows.map((row) => row.id)).not.toContain(oldestId)
    })

    // A metric sort ranks the window it was given: an item outside it is not
    // fetched, so neither it nor its readings can surface.
    it('sorts by a metric within the newest items only', async () => {
      const creatorId = newCreatorId()
      const docs = await insertMany(creatorId, CONTENT_LIST_LIMIT + 1)
      const [oldest, inside] = docs
      if (oldest === undefined || inside === undefined) throw new Error('seed failed')
      await insertItemSnapshot(creatorId, 'twitch', oldest.externalId, '2026-08-05T12:00:00Z', {
        views: 1_000_000,
      })
      await insertItemSnapshot(creatorId, 'twitch', inside.externalId, '2026-08-05T12:00:00Z', {
        views: 5,
      })

      const { rows } = await listContent(creatorId, { sort: 'views', dir: 'desc' })

      expect(rows[0]).toMatchObject({ id: inside._id.toHexString(), metrics: { views: 5 } })
      expect(rows.map((row) => row.id)).not.toContain(oldest._id.toHexString())
    })

    // Items sharing a publish time straddle the bound: without a unique
    // tiebreak which of them the window keeps is up to the query plan. The
    // read index happens to return ties by _id whatever the sort asks for, so
    // the rows alone cannot show the tiebreak is requested: check the sort too.
    it('breaks publish-time ties at the bound by id, highest first', async () => {
      const creatorId = newCreatorId()
      await insertMany(creatorId, CONTENT_LIST_LIMIT - 2)
      const sharedInstant = new Date('2020-01-01T00:00:00Z')
      const tied: ContentItemDoc[] = []
      // Inserted in ascending id order, the opposite of the wanted order.
      for (let index = 0; index < 4; index += 1) {
        tied.push(await insertItem(creatorId, { publishedAt: sharedInstant }))
      }
      const [first, second, third, fourth] = tied.map((doc) => doc._id.toHexString())

      const sort = vi.spyOn(FindCursor.prototype, 'sort')
      const { rows, truncated } = await listContent(creatorId, NEWEST_FIRST)
      const sortSpecs = sort.mock.calls.map(([spec]) => Object.entries(spec ?? {}))
      sort.mockRestore()

      // Entries, not an object: the key order is part of a sort.
      expect(sortSpecs).toEqual([
        [
          ['publishedAt', -1],
          ['_id', -1],
        ],
      ])
      expect(truncated).toBe(true)
      expect(rows.slice(-2).map((row) => row.id)).toEqual([fourth, third])
      const ids = rows.map((row) => row.id)
      expect(ids).not.toContain(first)
      expect(ids).not.toContain(second)
    })

    // The filter runs in the database before the bound, so a narrow filter
    // reaches items older than the unfiltered window.
    it('applies the filters before the bound', async () => {
      const creatorId = newCreatorId()
      await insertMany(creatorId, CONTENT_LIST_LIMIT)
      const old = await insertItem(creatorId, {
        type: 'vod',
        title: 'Old VOD',
        publishedAt: new Date('2020-01-01T00:00:00Z'),
      })

      const all = await listContent(creatorId, NEWEST_FIRST)
      const vods = await listContent(creatorId, { ...NEWEST_FIRST, type: 'vod' })

      expect(all.truncated).toBe(true)
      expect(vods).toEqual({
        rows: [expect.objectContaining({ id: old._id.toHexString() })],
        truncated: false,
      })
    })

    it('reads the next window for page 2, sorted within it, with its metrics', async () => {
      const creatorId = newCreatorId()
      const docs = await insertMany(creatorId, CONTENT_LIST_LIMIT + 2)
      const [oldest, second, newest] = [docs[0], docs[1], docs.at(-1)]
      if (oldest === undefined || second === undefined || newest === undefined) {
        throw new Error('seed failed')
      }
      await insertItemSnapshot(creatorId, 'twitch', oldest.externalId, '2026-08-05T12:00:00Z', {
        views: 9,
      })
      await insertItemSnapshot(creatorId, 'twitch', newest.externalId, '2026-08-05T12:00:00Z', {
        views: 1_000_000,
      })

      const { rows, truncated } = await listContent(creatorId, {
        sort: 'views',
        dir: 'desc',
        page: 2,
      })

      expect(rows.map((row) => row.id)).toEqual([
        oldest._id.toHexString(),
        second._id.toHexString(),
      ])
      expect(rows[0]?.metrics).toEqual({ views: 9 })
      expect(truncated).toBe(false)
    })

    it('flags older items past a later page too', async () => {
      const creatorId = newCreatorId()
      await insertMany(creatorId, CONTENT_LIST_LIMIT * 2 + 1)

      const { rows, truncated } = await listContent(creatorId, { ...NEWEST_FIRST, page: 2 })

      expect(rows).toHaveLength(CONTENT_LIST_LIMIT)
      expect(truncated).toBe(true)
    })

    it('is empty past the end', async () => {
      const creatorId = newCreatorId()
      await insertMany(creatorId, 1)

      expect(await listContent(creatorId, { ...NEWEST_FIRST, page: 2 })).toEqual({
        rows: [],
        truncated: false,
      })
    })

    it('neither repeats nor drops items sharing a publish time across pages', async () => {
      const creatorId = newCreatorId()
      const sharedInstant = new Date('2026-08-01T12:00:00.000Z')
      const docs = await insertMany(creatorId, CONTENT_LIST_LIMIT + 3)
      await collections().contentItems.updateMany(
        { creatorId },
        { $set: { publishedAt: sharedInstant } },
      )

      const first = await listContent(creatorId, NEWEST_FIRST)
      const next = await listContent(creatorId, { ...NEWEST_FIRST, page: 2 })

      const ids = [...first.rows, ...next.rows].map((row) => row.id)
      expect(ids).toEqual(docs.map((doc) => doc._id.toHexString()).reverse())
    })

    it.each([0, -1, 1.5, MAX_CONTENT_PAGE + 1])('rejects page %d', async (page) => {
      await expect(listContent(newCreatorId(), { ...NEWEST_FIRST, page })).rejects.toBeInstanceOf(
        ZodError,
      )
    })
  })
})
