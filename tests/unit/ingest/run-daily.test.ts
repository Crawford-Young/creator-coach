// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MongoServerError, ObjectId } from 'mongodb'
import { collections, ensureIndexes, type ContentItemDoc, type PlatformAccountDoc } from '@/db'
import { encryptToken } from '@/lib/token-crypto'
import { logger } from '@/lib/logger'
import { env } from '@/env'

vi.mock('@/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/db')>()
  return { ...actual, ensureIndexes: vi.fn(actual.ensureIndexes) }
})
vi.mock('@/lib/connectors/twitch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/connectors/twitch')>()),
  twitchConnector: {
    syncChannel: vi.fn(),
    syncContent: vi.fn(),
    syncMetrics: vi.fn(),
  },
  checkLive: vi.fn(),
}))
vi.mock('@/lib/connectors/youtube', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/connectors/youtube')>()),
  youtubeConnector: {
    syncChannel: vi.fn(),
    syncContent: vi.fn(),
    syncMetrics: vi.fn(),
  },
}))
vi.mock('@/lib/eventsub/subscriptions', () => ({ checkRaidSubscriptions: vi.fn(async () => []) }))
vi.mock('@/lib/report-error', () => ({
  reportError: vi.fn(),
}))

import { reportError } from '@/lib/report-error'
import { checkRaidSubscriptions } from '@/lib/eventsub/subscriptions'
import { twitchConnector } from '@/lib/connectors/twitch'
import { youtubeConnector, YoutubeApiError } from '@/lib/connectors/youtube'
import { ReauthRequiredError } from '@/lib/connectors/token-refresh'
import {
  runDailyIngest,
  isAuthorizedCronRequest,
  RECENT_ITEMS_SYNC_LIMIT,
  INDEX_STEP_LIMIT_MS,
} from '@/lib/ingest/run-daily'
import { GET as dailyIngestGET } from '@/app/api/cron/daily-ingest/route'

function uniqueId(label: string): string {
  return `${label}-${new ObjectId().toHexString()}`
}

// runDailyIngest queries ALL status:'active' platformAccounts globally — it
// takes no creatorId, so its summary carries no per-account identifier to
// filter by. Combined with the shared-memory-server convention (never wipe
// collections between tests), leftover 'active' accounts from earlier tests
// in this file would get reprocessed by every later call. Tracking and
// deleting exactly what THIS file's tests created (never a blanket wipe)
// keeps each test's summary exact without touching other files' data.
const createdAccountIds: ObjectId[] = []

async function seedAccount(
  overrides: Partial<PlatformAccountDoc> = {},
): Promise<PlatformAccountDoc> {
  const doc: PlatformAccountDoc = {
    _id: new ObjectId(),
    creatorId: new ObjectId().toHexString(),
    platform: 'twitch',
    externalId: uniqueId('ext'),
    handle: 'Streamer',
    accessToken: encryptToken('current-access-token'),
    refreshToken: encryptToken('current-refresh-token'),
    tokenExpiresAt: new Date(Date.now() + 3600 * 1000),
    scopes: [],
    status: 'active',
    linkedAt: new Date(),
    ...overrides,
  }
  await collections().platformAccounts.insertOne(doc)
  createdAccountIds.push(doc._id)
  return doc
}

function seedContentItem(overrides: Partial<ContentItemDoc> = {}): ContentItemDoc {
  return {
    _id: new ObjectId(),
    creatorId: new ObjectId().toHexString(),
    platform: 'twitch',
    type: 'vod',
    externalId: uniqueId('item'),
    title: 'A video',
    publishedAt: new Date(),
    url: 'https://example.com/video',
    raw: {},
    firstSeenAt: new Date(),
    lastSyncAt: new Date(),
    ...overrides,
  }
}

afterEach(async () => {
  vi.mocked(twitchConnector.syncChannel).mockReset()
  vi.mocked(twitchConnector.syncContent).mockReset()
  vi.mocked(twitchConnector.syncMetrics).mockReset()
  vi.mocked(youtubeConnector.syncChannel).mockReset()
  vi.mocked(youtubeConnector.syncContent).mockReset()
  vi.mocked(youtubeConnector.syncMetrics).mockReset()
  vi.mocked(reportError).mockClear()
  vi.restoreAllMocks()
  if (createdAccountIds.length > 0) {
    await collections().platformAccounts.deleteMany({ _id: { $in: createdAccountIds } })
    createdAccountIds.length = 0
  }
})

