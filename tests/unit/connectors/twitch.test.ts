// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Collection, ObjectId } from 'mongodb'
import { collections, type ContentItemDoc, type PlatformAccountDoc } from '@/db'
import { decryptToken, encryptToken } from '@/lib/token-crypto'
import { env } from '@/env'
import { logger } from '@/lib/logger'

vi.mock('@/lib/report-error', () => ({
  reportError: vi.fn(),
}))

import { reportError } from '@/lib/report-error'
import {
  twitchConnector,
  checkLive,
  TwitchApiError,
  TwitchValidationError,
  TwitchRateLimitError,
  __setSleepForTesting,
} from '@/lib/connectors/twitch'

const FIXTURES_DIR = join(process.cwd(), 'tests', 'fixtures', 'twitch')
const VALIDATE_URL = 'https://id.twitch.tv/oauth2/validate'
const HELIX_BASE = 'https://api.twitch.tv/helix'
const BROADCASTER_ID = 'bcaster123'
const SECONDS_TO_MS = 1000

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURES_DIR, `${name}.json`), 'utf8'))
}

/**
 * The (platform, externalId) index is globally unique and this suite never
 * wipes collections, so tests that insert a contentItems doc directly (not
 * via the connector's own upsert) need externalIds no other test in the
 * file has used. This clones a list-envelope fixture with its single item's
 * `id` swapped to the caller's unique value, keeping every other field.
 */
function fixtureWithId(name: string, id: string): unknown {
  const clone = fixture(name) as { data: Array<Record<string, unknown>> }
  if (clone.data[0]) clone.data[0]!.id = id
  return clone
}

/** Synthetic Get Videos id-batch response for the >100-item chunking test. */
function makeVideosResponse(ids: string[]): unknown {
  return {
    data: ids.map((id, index) => ({
      id,
      title: `Video ${id}`,
      url: `https://www.twitch.tv/videos/${id}`,
      thumbnail_url: `https://example.com/${id}.jpg`,
      view_count: index,
      published_at: '2026-08-01T00:00:00Z',
    })),
    pagination: {},
  }
}

interface RouteFixture {
  ok?: boolean
  status?: number
  headers?: Record<string, string>
  body?: unknown
}

/** Route key of the recent-clips read, whose two dates move with the clock. */
const RECENT_CLIPS_URL = `${HELIX_BASE}/clips?broadcaster_id=${BROADCASTER_ID}&first=100&recent`

function routeKey(url: string): string {
  const { searchParams } = new URL(url)
  const isRecentClips = searchParams.has('started_at') && searchParams.has('ended_at')
  return isRecentClips && !searchParams.has('after') ? RECENT_CLIPS_URL : url
}

interface FetchRouter {
  fetchMock: ReturnType<typeof vi.fn>
  queue: (url: string, response: RouteFixture) => void
}

function createFetchRouter(): FetchRouter {
  const routes = new Map<string, RouteFixture[]>()
  const fetchMock = vi.fn(async (url: string) => {
    const list = routes.get(routeKey(url))
    if (!list || list.length === 0) {
      throw new Error(`unexpected fetch call with no queued response: ${url}`)
    }
    const response = list.shift()!
    return {
      ok: response.ok ?? true,
      status: response.status ?? 200,
      headers: { get: (name: string) => response.headers?.[name] ?? null },
      json: async () => response.body,
    }
  })
  vi.stubGlobal('fetch', fetchMock)
  return {
    fetchMock,
    queue: (url, response) => {
      const list = routes.get(url) ?? []
      list.push(response)
      routes.set(url, list)
    },
  }
}

function queueValidateOk(router: FetchRouter): void {
  router.queue(VALIDATE_URL, { ok: true, body: {} })
}

async function seedAccount(
  overrides: Partial<PlatformAccountDoc> = {},
): Promise<PlatformAccountDoc> {
  const doc: PlatformAccountDoc = {
    _id: new ObjectId(),
    creatorId: new ObjectId().toHexString(),
    platform: 'twitch',
    externalId: BROADCASTER_ID,
    handle: 'Bcaster',
    accessToken: encryptToken('current-access-token'),
    refreshToken: encryptToken('current-refresh-token'),
    tokenExpiresAt: new Date(Date.now() + 3600 * SECONDS_TO_MS),
    scopes: ['channel:read:subscriptions', 'moderator:read:followers'],
    status: 'active',
    linkedAt: new Date(),
    ...overrides,
  }
  await collections().platformAccounts.insertOne(doc)
  return doc
}

async function seedContentItem(
  creatorId: string,
  overrides: Partial<ContentItemDoc> = {},
): Promise<ContentItemDoc> {
  const doc: ContentItemDoc = {
    _id: new ObjectId(),
    creatorId,
    platform: 'twitch',
    type: 'vod',
    externalId: 'vod-1',
    title: 'VOD One',
    publishedAt: new Date('2026-08-01T12:05:00Z'),
    url: 'https://www.twitch.tv/videos/vod-1',
    raw: {},
    firstSeenAt: new Date(),
    lastSyncAt: new Date(),
    ...overrides,
  }
  await collections().contentItems.insertOne(doc)
  return doc
}

