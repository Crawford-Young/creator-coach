// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ObjectId } from 'mongodb'
import { collections, type ContentItemDoc, type PlatformAccountDoc } from '@/db'
import { encryptToken } from '@/lib/token-crypto'

vi.mock('@/lib/report-error', () => ({
  reportError: vi.fn(),
}))

import { reportError } from '@/lib/report-error'
import {
  ANALYTICS_LOOKBACK_DAYS,
  YoutubeApiError,
  youtubeConnector,
} from '@/lib/connectors/youtube'
import { ReauthRequiredError } from '@/lib/connectors/token-refresh'
import {
  ANALYTICS_LAG_DAYS,
  formatDate,
  toUtcDateOnly,
  YoutubeBackfillError,
} from '@/lib/connectors/youtube-analytics'

import channelFixture from '../../fixtures/youtube/channel.json'
import playlistPage1Fixture from '../../fixtures/youtube/playlist-items-page1.json'
import playlistPage2Fixture from '../../fixtures/youtube/playlist-items-page2.json'
import videoItemFixture from '../../fixtures/youtube/video-item.json'
import videoItemDisabledCountsFixture from '../../fixtures/youtube/video-item-disabled-counts.json'
import videoItemMalformedFixture from '../../fixtures/youtube/video-item-malformed.json'

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'
const YOUTUBE_API_BASE = 'https://www.googleapis.com/youtube/v3'
const YOUTUBE_ANALYTICS_REPORTS_URL = 'https://youtubeanalytics.googleapis.com/v2/reports'
const SECONDS_TO_MS = 1000
const MS_PER_DAY = 86400000
const QUOTA_EXCEEDED_STATUS = 403

// The connector requests exactly the columns rowToMetrics consumes; `views`
// is deliberately absent (P-14 — the connector's own cumulative `views` owns
// that key). Order differs from the request order on purpose: mapping is
// header-driven.
const ANALYTICS_COLUMN_HEADERS = [
  { name: 'subscribersGained' },
  { name: 'day' },
  { name: 'averageViewDuration' },
  { name: 'estimatedMinutesWatched' },
]

function analyticsRow(day: string, subscribersGained: number, watchTimeMin: number): unknown[] {
  const AVG_VIEW_DURATION_SEC = 120
  return [subscribersGained, day, AVG_VIEW_DURATION_SEC, watchTimeMin]
}

function futureDate(secondsFromNow: number): Date {
  return new Date(Date.now() + secondsFromNow * SECONDS_TO_MS)
}

function daysAgo(days: number): Date {
  return new Date(toUtcDateOnly(new Date()).getTime() - days * MS_PER_DAY)
}

function midnightOf(date: Date): Date {
  return new Date(`${formatDate(date)}T00:00:00.000Z`)
}

function uniqueId(label: string): string {
  return `${label}-${new ObjectId().toHexString()}`
}

async function seedAccount(
  overrides: Partial<PlatformAccountDoc> = {},
): Promise<PlatformAccountDoc> {
  const doc: PlatformAccountDoc = {
    _id: new ObjectId(),
    creatorId: new ObjectId().toHexString(),
    platform: 'youtube',
    externalId: uniqueId('yt-ext'),
    handle: 'YouTuber',
    accessToken: encryptToken('current-access-token'),
    refreshToken: encryptToken('current-refresh-token'),
    tokenExpiresAt: futureDate(3600),
    scopes: ['https://www.googleapis.com/auth/youtube.readonly'],
    status: 'active',
    linkedAt: new Date(),
    ...overrides,
  }
  await collections().platformAccounts.insertOne(doc)
  return doc
}

function seedContentItem(overrides: Partial<ContentItemDoc> = {}): ContentItemDoc {
  return {
    _id: new ObjectId(),
    creatorId: new ObjectId().toHexString(),
    platform: 'youtube',
    type: 'video',
    externalId: uniqueId('vid'),
    title: 'Seeded content item',
    publishedAt: new Date(),
    url: 'https://www.youtube.com/watch?v=seeded',
    raw: {},
    firstSeenAt: new Date(),
    lastSyncAt: new Date(),
    ...overrides,
  }
}

interface MockResponse {
  ok: boolean
  status: number
  json: () => Promise<unknown>
}

function jsonResponse(body: unknown, status = 200): MockResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }
}

function emptyAnalyticsResponse(): MockResponse {
  return jsonResponse({ columnHeaders: ANALYTICS_COLUMN_HEADERS, rows: [] })
}

function tokenRefreshResponse(): Record<string, unknown> {
  return {
    access_token: 'refreshed-access-token',
    expires_in: 3600,
    token_type: 'bearer',
  }
}

function idsFromUrl(urlStr: string): string[] {
  return (new URL(urlStr).searchParams.get('id') ?? '').split(',').filter(Boolean)
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.mocked(reportError).mockClear()
})