describe('runDailyIngest', () => {
  it('syncs channel, content, then metrics for every active account, routed by platform connector', async () => {
    const twitchAccount = await seedAccount({ platform: 'twitch' })
    const youtubeAccount = await seedAccount({ platform: 'youtube' })

    const summary = await runDailyIngest()

    expect(twitchConnector.syncChannel).toHaveBeenCalledWith(
      expect.objectContaining({ _id: twitchAccount._id }),
    )
    expect(twitchConnector.syncContent).toHaveBeenCalledWith(
      expect.objectContaining({ _id: twitchAccount._id }),
    )
    expect(twitchConnector.syncMetrics).toHaveBeenCalledWith(
      expect.objectContaining({ _id: twitchAccount._id }),
      [],
    )
    expect(youtubeConnector.syncChannel).toHaveBeenCalledWith(
      expect.objectContaining({ _id: youtubeAccount._id }),
    )
    expect(summary).toEqual(
      expect.arrayContaining([
        { platform: 'twitch', ok: true },
        { platform: 'youtube', ok: true },
      ]),
    )
    // NOT toHaveLength: runDailyIngest scans ALL status:'active' accounts
    // globally (no per-account identifier in its return shape to filter
    // by), and this repo's shared-memory-server convention never wipes
    // other test files' leftover 'active' fixtures — so healthy (ok:true)
    // noise rows from concurrently-running suites are expected here.
    // Identity-scoped toHaveBeenCalledWith assertions above are the
    // reliable check; presence-only assertions below are the reliable
    // fallback for the summary itself.
  })

  it('skips accounts on a platform with no registered connector, silently — no summary row', async () => {
    await seedAccount({ platform: 'tiktok' })
    const twitchAccount = await seedAccount({ platform: 'twitch' })

    const summary = await runDailyIngest()

    // 'tiktok' appears in no other test file's fixtures (grepped) and has
    // no CONNECTORS entry — its absence here is a reliable signal
    // regardless of shared-DB noise from other platforms.
    expect(summary.some((row) => 'platform' in row && row.platform === 'tiktok')).toBe(false)
    expect(twitchConnector.syncChannel).toHaveBeenCalledWith(
      expect.objectContaining({ _id: twitchAccount._id }),
    )
  })

  it('checks raid subscriptions before any account syncs, and lists those rows after the indexes', async () => {
    await seedAccount()
    const row = { platform: 'twitch', task: 'raid_subscription', ok: true } as const
    vi.mocked(twitchConnector.syncChannel).mockClear()
    vi.mocked(checkRaidSubscriptions).mockImplementationOnce(async () => {
      expect(twitchConnector.syncChannel).not.toHaveBeenCalled()
      return [row]
    })
    const summary = await runDailyIngest()
    expect(twitchConnector.syncChannel).toHaveBeenCalled()
    expect(summary.length).toBeGreaterThan(2)
    expect(summary.slice(0, 2)).toEqual([{ step: 'indexes', ok: true }, row])
  })

  it('ignores accounts that are not status: active', async () => {
    const account = await seedAccount({ platform: 'twitch', status: 'reauth_required' })

    await runDailyIngest()

    expect(twitchConnector.syncChannel).not.toHaveBeenCalledWith(
      expect.objectContaining({ _id: account._id }),
    )
  })

  it('one account throwing does not stop siblings — both siblings synced, summary rows exact', async () => {
    const failing = await seedAccount({ platform: 'twitch' })
    const ok = await seedAccount({ platform: 'youtube' })
    vi.mocked(twitchConnector.syncChannel).mockImplementationOnce(async () => {
      throw new Error('twitch is down')
    })

    const summary = await runDailyIngest()

    expect(youtubeConnector.syncChannel).toHaveBeenCalledWith(
      expect.objectContaining({ _id: ok._id }),
    )
    // ok:false rows are exact regardless of shared-DB noise: only THIS
    // test's own mockImplementationOnce produces a failure — every noise
    // account resolves ok:true by default.
    const errorRows = summary.filter((row) => !row.ok)
    expect(errorRows).toEqual([{ platform: 'twitch', ok: false, error: 'internal_error' }])
    void failing
  })

  it('a ReauthRequiredError account is skipped without re-reporting via reportError or logger.error', async () => {
    const account = await seedAccount({ platform: 'twitch' })
    const reportSpy = vi.mocked(reportError)
    const loggerErrorSpy = vi.spyOn(logger, 'error')
    vi.mocked(twitchConnector.syncChannel).mockImplementationOnce(async () => {
      throw new ReauthRequiredError(account.creatorId, 'twitch')
    })

    const summary = await runDailyIngest()

    const errorRows = summary.filter((row) => !row.ok)
    expect(errorRows).toEqual([{ platform: 'twitch', ok: false, error: 'reauth_required' }])
    // reportError/logger mocks are per-test-file module instances (vitest
    // isolates module registries per file) — safe to assert "not called"
    // exactly even though the DB itself is shared.
    expect(reportSpy).not.toHaveBeenCalled()
    expect(loggerErrorSpy).not.toHaveBeenCalled()
  })

  it('a non-reauth error is reported via reportError and logger.error, and siblings still continue', async () => {
    const failing = await seedAccount({ platform: 'twitch' })
    const ok = await seedAccount({ platform: 'youtube' })
    const reportSpy = vi.mocked(reportError)
    const loggerErrorSpy = vi.spyOn(logger, 'error').mockImplementation(() => undefined as never)
    const boom = new Error('boom')
    vi.mocked(twitchConnector.syncChannel).mockImplementationOnce(async () => {
      throw boom
    })

    const summary = await runDailyIngest()

    expect(reportSpy).toHaveBeenCalledTimes(1)
    expect(reportSpy).toHaveBeenCalledWith(boom)
    expect(loggerErrorSpy).toHaveBeenCalledTimes(1)
    const errorRows = summary.filter((row) => !row.ok)
    expect(errorRows).toEqual([{ platform: 'twitch', ok: false, error: 'internal_error' }])
    expect(youtubeConnector.syncChannel).toHaveBeenCalledWith(
      expect.objectContaining({ _id: ok._id }),
    )
    void failing
  })

  it('a non-Error throw is redacted to internal_error in the summary', async () => {
    const account = await seedAccount({ platform: 'twitch' })
    vi.spyOn(logger, 'error').mockImplementation(() => undefined as never)
    vi.mocked(twitchConnector.syncChannel).mockImplementationOnce(async () => {
      throw 'a string, not an Error'
    })

    const summary = await runDailyIngest()

    const errorRows = summary.filter((row) => !row.ok)
    expect(errorRows).toEqual([{ platform: 'twitch', ok: false, error: 'internal_error' }])
    void account
  })

  it('a classified connector error surfaces only its enum code, never the raw message', async () => {
    await seedAccount({ platform: 'youtube' })
    vi.spyOn(logger, 'error').mockImplementation(() => undefined as never)
    vi.mocked(youtubeConnector.syncChannel).mockImplementationOnce(async () => {
      throw new YoutubeApiError('quota blew up for key AIza-SECRET', 403)
    })

    const summary = await runDailyIngest()

    const errorRows = summary.filter((row) => !row.ok)
    expect(errorRows).toEqual([{ platform: 'youtube', ok: false, error: 'api_error' }])
    expect(JSON.stringify(summary)).not.toContain('AIza-SECRET')
  })

  it('full summary shape: platforms + ok flags + error strings exact across ok/reauth/other-error accounts', async () => {
    await seedAccount({ platform: 'twitch' }) // ok
    const reauth = await seedAccount({ platform: 'youtube' })
    const other = await seedAccount({ platform: 'twitch' })
    vi.spyOn(logger, 'error').mockImplementation(() => undefined as never)
    vi.mocked(youtubeConnector.syncChannel).mockImplementationOnce(async () => {
      throw new ReauthRequiredError(reauth.creatorId, 'youtube')
    })
    vi.mocked(twitchConnector.syncChannel)
      .mockImplementationOnce(async () => undefined)
      .mockImplementationOnce(async () => {
        throw new Error('other failure')
      })

    const summary = await runDailyIngest()

    // Error rows are exact and order-independent by content — only this
    // test's own configured throws produce ok:false rows.
    const errorRows = summary.filter((row) => !row.ok)
    expect(errorRows).toEqual(
      expect.arrayContaining([
        { platform: 'youtube', ok: false, error: 'reauth_required' },
        { platform: 'twitch', ok: false, error: 'internal_error' },
      ]),
    )
    expect(errorRows).toHaveLength(2)
    expect(summary).toEqual(expect.arrayContaining([{ platform: 'twitch', ok: true }]))
    void other
  })

  it('keeps measuring streams when more than 50 clips are newer than all of them', async () => {
    const { creatorId, _id } = await seedAccount({ platform: 'twitch' })
    const items = (type: 'vod' | 'clip', count: number, newest: number): ContentItemDoc[] =>
      Array.from({ length: count }, (_, i) =>
        seedContentItem({
          creatorId,
          type,
          externalId: uniqueId(`${type}-${i}`),
          publishedAt: new Date(newest - i * 1000),
        }),
      )
    const now = Date.now()
    const vods = items('vod', 3, now - 86_400_000)
    const clips = items('clip', RECENT_ITEMS_SYNC_LIMIT + 1, now)
    await collections().contentItems.insertMany([...vods, ...clips])

    await runDailyIngest()

    const call = vi
      .mocked(twitchConnector.syncMetrics)
      .mock.calls.find(([account]) => account._id.equals(_id))
    const measured = call?.[1].map((item) => item.externalId)
    expect(measured).toEqual(
      [...vods, ...clips.slice(0, RECENT_ITEMS_SYNC_LIMIT)].map((item) => item.externalId),
    )
  })

  it('passes syncMetrics the 50 newest contentItems by publishedAt, excluding the oldest', async () => {
    const account = await seedAccount({ platform: 'twitch' })
    const TOTAL_ITEMS = 51
    const { contentItems } = collections()
    const seeded: ContentItemDoc[] = []
    for (let i = 0; i < TOTAL_ITEMS; i += 1) {
      const item = seedContentItem({
        creatorId: account.creatorId,
        platform: 'twitch',
        externalId: `item-${i}`,
        publishedAt: new Date(Date.now() + i * 1000), // i=0 is oldest
      })
      seeded.push(item)
    }
    await contentItems.insertMany(seeded)

    await runDailyIngest()

    // Found by account identity, not index — other status:'active' noise
    // accounts from concurrently-running suites may also trigger
    // syncMetrics calls ahead of this one.
    const call = vi
      .mocked(twitchConnector.syncMetrics)
      .mock.calls.find(([calledAccount]) => calledAccount._id.equals(account._id))
    if (!call) {
      throw new Error('test setup: syncMetrics was not called for the seeded account')
    }
    const [, passedItems] = call
    expect(passedItems).toHaveLength(RECENT_ITEMS_SYNC_LIMIT)
    const passedExternalIds = new Set(passedItems.map((item) => item.externalId))
    expect(passedExternalIds.has('item-0')).toBe(false) // oldest excluded
    expect(passedExternalIds.has(`item-${TOTAL_ITEMS - 1}`)).toBe(true) // newest included
    // Newest-first ordering.
    for (let i = 1; i < passedItems.length; i += 1) {
      expect(passedItems[i - 1]!.publishedAt.getTime()).toBeGreaterThanOrEqual(
        passedItems[i]!.publishedAt.getTime(),
      )
    }
  })
})