// metricSnapshots must exist as a time-series collection before any insert —
// tests/globalSetup.ts pre-creates it once, before all parallel workers, so
// no per-suite ordering guard is needed here.

afterEach(() => {
  vi.unstubAllGlobals()
  vi.mocked(reportError).mockClear()
})

describe('syncChannel', () => {
  it('happy path: inserts one channel-scope snapshot with followers/subscribers/subPoints', async () => {
    const account = await seedAccount()
    const router = createFetchRouter()
    queueValidateOk(router)
    router.queue(`${HELIX_BASE}/channels/followers?broadcaster_id=${BROADCASTER_ID}&first=1`, {
      body: fixture('followers'),
    })
    router.queue(`${HELIX_BASE}/subscriptions?broadcaster_id=${BROADCASTER_ID}&first=1`, {
      body: fixture('subscriptions'),
    })

    await twitchConnector.syncChannel(account)

    const snapshots = await collections()
      .metricSnapshots.find({ 'meta.creatorId': account.creatorId, 'meta.scope': 'channel' })
      .toArray()
    expect(snapshots).toHaveLength(1)
    expect(snapshots[0]!.meta).toEqual({
      creatorId: account.creatorId,
      platform: 'twitch',
      scope: 'channel',
    })
    expect(snapshots[0]!.metrics).toEqual({ followers: 42, subscribers: 7, subPoints: 8 })
    expect(snapshots[0]!.capturedAt).toBeInstanceOf(Date)
  })

  it('request shape: validate uses OAuth header, helix calls use Bearer + Client-Id, no secret in any URL', async () => {
    const account = await seedAccount()
    const router = createFetchRouter()
    queueValidateOk(router)
    router.queue(`${HELIX_BASE}/channels/followers?broadcaster_id=${BROADCASTER_ID}&first=1`, {
      body: fixture('followers'),
    })
    router.queue(`${HELIX_BASE}/subscriptions?broadcaster_id=${BROADCASTER_ID}&first=1`, {
      body: fixture('subscriptions'),
    })

    await twitchConnector.syncChannel(account)

    const calls = router.fetchMock.mock.calls as [string, RequestInit][]
    const [validateUrl, validateInit] = calls[0]!
    expect(validateUrl).toBe(VALIDATE_URL)
    expect((validateInit.headers as Record<string, string>).Authorization).toBe(
      'OAuth current-access-token',
    )
    expect(validateUrl).not.toContain(env.AUTH_TWITCH_SECRET)

    const [followersUrl, followersInit] = calls[1]!
    expect(followersUrl).not.toContain(env.AUTH_TWITCH_SECRET)
    const followersHeaders = followersInit.headers as Record<string, string>
    expect(followersHeaders.Authorization).toBe('Bearer current-access-token')
    expect(followersHeaders['Client-Id']).toBe(env.AUTH_TWITCH_ID)
  })
})