describe('syncChannel', () => {
  it('inserts a channel-scope snapshot with string counts coerced to numbers and caches uploadsPlaylistId', async () => {
    const account = await seedAccount()
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const urlStr = String(url)
      const headers = init.headers as Record<string, string>
      expect(headers.Authorization).toBe('Bearer current-access-token')
      if (urlStr.startsWith(YOUTUBE_ANALYTICS_REPORTS_URL)) {
        return emptyAnalyticsResponse()
      }
      expect(urlStr).toBe(`${YOUTUBE_API_BASE}/channels?part=statistics,contentDetails&mine=true`)
      return jsonResponse(channelFixture)
    })
    vi.stubGlobal('fetch', fetchMock)

    await youtubeConnector.syncChannel(account)

    const snapshot = await collections().metricSnapshots.findOne({
      'meta.creatorId': account.creatorId,
      'meta.scope': 'channel',
    })
    expect(snapshot).not.toBeNull()
    expect(snapshot?.metrics.subscribers).toBe(12345)
    expect(snapshot?.metrics.views).toBe(987654)

    const updatedAccount = await collections().platformAccounts.findOne({ _id: account._id })
    expect(updatedAccount?.uploadsPlaylistId).toBe('UUfixtureUploadsPlaylistId')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('throws when the channels.list envelope is malformed', async () => {
    const account = await seedAccount()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ notItems: [] })),
    )

    await expect(youtubeConnector.syncChannel(account)).rejects.toThrow()
  })
})