describe('runDailyIngest, the index step', () => {
  it('builds the indexes before the first account, and says so in the summary', async () => {
    const account = await seedAccount({ platform: 'twitch' })
    vi.mocked(ensureIndexes).mockClear()
    let finish = (): void => {}
    vi.mocked(ensureIndexes).mockImplementationOnce(
      () => new Promise((resolve) => (finish = resolve)),
    )

    const pending = runDailyIngest()
    // Longer than reading the accounts takes.
    await new Promise((resolve) => setTimeout(resolve, 200))
    const syncsBefore = vi.mocked(twitchConnector.syncChannel).mock.calls.length
    finish()
    const summary = await pending

    expect(ensureIndexes).toHaveBeenCalledOnce()
    expect(syncsBefore).toBe(0)
    expect(twitchConnector.syncChannel).toHaveBeenCalledWith(
      expect.objectContaining({ _id: account._id }),
    )
    expect(summary[0]).toEqual({ step: 'indexes', ok: true })
    expect(reportError).not.toHaveBeenCalled()
  })

  it('stops waiting for an index build that does not finish, and still ingests', async () => {
    await seedAccount({ platform: 'twitch' })
    vi.mocked(ensureIndexes).mockReturnValueOnce(new Promise(() => {}))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const pending = runDailyIngest()
      await vi.advanceTimersByTimeAsync(INDEX_STEP_LIMIT_MS)
      vi.useRealTimers()
      const summary = await pending

      expect(summary[0]).toEqual({ step: 'indexes', ok: false, error: 'internal_error' })
      expect(summary).toContainEqual({ platform: 'twitch', ok: true })
      expect(vi.mocked(reportError).mock.calls).toEqual([
        [new Error('Database indexes not updated: IndexStepTimeoutError')],
      ])
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports a failure by name and code only, shows a closed code, and still ingests', async () => {
    const account = await seedAccount({ platform: 'twitch' })
    const stored = 'E11000 duplicate key { userId: "private-user-id" } at db.example'
    vi.mocked(ensureIndexes).mockRejectedValueOnce(
      new MongoServerError({ message: stored, code: 11000, codeName: 'DuplicateKey' }),
    )

    const response = await dailyIngestGET(
      new Request('http://localhost/api/cron/daily-ingest', {
        headers: { Authorization: `Bearer ${env.CRON_SECRET}` },
      }),
    )

    const body = (await response.json()) as unknown[]
    expect(response.status).toBe(200)
    expect(body[0]).toEqual({ step: 'indexes', ok: false, error: 'internal_error' })
    expect(body).toContainEqual({ platform: 'twitch', ok: true })
    expect(twitchConnector.syncMetrics).toHaveBeenCalledWith(
      expect.objectContaining({ _id: account._id }),
      [],
    )
    // The driver's error holds stored values and hosts, and the log is output too.
    expect(vi.mocked(reportError).mock.calls).toEqual([
      [new Error('Database indexes not updated: MongoServerError 11000 DuplicateKey')],
    ])
    expect(vi.mocked(reportError).mock.calls[0]![0]).not.toHaveProperty('cause')
  })
})