describe('syncContent', () => {
  it('happy path: upserts vod and clip content items with correct fields', async () => {
    const account = await seedAccount()
    const router = createFetchRouter()
    queueValidateOk(router)
    router.queue(`${HELIX_BASE}/videos?user_id=${BROADCASTER_ID}&type=archive&first=100`, {
      body: fixture('videos-page1'),
    })
    router.queue(
      `${HELIX_BASE}/videos?user_id=${BROADCASTER_ID}&type=archive&first=100&after=page2cursor`,
      { body: fixture('videos-page2') },
    )
    router.queue(`${HELIX_BASE}/clips?broadcaster_id=${BROADCASTER_ID}&first=100`, {
      body: fixture('clips-page1'),
    })

    router.queue(RECENT_CLIPS_URL, { body: fixture('clips-empty') })
    await twitchConnector.syncContent(account)

    const vod = await collections().contentItems.findOne({
      platform: 'twitch',
      externalId: 'vod-1',
    })
    expect(vod).not.toBeNull()
    expect(vod!.type).toBe('vod')
    expect(vod!.title).toBe('VOD One')
    expect(vod!.url).toBe('https://www.twitch.tv/videos/vod-1')
    expect(vod!.thumbnailUrl).toBe('https://example.com/vod-1.jpg')
    expect(vod!.publishedAt).toEqual(new Date('2026-08-01T12:05:00Z'))
    expect(vod!.creatorId).toBe(account.creatorId)
    expect(vod!.durationSec).toBeUndefined()
    expect(vod!.raw).toMatchObject({ id: 'vod-1', duration: '1h2m3s' })
    expect(vod!.firstSeenAt).toBeInstanceOf(Date)
    expect(vod!.lastSyncAt).toBeInstanceOf(Date)

    const clip = await collections().contentItems.findOne({
      platform: 'twitch',
      externalId: 'clip-1',
    })
    expect(clip).not.toBeNull()
    expect(clip!.type).toBe('clip')
    expect(clip!.title).toBe('Great Clip')
    expect(clip!.publishedAt).toEqual(new Date('2026-08-03T12:00:00Z'))
    expect(clip!.raw).toMatchObject({ id: 'clip-1', duration: 22.5 })
  })

  it('stores the verbatim provider item in raw, unknown fields included', async () => {
    const account = await seedAccount()
    const router = createFetchRouter()
    queueValidateOk(router)
    const vodId = `raw-vod-${Date.now()}-${Math.random()}`
    const clipId = `raw-clip-${Date.now()}-${Math.random()}`
    const vodBody = fixtureWithId('videos-page2', vodId) as { data: Array<Record<string, unknown>> }
    vodBody.data[0]!.future_field = { nested: 'vod-extra' }
    const clipBody = fixtureWithId('clips-page1', clipId) as {
      data: Array<Record<string, unknown>>
    }
    clipBody.data[0]!.future_field = 'clip-extra'
    const vodSent = structuredClone(vodBody.data[0])
    const clipSent = structuredClone(clipBody.data[0])
    router.queue(`${HELIX_BASE}/videos?user_id=${BROADCASTER_ID}&type=archive&first=100`, {
      body: { data: vodBody.data, pagination: {} },
    })
    router.queue(`${HELIX_BASE}/clips?broadcaster_id=${BROADCASTER_ID}&first=100`, {
      body: { data: clipBody.data, pagination: {} },
    })

    router.queue(RECENT_CLIPS_URL, { body: fixture('clips-empty') })
    await twitchConnector.syncContent(account)

    const { contentItems } = collections()
    const vod = await contentItems.findOne({ platform: 'twitch', externalId: vodId })
    const clip = await contentItems.findOne({ platform: 'twitch', externalId: clipId })
    expect(vod?.raw).toEqual(vodSent)
    expect(clip?.raw).toEqual(clipSent)
    expect(vod?.title).toBe((vodSent as { title: string }).title)
    expect(clip?.title).toBe((clipSent as { title: string }).title)
  })

  it('pagination: 2-page VOD fixture passes the cursor via after= and upserts both pages', async () => {
    const account = await seedAccount()
    const router = createFetchRouter()
    queueValidateOk(router)
    router.queue(`${HELIX_BASE}/videos?user_id=${BROADCASTER_ID}&type=archive&first=100`, {
      body: fixture('videos-page1'),
    })
    router.queue(
      `${HELIX_BASE}/videos?user_id=${BROADCASTER_ID}&type=archive&first=100&after=page2cursor`,
      { body: fixture('videos-page2') },
    )
    router.queue(`${HELIX_BASE}/clips?broadcaster_id=${BROADCASTER_ID}&first=100`, {
      body: fixture('clips-empty'),
    })

    router.queue(RECENT_CLIPS_URL, { body: fixture('clips-empty') })
    await twitchConnector.syncContent(account)

    const vod1 = await collections().contentItems.findOne({
      platform: 'twitch',
      externalId: 'vod-1',
    })
    const vod2 = await collections().contentItems.findOne({
      platform: 'twitch',
      externalId: 'vod-2',
    })
    expect(vod1).not.toBeNull()
    expect(vod2).not.toBeNull()
    expect(vod2!.title).toBe('VOD Two')
    // Confirms the second-page URL (with after=page2cursor) was actually
    // requested, not just queued.
    expect(router.fetchMock).toHaveBeenCalledWith(
      `${HELIX_BASE}/videos?user_id=${BROADCASTER_ID}&type=archive&first=100&after=page2cursor`,
      expect.anything(),
    )
  })

  it('clips pagination: 2-page clips fixture passes the cursor via after= and upserts both pages', async () => {
    const account = await seedAccount()
    const router = createFetchRouter()
    queueValidateOk(router)
    router.queue(`${HELIX_BASE}/videos?user_id=${BROADCASTER_ID}&type=archive&first=100`, {
      body: fixture('videos-empty'),
    })
    router.queue(`${HELIX_BASE}/clips?broadcaster_id=${BROADCASTER_ID}&first=100`, {
      body: fixture('clips-page1-with-cursor'),
    })
    router.queue(
      `${HELIX_BASE}/clips?broadcaster_id=${BROADCASTER_ID}&first=100&after=clipsPage2cursor`,
      { body: fixture('clips-page2') },
    )

    router.queue(RECENT_CLIPS_URL, { body: fixture('clips-empty') })
    await twitchConnector.syncContent(account)

    const clip1 = await collections().contentItems.findOne({
      platform: 'twitch',
      externalId: 'clip-1',
    })
    const clip2 = await collections().contentItems.findOne({
      platform: 'twitch',
      externalId: 'clip-2',
    })
    expect(clip1).not.toBeNull()
    expect(clip2).not.toBeNull()
    expect(clip2!.title).toBe('Another Great Clip')
  })

  it('malformed item in the list is skipped (reportError called), well-formed siblings still land', async () => {
    const account = await seedAccount()
    const router = createFetchRouter()
    queueValidateOk(router)
    router.queue(`${HELIX_BASE}/videos?user_id=${BROADCASTER_ID}&type=archive&first=100`, {
      body: fixture('videos-malformed'),
    })
    router.queue(`${HELIX_BASE}/clips?broadcaster_id=${BROADCASTER_ID}&first=100`, {
      body: fixture('clips-empty'),
    })

    router.queue(RECENT_CLIPS_URL, { body: fixture('clips-empty') })
    await twitchConnector.syncContent(account)

    const good = await collections().contentItems.findOne({
      platform: 'twitch',
      externalId: 'vod-good',
    })
    expect(good).not.toBeNull()
    const bad = await collections().contentItems.findOne({
      platform: 'twitch',
      externalId: 'vod-bad',
    })
    expect(bad).toBeNull()
    expect(reportError).toHaveBeenCalledTimes(1)
  })

  it('re-running syncContent on the same fixtures does not create duplicate contentItems', async () => {
    const account = await seedAccount()

    for (let i = 0; i < 2; i += 1) {
      const router = createFetchRouter()
      queueValidateOk(router)
      router.queue(`${HELIX_BASE}/videos?user_id=${BROADCASTER_ID}&type=archive&first=100`, {
        body: fixture('videos-page1'),
      })
      router.queue(
        `${HELIX_BASE}/videos?user_id=${BROADCASTER_ID}&type=archive&first=100&after=page2cursor`,
        { body: fixture('videos-page2') },
      )
      router.queue(`${HELIX_BASE}/clips?broadcaster_id=${BROADCASTER_ID}&first=100`, {
        body: fixture('clips-page1'),
      })
      router.queue(RECENT_CLIPS_URL, { body: fixture('clips-empty') })
      await twitchConnector.syncContent(account)
      vi.unstubAllGlobals()
    }

    const vodCount = await collections().contentItems.countDocuments({
      platform: 'twitch',
      externalId: 'vod-1',
    })
    const clipCount = await collections().contentItems.countDocuments({
      platform: 'twitch',
      externalId: 'clip-1',
    })
    expect(vodCount).toBe(1)
    expect(clipCount).toBe(1)
  })

  describe('clips, against a Twitch that keeps to its documented window', () => {
    const NOW = new Date('2026-08-20T06:00:00.000Z')
    const LONG_AGO = new Date('2026-05-01T00:00:00.000Z')
    const PAGE_LIMIT = 20

    interface FakeClip {
      readonly id: string
      readonly created_at: string
      readonly view_count: number
    }

    function daysBefore(days: number): Date {
      return new Date(NOW.getTime() - days * 24 * 60 * 60 * SECONDS_TO_MS)
    }

    function newClip(created: Date, viewCount: number): FakeClip {
      return { id: randomUUID(), created_at: created.toISOString(), view_count: viewCount }
    }

    /**
     * Most viewed first; `started_at` alone ends a week later. `reach` is how
     * many clips one query can page through. Returns each clips query sent.
     */
    function fakeClipsApi(
      clips: readonly FakeClip[],
      pageSize = 100,
      reach = 1000,
    ): URLSearchParams[] {
      const queries: URLSearchParams[] = []
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: string) => {
          const { pathname, searchParams } = new URL(input)
          if (pathname !== '/helix/clips') return Response.json({ data: [], pagination: {} })
          queries.push(searchParams)
          const start = searchParams.get('started_at')
          const from = start ? Date.parse(start) : 0
          const end = searchParams.get('ended_at')
          const weekLater = from + 7 * 24 * 60 * 60 * SECONDS_TO_MS
          const until = end ? Date.parse(end) : start ? weekLater : Infinity
          const found = clips
            .filter((c) => Date.parse(c.created_at) >= from && Date.parse(c.created_at) <= until)
            .sort((a, b) => b.view_count - a.view_count)
            .slice(0, reach)
          // A cursor belongs to the query that handed it out.
          const query = start ? 'dated' : 'all'
          const [owner, offset] = (searchParams.get('after') ?? `${query}:0`).split(':')
          if (owner !== query) return new Response('{}', { status: 400 })
          const next = Number(offset) + pageSize
          const data = found.slice(Number(offset), next).map((clip) => ({
            ...clip,
            title: 'Clip',
            url: `https://clips.twitch.tv/${clip.id}`,
            thumbnail_url: 'https://example.com/clip.jpg',
          }))
          const pagination = next < found.length ? { cursor: `${query}:${next}` } : {}
          return Response.json({ data, pagination })
        }),
      )
      return queries
    }

    async function storedClipIds(creatorId: string): Promise<string[]> {
      const rows = await collections().contentItems.find({ creatorId, type: 'clip' }).toArray()
      return rows.map((row) => row.externalId).sort()
    }

    const idsOf = (clips: readonly FakeClip[]): string[] => clips.map((clip) => clip.id).sort()

    beforeEach(() => {
      vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    })
    afterEach(() => {
      vi.useRealTimers()
      vi.restoreAllMocks()
    })

    // The token outlives the frozen clock, so no refresh is attempted.
    const linkedOn = (lastSyncAt: Date): Promise<PlatformAccountDoc> =>
      seedAccount({ lastSyncAt, tokenExpiresAt: new Date(NOW.getTime() + 3600 * SECONDS_TO_MS) })

    it('stores clips however long ago the last sign-in was, and those made before it', async () => {
      const account = await linkedOn(daysBefore(60))
      const clips = [newClip(LONG_AGO, 9), newClip(daysBefore(10), 5), newClip(daysBefore(0), 0)]
      fakeClipsApi(clips)

      await twitchConnector.syncContent(account)

      expect(await storedClipIds(account.creatorId)).toEqual(idsOf(clips))
    })

    it('stores a recent clip nobody watched when older clips fill the all-time read', async () => {
      const account = await linkedOn(daysBefore(1))
      const popular = [newClip(LONG_AGO, 900), newClip(LONG_AGO, 800)]
      const recent = [newClip(daysBefore(29), 0), newClip(daysBefore(1), 0)]
      fakeClipsApi([...popular, ...recent], 100, 2)

      await twitchConnector.syncContent(account)

      expect(await storedClipIds(account.creatorId)).toEqual(idsOf([...popular, ...recent]))
    })

    it('pages each read with its own cursor and keeps the dates of the recent one fixed', async () => {
      const account = await linkedOn(daysBefore(1))
      const old = [newClip(LONG_AGO, 9)]
      const recent = [newClip(daysBefore(3), 2), newClip(daysBefore(2), 1)]
      const queries = fakeClipsApi([...old, ...recent], 1)

      await twitchConnector.syncContent(account)

      expect(await storedClipIds(account.creatorId)).toEqual(idsOf([...old, ...recent]))
      const base = { broadcaster_id: BROADCASTER_ID, first: '100' }
      const dates = { started_at: daysBefore(30).toISOString(), ended_at: NOW.toISOString() }
      expect(queries.map((query) => Object.fromEntries(query))).toEqual([
        base,
        { ...base, after: 'all:1' },
        { ...base, after: 'all:2' },
        { ...base, ...dates },
        { ...base, ...dates, after: 'dated:1' },
      ])
    })

    it('writes a clip that both reads return once', async () => {
      const account = await linkedOn(daysBefore(1))
      const clip = newClip(daysBefore(2), 4)
      fakeClipsApi([clip])
      const bulkWrite = vi.spyOn(Collection.prototype, 'bulkWrite')

      await twitchConnector.syncContent(account)

      expect(await storedClipIds(account.creatorId)).toEqual([clip.id])
      expect(bulkWrite.mock.calls.flatMap(([operations]) => operations)).toHaveLength(1)
    })

    it.each([
      { failing: 'recent', stored: 'popular' },
      { failing: 'all-time', stored: 'recent' },
    ])('keeps the $stored clips when the $failing read fails, and still fails', async (read) => {
      const account = await linkedOn(daysBefore(1))
      const popular = [newClip(LONG_AGO, 900)]
      const recent = [newClip(daysBefore(1), 0)]
      fakeClipsApi([...popular, ...recent], 100, 1)
      const answer = fetch
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: string) => {
          const { pathname, searchParams } = new URL(input)
          const isRead = searchParams.has('started_at') === (read.failing === 'recent')
          if (pathname === '/helix/clips' && isRead) return new Response('{}', { status: 503 })
          return answer(input)
        }),
      )

      await expect(twitchConnector.syncContent(account)).rejects.toMatchObject({ status: 503 })

      const kept = read.stored === 'popular' ? popular : recent
      expect(await storedClipIds(account.creatorId)).toEqual(idsOf(kept))
    })

    it('throws the first failure and logs both when neither read works', async () => {
      const account = await linkedOn(daysBefore(1))
      const statuses = [503, 500]
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: string) =>
          new URL(input).pathname === '/helix/clips'
            ? new Response('{}', { status: statuses.shift()! })
            : Response.json({ data: [], pagination: {} }),
        ),
      )
      const warn = vi.spyOn(logger, 'warn')

      await expect(twitchConnector.syncContent(account)).rejects.toMatchObject({ status: 503 })

      const logged = [503, 500].map((status) => [
        { creatorId: account.creatorId, err: expect.objectContaining({ status }) },
        'fetchAllClips: a read failed',
      ])
      expect(warn.mock.calls).toEqual(logged)
    })

    it('stops paging a read that never runs out of cursors', async () => {
      const account = await linkedOn(daysBefore(1))
      const clips = Array.from({ length: PAGE_LIMIT + 5 }, (_, i) => newClip(LONG_AGO, i))
      const queries = fakeClipsApi(clips, 1)
      const warn = vi.spyOn(logger, 'warn')

      await twitchConnector.syncContent(account)

      expect(queries.filter((query) => !query.has('started_at'))).toHaveLength(PAGE_LIMIT)
      expect(warn.mock.calls).toEqual([
        [{ creatorId: account.creatorId, clips: PAGE_LIMIT }, 'fetchClips: stopped early'],
      ])
    })

    it('stores the other clips when the database refuses one', async () => {
      const account = await linkedOn(daysBefore(1))
      const clips = [newClip(daysBefore(1), 3), newClip(daysBefore(2), 2), newClip(LONG_AGO, 1)]
      fakeClipsApi(clips)
      const bulkWrite = Collection.prototype.bulkWrite
      vi.spyOn(Collection.prototype, 'bulkWrite').mockImplementation(function (
        this: Collection,
        operations,
        options,
      ) {
        // Setting a field and its own parent is a conflict the server refuses.
        const [first] = operations as unknown as { updateOne: { update: { $set: object } } }[]
        Object.assign(first!.updateOne.update.$set, { 'raw.id': 'conflict' })
        return bulkWrite.call(this, operations, options)
      })

      await expect(twitchConnector.syncContent(account)).rejects.toThrow()

      expect(await storedClipIds(account.creatorId)).toEqual(idsOf(clips.slice(1)))
    })
  })
})