describe('syncChannel — daily analytics', () => {
  const WATCH_TIME_MIN = 500
  const SUBSCRIBERS_GAINED = 5
  const AVG_VIEW_DURATION_SEC = 120

  function analyticsMock(
    respond: (urlStr: string) => MockResponse,
  ): ReturnType<typeof vi.fn<(url: string, init?: RequestInit) => Promise<MockResponse>>> {
    return vi.fn(async (url: string) => {
      const urlStr = String(url)
      if (urlStr.startsWith(YOUTUBE_ANALYTICS_REPORTS_URL)) {
        return respond(urlStr)
      }
      return jsonResponse(channelFixture)
    })
  }

  it('writes a day row per settled day carrying the analytics-only metric keys', async () => {
    const account = await seedAccount()
    const day = daysAgo(ANALYTICS_LAG_DAYS)
    const fetchMock = analyticsMock(() =>
      jsonResponse({
        columnHeaders: ANALYTICS_COLUMN_HEADERS,
        rows: [analyticsRow(formatDate(day), SUBSCRIBERS_GAINED, WATCH_TIME_MIN)],
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await youtubeConnector.syncChannel(account)

    const dayRow = await collections().metricSnapshots.findOne({
      'meta.creatorId': account.creatorId,
      'meta.scope': 'channel',
      capturedAt: midnightOf(day),
    })
    // The keys are the point of the task — a card field with no key behind it
    // is the P-13 defect this sync exists to fix.
    expect(dayRow?.metrics.watchTimeMin).toBe(WATCH_TIME_MIN)
    expect(dayRow?.metrics.subscribersGained).toBe(SUBSCRIBERS_GAINED)
    expect(dayRow?.metrics.avgViewDurationSec).toBe(AVG_VIEW_DURATION_SEC)
    // P-14: the cumulative `views` on the connector's own row stays this key's
    // only meaning.
    expect('views' in (dayRow?.metrics ?? {})).toBe(false)
    expect(dayRow?.meta.itemExternalId).toBeUndefined()
  })

  it('requests only settled days, reaching back far enough to repair missed runs', async () => {
    const account = await seedAccount()
    let requested: URL | undefined
    const fetchMock = analyticsMock((urlStr) => {
      requested = new URL(urlStr)
      return emptyAnalyticsResponse()
    })
    vi.stubGlobal('fetch', fetchMock)

    await youtubeConnector.syncChannel(account)

    // Younger than the lag boundary the report is still being revised, and a
    // time-series row written from it could never be corrected.
    expect(requested?.searchParams.get('endDate')).toBe(formatDate(daysAgo(ANALYTICS_LAG_DAYS)))
    // Behind it, the window re-covers the days a failed run would have missed
    // — including every day the link-time backfill left unwritten.
    expect(requested?.searchParams.get('startDate')).toBe(
      formatDate(daysAgo(ANALYTICS_LAG_DAYS + ANALYTICS_LOOKBACK_DAYS)),
    )
    expect(ANALYTICS_LOOKBACK_DAYS).toBeGreaterThanOrEqual(ANALYTICS_LAG_DAYS)
    expect(requested?.searchParams.get('dimensions')).toBe('day')
  })

  it('writes the analytics row for a day that already carries a connector channel row', async () => {
    const account = await seedAccount()
    // Strictly inside the window, never the boundary day itself: a wall-clock
    // stamp on the boundary day lands AFTER the range's midnight `$lte`, so
    // the existence query would not return the row at all and the assertion
    // below would hold no matter what the skip-check did.
    const day = daysAgo(ANALYTICS_LAG_DAYS + 1)
    const CONNECTOR_CAPTURE_HOUR_MS = 14 * 3600 * 1000
    // A connector row for the same day, stamped at wall-clock time the way
    // syncChannel stamps its own. A skip-check keyed on the day alone would
    // match this row and never write analytics for that day again.
    await collections().metricSnapshots.insertOne({
      capturedAt: new Date(midnightOf(day).getTime() + CONNECTOR_CAPTURE_HOUR_MS),
      meta: { creatorId: account.creatorId, platform: 'youtube', scope: 'channel' },
      metrics: { subscribers: 10, views: 20 },
    })
    const fetchMock = analyticsMock(() =>
      jsonResponse({
        columnHeaders: ANALYTICS_COLUMN_HEADERS,
        rows: [analyticsRow(formatDate(day), SUBSCRIBERS_GAINED, WATCH_TIME_MIN)],
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await youtubeConnector.syncChannel(account)

    const dayRow = await collections().metricSnapshots.findOne({
      'meta.creatorId': account.creatorId,
      capturedAt: midnightOf(day),
    })
    expect(dayRow?.metrics.watchTimeMin).toBe(WATCH_TIME_MIN)
  })

  it('inserts no second analytics row for a day it already wrote', async () => {
    const account = await seedAccount()
    const day = daysAgo(ANALYTICS_LAG_DAYS)
    const fetchMock = analyticsMock(() =>
      jsonResponse({
        columnHeaders: ANALYTICS_COLUMN_HEADERS,
        rows: [analyticsRow(formatDate(day), SUBSCRIBERS_GAINED, WATCH_TIME_MIN)],
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await youtubeConnector.syncChannel(account)
    await youtubeConnector.syncChannel(account)

    const dayRows = await collections()
      .metricSnapshots.find({
        'meta.creatorId': account.creatorId,
        capturedAt: midnightOf(day),
      })
      .toArray()
    expect(dayRows).toHaveLength(1)
  })

  it('inserts nothing when the report has no rows', async () => {
    const account = await seedAccount()
    const fetchMock = analyticsMock(() => emptyAnalyticsResponse())
    vi.stubGlobal('fetch', fetchMock)

    await youtubeConnector.syncChannel(account)

    const midnightRows = await collections()
      .metricSnapshots.find({
        'meta.creatorId': account.creatorId,
        capturedAt: midnightOf(daysAgo(ANALYTICS_LAG_DAYS)),
      })
      .toArray()
    expect(midnightRows).toHaveLength(0)
    expect(reportError).not.toHaveBeenCalled()
  })

  it('keeps the channel row and the account sync alive when the analytics call is rejected', async () => {
    // A creator who revoked the analytics scope out of band: the Data API
    // call still succeeds, the Analytics one 403s. Letting that abort
    // syncChannel would cost them syncContent + syncMetrics too, since
    // ingestAccount runs syncChannel first.
    const account = await seedAccount()
    const fetchMock = analyticsMock(() =>
      jsonResponse({ error: 'insufficientPermissions' }, QUOTA_EXCEEDED_STATUS),
    )
    vi.stubGlobal('fetch', fetchMock)

    await expect(youtubeConnector.syncChannel(account)).resolves.toBeUndefined()

    const channelRow = await collections().metricSnapshots.findOne({
      'meta.creatorId': account.creatorId,
      'meta.scope': 'channel',
    })
    expect(channelRow?.metrics.subscribers).toBe(12345)
    const captured = vi.mocked(reportError).mock.calls[0]?.[0]
    // A typed error carrying the status, never a non-OK body parsed as payload.
    expect(captured).toBeInstanceOf(YoutubeBackfillError)
    expect((captured as YoutubeBackfillError).status).toBe(QUOTA_EXCEEDED_STATUS)
  })

  it('lets a reauth requirement propagate rather than swallowing it', async () => {
    const account = await seedAccount()
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const urlStr = String(url)
      if (init?.method === 'POST') {
        // Refresh itself fails — the account genuinely needs re-auth, which
        // runIsolated reports per account instead of as a generic error.
        return jsonResponse({ error: 'invalid_grant' }, 400)
      }
      if (urlStr.startsWith(YOUTUBE_ANALYTICS_REPORTS_URL)) {
        return jsonResponse({ error: 'unauthorized' }, 401)
      }
      return jsonResponse(channelFixture)
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(youtubeConnector.syncChannel(account)).rejects.toThrow(ReauthRequiredError)

    const channelRow = await collections().metricSnapshots.findOne({
      'meta.creatorId': account.creatorId,
      'meta.scope': 'channel',
    })
    expect(channelRow).not.toBeNull()
  })
})

describe('syncContent — pagination', () => {
  it('walks nextPageToken across two playlistItems pages and collects every video id', async () => {
    const account = await seedAccount({ uploadsPlaylistId: 'UUpaginationTest' })
    let playlistCallCount = 0
    const fetchMock = vi.fn(async (url: string) => {
      const urlStr = String(url)
      if (urlStr.startsWith(`${YOUTUBE_API_BASE}/playlistItems`)) {
        playlistCallCount += 1
        if (playlistCallCount === 1) {
          expect(urlStr).not.toContain('pageToken=')
          return jsonResponse(playlistPage1Fixture)
        }
        expect(urlStr).toContain('pageToken=PAGE2TOKEN')
        return jsonResponse(playlistPage2Fixture)
      }
      if (urlStr.startsWith(`${YOUTUBE_API_BASE}/videos`)) {
        const ids = idsFromUrl(urlStr)
        return jsonResponse({ items: ids.map((id) => ({ ...videoItemFixture, id })) })
      }
      throw new Error(`unexpected fetch url: ${urlStr}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    await youtubeConnector.syncContent(account)

    expect(playlistCallCount).toBe(2)
    const count = await collections().contentItems.countDocuments({
      platform: 'youtube',
      externalId: { $in: ['vid001', 'vid002', 'vid003'] },
    })
    expect(count).toBe(3)
  })

  it('throws when the playlistItems envelope is malformed', async () => {
    const account = await seedAccount({ uploadsPlaylistId: uniqueId('UUmalformedEnvelope') })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ notItems: [] })),
    )

    await expect(youtubeConnector.syncContent(account)).rejects.toThrow()
  })
})

describe('syncContent — uncached uploads playlist id', () => {
  it('resolves the playlist id via channels.list when the account has none cached, then caches it', async () => {
    const account = await seedAccount()
    expect(account.uploadsPlaylistId).toBeUndefined()
    const videoId = uniqueId('uncached')
    let channelsCallCount = 0
    const fetchMock = vi.fn(async (url: string) => {
      const urlStr = String(url)
      if (urlStr.startsWith(`${YOUTUBE_API_BASE}/channels`)) {
        channelsCallCount += 1
        return jsonResponse(channelFixture)
      }
      if (urlStr.startsWith(`${YOUTUBE_API_BASE}/playlistItems`)) {
        expect(urlStr).toContain(
          `playlistId=${channelFixture.items[0].contentDetails.relatedPlaylists.uploads}`,
        )
        return jsonResponse({ items: [{ snippet: { resourceId: { videoId } } }] })
      }
      if (urlStr.startsWith(`${YOUTUBE_API_BASE}/videos`)) {
        // Empty thumbnails record exercises bestThumbnailUrl's "present but
        // no matching quality key" branch, distinct from "absent entirely"
        // (covered elsewhere) and "high available" (videoItemFixture).
        return jsonResponse({
          items: [
            {
              ...videoItemFixture,
              id: videoId,
              snippet: { ...videoItemFixture.snippet, thumbnails: {} },
            },
          ],
        })
      }
      throw new Error(`unexpected fetch url: ${urlStr}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    await youtubeConnector.syncContent(account)

    expect(channelsCallCount).toBe(1)
    const updatedAccount = await collections().platformAccounts.findOne({ _id: account._id })
    expect(updatedAccount?.uploadsPlaylistId).toBe('UUfixtureUploadsPlaylistId')
    const contentItem = await collections().contentItems.findOne({
      platform: 'youtube',
      externalId: videoId,
    })
    expect(contentItem?.thumbnailUrl).toBeUndefined()
  })
})

describe('syncContent — batching', () => {
  const BATCH_TEST_VIDEO_COUNT = 60
  const FIRST_BATCH_SIZE = 50
  const SECOND_BATCH_SIZE = 10

  it('batches videos.list at 50 ids per call for a 60-video channel', async () => {
    const account = await seedAccount({ uploadsPlaylistId: uniqueId('UUbatchTest') })
    const runToken = uniqueId('batch')
    const videoIds = Array.from(
      { length: BATCH_TEST_VIDEO_COUNT },
      (_, i) => `${runToken}-${String(i).padStart(3, '0')}`,
    )
    const playlistItemsFixture = {
      items: videoIds.map((videoId) => ({ snippet: { resourceId: { videoId } } })),
    }
    const videosCalls: string[][] = []
    const fetchMock = vi.fn(async (url: string) => {
      const urlStr = String(url)
      if (urlStr.startsWith(`${YOUTUBE_API_BASE}/playlistItems`)) {
        return jsonResponse(playlistItemsFixture)
      }
      if (urlStr.startsWith(`${YOUTUBE_API_BASE}/videos`)) {
        const ids = idsFromUrl(urlStr)
        videosCalls.push(ids)
        return jsonResponse({ items: ids.map((id) => ({ ...videoItemFixture, id })) })
      }
      throw new Error(`unexpected fetch url: ${urlStr}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    await youtubeConnector.syncContent(account)

    expect(videosCalls).toHaveLength(2)
    expect(videosCalls[0]).toHaveLength(FIRST_BATCH_SIZE)
    expect(videosCalls[1]).toHaveLength(SECOND_BATCH_SIZE)
  })
})

describe('syncMetrics — disabled counts', () => {
  it('omits likes/comments keys entirely when the API field is absent (never zero)', async () => {
    const account = await seedAccount()
    const videoId = uniqueId('disabled-counts')
    const contentItem = seedContentItem({ creatorId: account.creatorId, externalId: videoId })
    const fetchMock = vi.fn(async (url: string) => {
      const urlStr = String(url)
      expect(urlStr.startsWith(`${YOUTUBE_API_BASE}/videos`)).toBe(true)
      return jsonResponse({ items: [{ ...videoItemDisabledCountsFixture, id: videoId }] })
    })
    vi.stubGlobal('fetch', fetchMock)

    await youtubeConnector.syncMetrics(account, [contentItem])

    const snapshot = await collections().metricSnapshots.findOne({
      'meta.creatorId': account.creatorId,
      'meta.scope': 'item',
      'meta.itemExternalId': videoId,
    })
    expect(snapshot).not.toBeNull()
    expect(snapshot?.metrics.views).toBe(500)
    expect('likes' in (snapshot?.metrics ?? {})).toBe(false)
    expect('comments' in (snapshot?.metrics ?? {})).toBe(false)
  })

  it('skips a content item whose video is missing from the videos.list response', async () => {
    const account = await seedAccount()
    const presentId = uniqueId('present')
    const missingId = uniqueId('missing')
    const present = seedContentItem({ creatorId: account.creatorId, externalId: presentId })
    const missing = seedContentItem({ creatorId: account.creatorId, externalId: missingId })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ items: [{ ...videoItemFixture, id: presentId }] })),
    )

    await youtubeConnector.syncMetrics(account, [present, missing])

    const presentSnapshot = await collections().metricSnapshots.findOne({
      'meta.itemExternalId': presentId,
    })
    const missingSnapshot = await collections().metricSnapshots.findOne({
      'meta.itemExternalId': missingId,
    })
    expect(presentSnapshot).not.toBeNull()
    expect(missingSnapshot).toBeNull()
  })

  it('throws when the videos.list envelope is malformed', async () => {
    const account = await seedAccount()
    const contentItem = seedContentItem({ creatorId: account.creatorId })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ notItems: [] })),
    )

    await expect(youtubeConnector.syncMetrics(account, [contentItem])).rejects.toThrow()
  })
})

describe('401 handling', () => {
  it('forces a token refresh and retries once on 401, then succeeds', async () => {
    const account = await seedAccount()
    let channelsCallCount = 0
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const urlStr = String(url)
      if (init?.method === 'POST') {
        expect(urlStr).toBe(GOOGLE_TOKEN_URL)
        return jsonResponse(tokenRefreshResponse())
      }
      if (urlStr.startsWith(YOUTUBE_ANALYTICS_REPORTS_URL)) {
        return emptyAnalyticsResponse()
      }
      channelsCallCount += 1
      if (channelsCallCount === 1) {
        return jsonResponse({ error: 'unauthorized' }, 401)
      }
      const headers = init?.headers as Record<string, string> | undefined
      expect(headers?.Authorization).toBe('Bearer refreshed-access-token')
      return jsonResponse(channelFixture)
    })
    vi.stubGlobal('fetch', fetchMock)

    await youtubeConnector.syncChannel(account)

    expect(channelsCallCount).toBe(2)
    const snapshot = await collections().metricSnapshots.findOne({
      'meta.creatorId': account.creatorId,
      'meta.scope': 'channel',
    })
    expect(snapshot).not.toBeNull()
  })

  it('throws when the retried call also returns 401', async () => {
    const account = await seedAccount()
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return jsonResponse(tokenRefreshResponse())
      }
      return jsonResponse({ error: 'unauthorized' }, 401)
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(youtubeConnector.syncChannel(account)).rejects.toThrow()
  })
})

describe('non-401 error responses', () => {
  it('throws a YoutubeApiError carrying the status on a non-401 error from the initial call', async () => {
    const account = await seedAccount()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: 'quotaExceeded' }, QUOTA_EXCEEDED_STATUS)),
    )

    let caught: unknown
    try {
      await youtubeConnector.syncChannel(account)
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(YoutubeApiError)
    expect((caught as YoutubeApiError).status).toBe(QUOTA_EXCEEDED_STATUS)
  })

  it('throws a YoutubeApiError carrying the status on a non-401 error from the post-401-retry call', async () => {
    const account = await seedAccount()
    let channelsCallCount = 0
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return jsonResponse(tokenRefreshResponse())
      }
      channelsCallCount += 1
      if (channelsCallCount === 1) {
        return jsonResponse({ error: 'unauthorized' }, 401)
      }
      return jsonResponse({ error: 'quotaExceeded' }, QUOTA_EXCEEDED_STATUS)
    })
    vi.stubGlobal('fetch', fetchMock)

    let caught: unknown
    try {
      await youtubeConnector.syncChannel(account)
    } catch (error) {
      caught = error
    }
    expect(channelsCallCount).toBe(2)
    expect(caught).toBeInstanceOf(YoutubeApiError)
    expect((caught as YoutubeApiError).status).toBe(QUOTA_EXCEEDED_STATUS)
  })
})

describe('syncContent — shorts classification', () => {
  it('inserts a short-duration upload as type short and a long one as video', async () => {
    const account = await seedAccount({ uploadsPlaylistId: uniqueId('UUshorts') })
    const shortId = uniqueId('short')
    const longId = uniqueId('long')
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const urlStr = String(url)
        if (urlStr.startsWith(`${YOUTUBE_API_BASE}/playlistItems`)) {
          return jsonResponse({
            items: [
              { snippet: { resourceId: { videoId: shortId } } },
              { snippet: { resourceId: { videoId: longId } } },
            ],
          })
        }
        if (urlStr.startsWith(`${YOUTUBE_API_BASE}/videos`)) {
          return jsonResponse({
            items: [
              { ...videoItemFixture, id: shortId, contentDetails: { duration: 'PT45S' } },
              { ...videoItemFixture, id: longId, contentDetails: { duration: 'PT10M' } },
            ],
          })
        }
        throw new Error(`unexpected fetch url: ${urlStr}`)
      }),
    )

    await youtubeConnector.syncContent(account)

    const { contentItems } = collections()
    const short = await contentItems.findOne({ platform: 'youtube', externalId: shortId })
    const long = await contentItems.findOne({ platform: 'youtube', externalId: longId })
    expect(short?.type).toBe('short')
    expect(short?.durationSec).toBe(45)
    expect(long?.type).toBe('video')
  })

  it('inserts an upload reporting P0D with no broadcast signal as video, not short', async () => {
    const account = await seedAccount({ uploadsPlaylistId: uniqueId('UUprocessing') })
    const processingId = uniqueId('processing')
    stubSingleVideo(() => ({
      ...videoItemFixture,
      id: processingId,
      snippet: { ...videoItemFixture.snippet, liveBroadcastContent: 'none' },
      contentDetails: { duration: 'P0D' },
    }))

    await youtubeConnector.syncContent(account)

    const row = await collections().contentItems.findOne({
      platform: 'youtube',
      externalId: processingId,
    })
    expect(row?.type).toBe('video')
  })

  it('never reclassifies an existing row on re-sync ($setOnInsert)', async () => {
    const account = await seedAccount({ uploadsPlaylistId: uniqueId('UUexisting') })
    const existingId = uniqueId('existing')
    const fetchMock = vi.fn(async (url: string) => {
      const urlStr = String(url)
      if (urlStr.startsWith(`${YOUTUBE_API_BASE}/playlistItems`)) {
        return jsonResponse({ items: [{ snippet: { resourceId: { videoId: existingId } } }] })
      }
      if (urlStr.startsWith(`${YOUTUBE_API_BASE}/videos`)) {
        return jsonResponse({
          items: [{ ...videoItemFixture, id: existingId, contentDetails: { duration: 'PT45S' } }],
        })
      }
      throw new Error(`unexpected fetch url: ${urlStr}`)
    })
    vi.stubGlobal('fetch', fetchMock)
    const { contentItems } = collections()
    await youtubeConnector.syncContent(account)
    await contentItems.updateOne(
      { platform: 'youtube', externalId: existingId },
      { $set: { type: 'video' } },
    )

    await youtubeConnector.syncContent(account)

    const row = await contentItems.findOne({ platform: 'youtube', externalId: existingId })
    expect(row?.type).toBe('video')
  })
})

type BroadcastState = 'upcoming' | 'live' | 'none'

// A videos.list item shaped like a YouTube live broadcast at a given point
// in its lifecycle. In-progress broadcasts report P0D; a finished one
// reports its real length.
function broadcastVideo(
  id: string,
  state: BroadcastState,
  duration: string,
): Record<string, unknown> {
  return {
    ...videoItemFixture,
    id,
    snippet: { ...videoItemFixture.snippet, liveBroadcastContent: state },
    contentDetails: { duration },
    liveStreamingDetails: {
      scheduledStartTime: '2026-01-15T12:00:00Z',
      ...(state === 'upcoming' ? {} : { actualStartTime: '2026-01-15T12:01:00Z' }),
      ...(state === 'none' ? { actualEndTime: '2026-01-15T12:03:00Z' } : {}),
    },
  }
}

/** Stubs fetch so syncContent sees exactly one video, built fresh per call. */
function stubSingleVideo(video: () => Record<string, unknown>): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async (url: string) => {
    const urlStr = String(url)
    if (urlStr.startsWith(`${YOUTUBE_API_BASE}/playlistItems`)) {
      const videoId = String(video().id)
      return jsonResponse({ items: [{ snippet: { resourceId: { videoId } } }] })
    }
    if (urlStr.startsWith(`${YOUTUBE_API_BASE}/videos`)) {
      return jsonResponse({ items: [video()] })
    }
    throw new Error(`unexpected fetch url: ${urlStr}`)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

async function typeOf(externalId: string): Promise<ContentItemDoc['type'] | undefined> {
  const row = await collections().contentItems.findOne({ platform: 'youtube', externalId })
  return row?.type
}

// Stands in for a row whose insert-time type differs from its final
// classification (e.g. inserted while live by pre-#69 code as 'video'), so a
// reclassification — or its absence — is observable.
async function forceType(externalId: string, type: ContentItemDoc['type']): Promise<void> {
  await collections().contentItems.updateOne(
    { platform: 'youtube', externalId },
    { $set: { type } },
  )
}

describe('syncContent — broadcast classification', () => {
  it('keeps an item whose liveBroadcastContent is an unknown future value', async () => {
    const account = await seedAccount({ uploadsPlaylistId: uniqueId('UUunknownLbc') })
    const id = uniqueId('unknown-lbc')
    stubSingleVideo(() => ({
      ...videoItemFixture,
      id,
      snippet: { ...videoItemFixture.snippet, liveBroadcastContent: 'completed' },
      contentDetails: { duration: 'PT10M' },
    }))

    await youtubeConnector.syncContent(account)

    expect(await typeOf(id)).toBe('video')
    expect(reportError).not.toHaveBeenCalled()
  })

  it('reclassifies an ended broadcast as vod even when the ended payload lacks liveStreamingDetails', async () => {
    const account = await seedAccount({ uploadsPlaylistId: uniqueId('UUendedBare') })
    const id = uniqueId('ended-bare')
    let state: BroadcastState = 'live'
    stubSingleVideo(() =>
      state === 'live'
        ? broadcastVideo(id, 'live', 'P0D')
        : {
            ...videoItemFixture,
            id,
            snippet: { ...videoItemFixture.snippet, liveBroadcastContent: 'none' },
            contentDetails: { duration: 'PT2M' },
          },
    )
    await youtubeConnector.syncContent(account)
    await forceType(id, 'video')

    state = 'none'
    await youtubeConnector.syncContent(account)

    expect(await typeOf(id)).toBe('vod')
  })

  it('requests liveStreamingDetails from videos.list', async () => {
    const account = await seedAccount({ uploadsPlaylistId: uniqueId('UUparts') })
    const fetchMock = stubSingleVideo(() => ({ ...videoItemFixture, id: 'parts-probe' }))

    await youtubeConnector.syncContent(account)

    const videosUrl = fetchMock.mock.calls
      .map(([url]) => String(url))
      .find((url) => url.startsWith(`${YOUTUBE_API_BASE}/videos`))
    const parts = new URL(String(videosUrl)).searchParams.get('part')?.split(',')
    expect(parts).toEqual(
      expect.arrayContaining(['snippet', 'statistics', 'contentDetails', 'liveStreamingDetails']),
    )
  })

  it('inserts an upcoming and a live broadcast as vod', async () => {
    const account = await seedAccount({ uploadsPlaylistId: uniqueId('UUinProgress') })
    const upcomingId = uniqueId('upcoming')
    const liveId = uniqueId('live')
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const urlStr = String(url)
        if (urlStr.startsWith(`${YOUTUBE_API_BASE}/playlistItems`)) {
          return jsonResponse({
            items: [
              { snippet: { resourceId: { videoId: upcomingId } } },
              { snippet: { resourceId: { videoId: liveId } } },
            ],
          })
        }
        if (urlStr.startsWith(`${YOUTUBE_API_BASE}/videos`)) {
          return jsonResponse({
            items: [
              broadcastVideo(upcomingId, 'upcoming', 'P0D'),
              broadcastVideo(liveId, 'live', 'P0D'),
            ],
          })
        }
        throw new Error(`unexpected fetch url: ${urlStr}`)
      }),
    )

    await youtubeConnector.syncContent(account)

    expect(await typeOf(upcomingId)).toBe('vod')
    expect(await typeOf(liveId)).toBe('vod')
  })

  it('inserts a finished broadcast of three minutes or less as vod, not short', async () => {
    const account = await seedAccount({ uploadsPlaylistId: uniqueId('UUshortStream') })
    const endedId = uniqueId('ended-short')
    stubSingleVideo(() => broadcastVideo(endedId, 'none', 'PT2M'))

    await youtubeConnector.syncContent(account)

    const row = await collections().contentItems.findOne({
      platform: 'youtube',
      externalId: endedId,
    })
    expect(row?.type).toBe('vod')
    expect(row?.durationSec).toBe(120)
  })

  it('reclassifies an item first seen upcoming exactly once, when its broadcast ends', async () => {
    const account = await seedAccount({ uploadsPlaylistId: uniqueId('UUlifecycle') })
    const streamId = uniqueId('lifecycle')
    let state: BroadcastState = 'upcoming'
    stubSingleVideo(() => broadcastVideo(streamId, state, state === 'none' ? 'PT2M' : 'P0D'))

    await youtubeConnector.syncContent(account)
    expect(await typeOf(streamId)).toBe('vod')
    await forceType(streamId, 'video')

    state = 'live'
    await youtubeConnector.syncContent(account)
    expect(await typeOf(streamId)).toBe('video')

    state = 'none'
    await youtubeConnector.syncContent(account)
    expect(await typeOf(streamId)).toBe('vod')

    await forceType(streamId, 'video')
    await youtubeConnector.syncContent(account)
    expect(await typeOf(streamId)).toBe('video')
  })

  it('never reclassifies an item first seen after its broadcast had already ended', async () => {
    const account = await seedAccount({ uploadsPlaylistId: uniqueId('UUpastStream') })
    const pastId = uniqueId('past-stream')
    stubSingleVideo(() => broadcastVideo(pastId, 'none', 'PT1H'))

    await youtubeConnector.syncContent(account)
    expect(await typeOf(pastId)).toBe('vod')
    await forceType(pastId, 'video')

    await youtubeConnector.syncContent(account)
    expect(await typeOf(pastId)).toBe('video')
  })

  it('stores the broadcast signals in raw', async () => {
    const account = await seedAccount({ uploadsPlaylistId: uniqueId('UUraw') })
    const streamId = uniqueId('raw-stream')
    stubSingleVideo(() => broadcastVideo(streamId, 'none', 'PT2M'))

    await youtubeConnector.syncContent(account)

    const row = await collections().contentItems.findOne({
      platform: 'youtube',
      externalId: streamId,
    })
    expect(row?.raw).toMatchObject({
      snippet: { liveBroadcastContent: 'none' },
      liveStreamingDetails: { actualEndTime: '2026-01-15T12:03:00Z' },
    })
  })
})

describe('syncContent — verbatim raw', () => {
  it('stores the pre-parse provider item, unknown fields included, with typed fields from the parsed value', async () => {
    const account = await seedAccount({ uploadsPlaylistId: uniqueId('UUverb') })
    const id = uniqueId('verbatim')
    const base = broadcastVideo(id, 'none', 'PT2M')
    const sent: Record<string, unknown> = {
      ...base,
      etag: 'abc123',
      status: { privacyStatus: 'public' },
      snippet: { ...(base.snippet as object), futureField: { nested: 1 } },
    }
    const expected = structuredClone(sent)
    stubSingleVideo(() => structuredClone(sent))

    await youtubeConnector.syncContent(account)

    const row = await collections().contentItems.findOne({ platform: 'youtube', externalId: id })
    expect(row?.raw).toEqual(expected)
    expect(row?.title).toBe((expected.snippet as { title: string }).title)
    expect(row?.durationSec).toBe(120)
    expect(row?.url).toBe(`https://www.youtube.com/watch?v=${id}`)
  })
})

describe('unparseable duration', () => {
  it('reports an unparseable ISO-8601 duration via reportError and skips that item while siblings land', async () => {
    const account = await seedAccount({ uploadsPlaylistId: uniqueId('UUbadDuration') })
    const goodId = uniqueId('good-duration')
    const badId = uniqueId('bad-duration')
    const playlistItemsFixture = {
      items: [
        { snippet: { resourceId: { videoId: goodId } } },
        { snippet: { resourceId: { videoId: badId } } },
      ],
    }
    const fetchMock = vi.fn(async (url: string) => {
      const urlStr = String(url)
      if (urlStr.startsWith(`${YOUTUBE_API_BASE}/playlistItems`)) {
        return jsonResponse(playlistItemsFixture)
      }
      if (urlStr.startsWith(`${YOUTUBE_API_BASE}/videos`)) {
        return jsonResponse({
          items: [
            { ...videoItemFixture, id: goodId },
            {
              ...videoItemFixture,
              id: badId,
              contentDetails: { duration: 'not-a-duration' },
            },
          ],
        })
      }
      throw new Error(`unexpected fetch url: ${urlStr}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    await youtubeConnector.syncContent(account)

    expect(reportError).toHaveBeenCalled()
    const good = await collections().contentItems.findOne({
      platform: 'youtube',
      externalId: goodId,
    })
    const bad = await collections().contentItems.findOne({ platform: 'youtube', externalId: badId })
    expect(good).not.toBeNull()
    expect(bad).toBeNull()
  })
})

describe('malformed items', () => {
  it('reports a malformed video item via reportError and skips it while siblings land', async () => {
    const account = await seedAccount({ uploadsPlaylistId: uniqueId('UUmalformedTest') })
    const goodId = uniqueId('good')
    const badId = uniqueId('bad')
    const playlistItemsFixture = {
      items: [
        { snippet: { resourceId: { videoId: goodId } } },
        { snippet: { resourceId: { videoId: badId } } },
      ],
    }
    const fetchMock = vi.fn(async (url: string) => {
      const urlStr = String(url)
      if (urlStr.startsWith(`${YOUTUBE_API_BASE}/playlistItems`)) {
        return jsonResponse(playlistItemsFixture)
      }
      if (urlStr.startsWith(`${YOUTUBE_API_BASE}/videos`)) {
        return jsonResponse({
          items: [
            { ...videoItemFixture, id: goodId },
            { ...videoItemMalformedFixture, id: badId },
          ],
        })
      }
      throw new Error(`unexpected fetch url: ${urlStr}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    await youtubeConnector.syncContent(account)

    expect(reportError).toHaveBeenCalled()
    const good = await collections().contentItems.findOne({
      platform: 'youtube',
      externalId: goodId,
    })
    const bad = await collections().contentItems.findOne({ platform: 'youtube', externalId: badId })
    expect(good).not.toBeNull()
    expect(bad).toBeNull()
  })

  it('reports a malformed playlistItems entry via reportError and skips it', async () => {
    const account = await seedAccount({ uploadsPlaylistId: uniqueId('UUmalformedPlaylistItem') })
    const goodId = uniqueId('good-pl')
    const fetchMock = vi.fn(async (url: string) => {
      const urlStr = String(url)
      if (urlStr.startsWith(`${YOUTUBE_API_BASE}/playlistItems`)) {
        return jsonResponse({
          items: [{ snippet: { resourceId: { videoId: goodId } } }, { snippet: {} }],
        })
      }
      if (urlStr.startsWith(`${YOUTUBE_API_BASE}/videos`)) {
        const ids = idsFromUrl(urlStr)
        return jsonResponse({ items: ids.map((id) => ({ ...videoItemFixture, id })) })
      }
      throw new Error(`unexpected fetch url: ${urlStr}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    await youtubeConnector.syncContent(account)

    expect(reportError).toHaveBeenCalled()
    const good = await collections().contentItems.findOne({
      platform: 'youtube',
      externalId: goodId,
    })
    expect(good).not.toBeNull()
  })
})

describe('syncContent re-run', () => {
  it('does not create duplicate contentItems on a second run', async () => {
    const account = await seedAccount({ uploadsPlaylistId: uniqueId('UUreRunTest') })
    const videoId = uniqueId('rerun')
    const playlistItemsFixture = {
      items: [{ snippet: { resourceId: { videoId } } }],
    }
    const fetchMock = vi.fn(async (url: string) => {
      const urlStr = String(url)
      if (urlStr.startsWith(`${YOUTUBE_API_BASE}/playlistItems`)) {
        return jsonResponse(playlistItemsFixture)
      }
      if (urlStr.startsWith(`${YOUTUBE_API_BASE}/videos`)) {
        // No thumbnails on this fixture — exercises the "no thumbnail
        // available" branch of syncContent's upsert alongside the
        // "has thumbnail" branch already covered by videoItemFixture.
        return jsonResponse({
          items: [{ ...videoItemDisabledCountsFixture, id: videoId }],
        })
      }
      throw new Error(`unexpected fetch url: ${urlStr}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    await youtubeConnector.syncContent(account)
    await youtubeConnector.syncContent(account)

    const count = await collections().contentItems.countDocuments({
      platform: 'youtube',
      externalId: videoId,
    })
    expect(count).toBe(1)
  })
})

describe('request shape', () => {
  it('sends Authorization: Bearer, never puts the token in the URL, and never calls search.list', async () => {
    const account = await seedAccount()
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const urlStr = String(url)
      expect(urlStr).not.toContain('current-access-token')
      expect(urlStr).not.toContain('search')
      const headers = init?.headers as Record<string, string> | undefined
      expect(headers?.Authorization).toBe('Bearer current-access-token')
      if (urlStr.startsWith(YOUTUBE_ANALYTICS_REPORTS_URL)) {
        return emptyAnalyticsResponse()
      }
      return jsonResponse(channelFixture)
    })
    vi.stubGlobal('fetch', fetchMock)

    await youtubeConnector.syncChannel(account)

    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