describe('isAuthorizedCronRequest', () => {
  it('accepts a matching Bearer secret', () => {
    const request = new Request('http://localhost/api/cron/daily-ingest', {
      headers: { Authorization: `Bearer ${env.CRON_SECRET}` },
    })
    expect(isAuthorizedCronRequest(request)).toBe(true)
  })

  it('rejects a wrong secret', () => {
    const request = new Request('http://localhost/api/cron/daily-ingest', {
      headers: { Authorization: 'Bearer wrong-secret' },
    })
    expect(isAuthorizedCronRequest(request)).toBe(false)
  })

  it('rejects a missing Authorization header', () => {
    const request = new Request('http://localhost/api/cron/daily-ingest')
    expect(isAuthorizedCronRequest(request)).toBe(false)
  })

  it('rejects a header that is not Bearer-prefixed', () => {
    const request = new Request('http://localhost/api/cron/daily-ingest', {
      headers: { Authorization: env.CRON_SECRET },
    })
    expect(isAuthorizedCronRequest(request)).toBe(false)
  })
})

describe('GET /api/cron/daily-ingest', () => {
  it('returns 401 for a wrong secret', async () => {
    const request = new Request('http://localhost/api/cron/daily-ingest', {
      headers: { Authorization: 'Bearer wrong-secret' },
    })
    const response = await dailyIngestGET(request)
    expect(response.status).toBe(401)
  })

  it('returns 401 for a missing Authorization header', async () => {
    const request = new Request('http://localhost/api/cron/daily-ingest')
    const response = await dailyIngestGET(request)
    expect(response.status).toBe(401)
  })

  it('returns 200 with the ingest summary for a valid secret', async () => {
    const account = await seedAccount({ platform: 'twitch' })
    const request = new Request('http://localhost/api/cron/daily-ingest', {
      headers: { Authorization: `Bearer ${env.CRON_SECRET}` },
    })

    const response = await dailyIngestGET(request)

    expect(response.status).toBe(200)
    const body = (await response.json()) as Array<{ platform: string; ok: boolean }>
    expect(body).toEqual(expect.arrayContaining([{ platform: 'twitch', ok: true }]))
    void account
  })
})