describe('syncMetrics', () => {
  it('happy path: fetches current view_count for vod + clip items and inserts item-scope snapshots', async () => {
    const account = await seedAccount()
    const vodExternalId = `vod-metrics-${account.creatorId}`
    const clipExternalId = `clip-metrics-${account.creatorId}`
    const vodItem = await seedContentItem(account.creatorId, {
      type: 'vod',
      externalId: vodExternalId,
    })
    const clipItem = await seedContentItem(account.creatorId, {
      type: 'clip',
      externalId: clipExternalId,
      title: 'Great Clip',
      url: 'https://clips.twitch.tv/clip-1',
    })
    const router = createFetchRouter()
    queueValidateOk(router)
    router.queue(`${HELIX_BASE}/videos?id=${vodExternalId}`, {
      body: fixtureWithId('videos-metrics', vodExternalId),
    })
    router.queue(`${HELIX_BASE}/clips?id=${clipExternalId}`, {
      body: fixtureWithId('clips-metrics', clipExternalId),
    })

    await twitchConnector.syncMetrics(account, [vodItem, clipItem])

    const vodSnapshot = await collections().metricSnapshots.findOne({
      'meta.creatorId': account.creatorId,
      'meta.scope': 'item',
      'meta.itemExternalId': vodExternalId,
    })
    expect(vodSnapshot?.metrics).toEqual({ views: 1234 })
    const clipSnapshot = await collections().metricSnapshots.findOne({
      'meta.creatorId': account.creatorId,
      'meta.scope': 'item',
      'meta.itemExternalId': clipExternalId,
    })
    expect(clipSnapshot?.metrics).toEqual({ views: 567 })
  })

  it('chunks id batches into HELIX_PAGE_SIZE (100) groups when items exceed the Twitch id= cap', async () => {
    const account = await seedAccount()
    const ITEM_COUNT = 150
    const CHUNK_SIZE = 100
    const items: ContentItemDoc[] = []
    for (let i = 0; i < ITEM_COUNT; i += 1) {
      const externalId = `vod-batch-${account.creatorId}-${i}`
      items.push(await seedContentItem(account.creatorId, { type: 'vod', externalId }))
    }

    const chunk1 = items.slice(0, CHUNK_SIZE)
    const chunk2 = items.slice(CHUNK_SIZE)

    const router = createFetchRouter()
    queueValidateOk(router)
    router.queue(
      `${HELIX_BASE}/videos?${chunk1.map((item) => `id=${item.externalId}`).join('&')}`,
      { body: makeVideosResponse(chunk1.map((item) => item.externalId)) },
    )
    router.queue(
      `${HELIX_BASE}/videos?${chunk2.map((item) => `id=${item.externalId}`).join('&')}`,
      { body: makeVideosResponse(chunk2.map((item) => item.externalId)) },
    )

    await twitchConnector.syncMetrics(account, items)

    const videoCalls = router.fetchMock.mock.calls.filter((call) =>
      String(call[0]).includes('/videos'),
    )
    expect(videoCalls).toHaveLength(2)
    expect(String(videoCalls[0]![0])).toContain(`id=${chunk1[0]!.externalId}`)
    expect(String(videoCalls[0]![0])).not.toContain(`id=${chunk2[0]!.externalId}`)
    expect(String(videoCalls[1]![0])).toContain(`id=${chunk2[0]!.externalId}`)

    const snapshotCount = await collections().metricSnapshots.countDocuments({
      'meta.creatorId': account.creatorId,
      'meta.scope': 'item',
    })
    expect(snapshotCount).toBe(ITEM_COUNT)
  })

  it('clip-only items skip the vod batch fetch entirely', async () => {
    const account = await seedAccount()
    const clipExternalId = `clip-only-${account.creatorId}`
    const clipItem = await seedContentItem(account.creatorId, {
      type: 'clip',
      externalId: clipExternalId,
      title: 'Clip Only',
      url: 'https://clips.twitch.tv/clip-only',
    })
    const router = createFetchRouter()
    queueValidateOk(router)
    router.queue(`${HELIX_BASE}/clips?id=${clipExternalId}`, {
      body: fixtureWithId('clips-metrics', clipExternalId),
    })

    await twitchConnector.syncMetrics(account, [clipItem])

    const snapshot = await collections().metricSnapshots.findOne({
      'meta.creatorId': account.creatorId,
      'meta.itemExternalId': clipExternalId,
    })
    expect(snapshot?.metrics).toEqual({ views: 567 })
    expect(router.fetchMock.mock.calls.some((call) => String(call[0]).includes('/videos'))).toBe(
      false,
    )
  })

  it('an item not returned by the batch endpoint is skipped — no snapshot written for it', async () => {
    const account = await seedAccount()
    const vodItem = await seedContentItem(account.creatorId, {
      type: 'vod',
      externalId: 'vod-missing',
    })
    const router = createFetchRouter()
    queueValidateOk(router)
    router.queue(`${HELIX_BASE}/videos?id=vod-missing`, { body: fixture('videos-empty') })

    await twitchConnector.syncMetrics(account, [vodItem])

    const snapshot = await collections().metricSnapshots.findOne({
      'meta.creatorId': account.creatorId,
      'meta.itemExternalId': 'vod-missing',
    })
    expect(snapshot).toBeNull()
  })

  it('still measures clips when Twitch has none of the stored streams any more', async () => {
    const account = await seedAccount()
    const vodExternalId = `vod-expired-${account.creatorId}`
    const clipExternalId = `clip-kept-${account.creatorId}`
    const vodItem = await seedContentItem(account.creatorId, {
      type: 'vod',
      externalId: vodExternalId,
    })
    const clipItem = await seedContentItem(account.creatorId, {
      type: 'clip',
      externalId: clipExternalId,
    })
    const router = createFetchRouter()
    queueValidateOk(router)
    router.queue(`${HELIX_BASE}/videos?id=${vodExternalId}`, { ok: false, status: 404, body: {} })
    router.queue(`${HELIX_BASE}/clips?id=${clipExternalId}`, {
      body: fixtureWithId('clips-metrics', clipExternalId),
    })
    const warn = vi.spyOn(logger, 'warn')

    await twitchConnector.syncMetrics(account, [vodItem, clipItem])

    expect(warn.mock.calls).toEqual([
      [{ creatorId: account.creatorId, path: '/videos' }, 'fetchViewCounts: not found'],
    ])

    const snapshots = await collections()
      .metricSnapshots.find({ 'meta.creatorId': account.creatorId, 'meta.scope': 'item' })
      .toArray()
    expect(snapshots.map((snapshot) => snapshot.meta.itemExternalId)).toEqual([clipExternalId])
  })

  it('fails on any other error from the batch endpoint', async () => {
    const account = await seedAccount()
    const vodItem = await seedContentItem(account.creatorId, {
      type: 'vod',
      externalId: 'vod-server-error',
    })
    const router = createFetchRouter()
    queueValidateOk(router)
    router.queue(`${HELIX_BASE}/videos?id=vod-server-error`, { ok: false, status: 500, body: {} })

    await expect(twitchConnector.syncMetrics(account, [vodItem])).rejects.toThrow(TwitchApiError)
  })
})

describe('checkLive', () => {
  it('live: inserts a channel-scope snapshot with ccv = viewer_count', async () => {
    const account = await seedAccount()
    const router = createFetchRouter()
    queueValidateOk(router)
    router.queue(`${HELIX_BASE}/streams?user_id=${BROADCASTER_ID}`, {
      body: fixture('streams-live'),
    })

    await checkLive(account)

    const snapshot = await collections().metricSnapshots.findOne({
      'meta.creatorId': account.creatorId,
      'meta.scope': 'channel',
      'metrics.ccv': { $exists: true },
    })
    expect(snapshot?.metrics).toEqual({ ccv: 88 })
  })

  it('not live: writes zero snapshots', async () => {
    const account = await seedAccount()
    const router = createFetchRouter()
    queueValidateOk(router)
    router.queue(`${HELIX_BASE}/streams?user_id=${BROADCASTER_ID}`, {
      body: fixture('streams-offline'),
    })

    const before = await collections().metricSnapshots.countDocuments({
      'meta.creatorId': account.creatorId,
    })
    await checkLive(account)
    const after = await collections().metricSnapshots.countDocuments({
      'meta.creatorId': account.creatorId,
    })
    expect(after).toBe(before)
  })
})

describe('token validation retry', () => {
  it('validate 401 forces a refresh and retries once, then succeeds', async () => {
    const account = await seedAccount({
      tokenExpiresAt: new Date(Date.now() + 3600 * SECONDS_TO_MS),
    })
    const router = createFetchRouter()
    router.queue(VALIDATE_URL, { ok: false, status: 401, body: {} })
    router.queue('https://id.twitch.tv/oauth2/token', {
      body: {
        access_token: 'rotated-access-token',
        expires_in: 14400,
        refresh_token: 'rotated-refresh-token',
        scope: 'channel:read:subscriptions',
        token_type: 'bearer',
      },
    })
    router.queue(VALIDATE_URL, { ok: true, body: {} })
    router.queue(`${HELIX_BASE}/streams?user_id=${BROADCASTER_ID}`, {
      body: fixture('streams-offline'),
    })

    await expect(checkLive(account)).resolves.toBeUndefined()

    const doc = await collections().platformAccounts.findOne({ _id: account._id })
    expect(decryptToken(doc!.accessToken)).toBe('rotated-access-token')
  })

  it('a second validate 401 after the forced refresh throws TwitchValidationError', async () => {
    const account = await seedAccount({
      tokenExpiresAt: new Date(Date.now() + 3600 * SECONDS_TO_MS),
    })
    const router = createFetchRouter()
    router.queue(VALIDATE_URL, { ok: false, status: 401, body: {} })
    router.queue('https://id.twitch.tv/oauth2/token', {
      body: {
        access_token: 'still-bad-access-token',
        expires_in: 14400,
        refresh_token: 'still-bad-refresh-token',
        scope: 'channel:read:subscriptions',
        token_type: 'bearer',
      },
    })
    router.queue(VALIDATE_URL, { ok: false, status: 401, body: {} })

    await expect(checkLive(account)).rejects.toThrow(TwitchValidationError)
  })
})

describe('rate limiting', () => {
  // Must run before any test calls __setSleepForTesting — this is the only
  // test exercising the module's REAL (untouched) sleep implementation, via
  // fake timers so there is no genuine wall-clock wait.
  it('the real (non-overridden) sleep implementation waits and resolves, verified via fake timers', async () => {
    vi.useFakeTimers()
    try {
      const account = await seedAccount()
      const router = createFetchRouter()
      queueValidateOk(router)
      const resetEpochSec = Math.floor(Date.now() / SECONDS_TO_MS) + 2
      router.queue(`${HELIX_BASE}/streams?user_id=${BROADCASTER_ID}`, {
        ok: false,
        status: 429,
        headers: { 'Ratelimit-Reset': String(resetEpochSec) },
        body: {},
      })
      router.queue(`${HELIX_BASE}/streams?user_id=${BROADCASTER_ID}`, {
        body: fixture('streams-offline'),
      })

      const pending = checkLive(account)
      await vi.advanceTimersByTimeAsync(3000)
      await expect(pending).resolves.toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('a 429 with no Ratelimit-Reset header still retries (treats the wait as immediate)', async () => {
    __setSleepForTesting(vi.fn().mockResolvedValue(undefined))
    const account = await seedAccount()
    const router = createFetchRouter()
    queueValidateOk(router)
    router.queue(`${HELIX_BASE}/streams?user_id=${BROADCASTER_ID}`, {
      ok: false,
      status: 429,
      body: {},
    })
    router.queue(`${HELIX_BASE}/streams?user_id=${BROADCASTER_ID}`, {
      body: fixture('streams-offline'),
    })

    await expect(checkLive(account)).resolves.toBeUndefined()
  })

  it('429 waits per Ratelimit-Reset once, then succeeds', async () => {
    const sleepSpy = vi.fn().mockResolvedValue(undefined)
    __setSleepForTesting(sleepSpy)
    const account = await seedAccount()
    const router = createFetchRouter()
    queueValidateOk(router)
    const resetEpochSec = Math.floor(Date.now() / SECONDS_TO_MS) + 5
    router.queue(`${HELIX_BASE}/streams?user_id=${BROADCASTER_ID}`, {
      ok: false,
      status: 429,
      headers: { 'Ratelimit-Reset': String(resetEpochSec) },
      body: {},
    })
    router.queue(`${HELIX_BASE}/streams?user_id=${BROADCASTER_ID}`, {
      body: fixture('streams-offline'),
    })

    await expect(checkLive(account)).resolves.toBeUndefined()

    expect(sleepSpy).toHaveBeenCalledTimes(1)
    const waitedMs = sleepSpy.mock.calls[0]![0] as number
    expect(waitedMs).toBeGreaterThan(0)
    expect(waitedMs).toBeLessThanOrEqual(6000)
  })

  it('a non-429, non-OK helix response throws TwitchApiError', async () => {
    const account = await seedAccount()
    const router = createFetchRouter()
    queueValidateOk(router)
    router.queue(`${HELIX_BASE}/streams?user_id=${BROADCASTER_ID}`, {
      ok: false,
      status: 500,
      body: {},
    })

    await expect(checkLive(account)).rejects.toThrow(TwitchApiError)
  })

  it('a second 429 fails the run with TwitchRateLimitError', async () => {
    __setSleepForTesting(vi.fn().mockResolvedValue(undefined))
    const account = await seedAccount()
    const router = createFetchRouter()
    queueValidateOk(router)
    const resetEpochSec = Math.floor(Date.now() / SECONDS_TO_MS) + 5
    router.queue(`${HELIX_BASE}/streams?user_id=${BROADCASTER_ID}`, {
      ok: false,
      status: 429,
      headers: { 'Ratelimit-Reset': String(resetEpochSec) },
      body: {},
    })
    router.queue(`${HELIX_BASE}/streams?user_id=${BROADCASTER_ID}`, {
      ok: false,
      status: 429,
      headers: { 'Ratelimit-Reset': String(resetEpochSec) },
      body: {},
    })

    await expect(checkLive(account)).rejects.toThrow(TwitchRateLimitError)
  })
})
