// @vitest-environment node
import { Collection } from 'mongodb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/report-error', () => ({ reportError: vi.fn() }))

import { collections, type PlatformAccountDoc } from '@/db'
import {
  cancelPendingRaid,
  checkLive,
  createHelixSession,
  getCategoryStreams,
  getContentLabels,
  getFollowedStreams,
  getOwnStream,
  getStreamsByUserIds,
  queueRaid,
  recordOwnStream,
  TwitchApiError,
  TwitchRateLimitError,
  __setSleepForTesting,
} from '@/lib/connectors/twitch'
import { reportError } from '@/lib/report-error'
import { decryptToken } from '@/lib/token-crypto'
import { helixStream, seedTwitchAccount, stubHelix, type HelixStub } from '../../fixtures/helix'

let helix: HelixStub
const sleep = vi.fn(async (): Promise<void> => undefined)

beforeEach(() => {
  helix = stubHelix()
  sleep.mockClear()
  __setSleepForTesting(sleep)
  vi.mocked(reportError).mockClear()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function ccvRows(creatorId: string): Promise<number[]> {
  const rows = await collections()
    .metricSnapshots.find({ 'meta.creatorId': creatorId, 'metrics.ccv': { $exists: true } })
    .toArray()
  return rows.map((row) => row.metrics.ccv!)
}

describe('getOwnStream', () => {
  it('returns viewers, category id and language while live, and writes nothing', async () => {
    const account = await seedTwitchAccount()
    helix.on('GET /streams', () => ({
      body: { data: [helixStream({ user_id: account.externalId, viewer_count: 42 })] },
    }))

    await expect(getOwnStream(account)).resolves.toEqual({
      viewerCount: 42,
      gameId: '32399',
      language: 'en',
    })
    expect(helix.calls[0]!.query.get('user_id')).toBe(account.externalId)
    expect(await ccvRows(account.creatorId)).toEqual([])
  })

  it.each([
    ['no stream', []],
    ['a stream whose type is not live', [helixStream({ type: '' })]],
  ])('returns null for %s', async (_label, data) => {
    const account = await seedTwitchAccount()
    helix.on('GET /streams', () => ({ body: { data } }))
    await expect(getOwnStream(account)).resolves.toBeNull()
  })

  it('reports a malformed own-stream item and reads as offline', async () => {
    const account = await seedTwitchAccount()
    helix.on('GET /streams', () => ({ body: { data: [helixStream({ viewer_count: 'many' })] } }))
    await expect(getOwnStream(account)).resolves.toBeNull()
    expect(reportError).toHaveBeenCalledTimes(1)
  })
})

describe('recordOwnStream and checkLive', () => {
  it('both write one ccv snapshot from the live stream', async () => {
    const account = await seedTwitchAccount()
    helix.on('GET /streams', () => ({ body: { data: [helixStream({ viewer_count: 17 })] } }))

    await expect(recordOwnStream(account)).resolves.toMatchObject({ viewerCount: 17 })
    await expect(checkLive(account)).resolves.toBeUndefined()

    expect(await ccvRows(account.creatorId)).toEqual([17, 17])
  })

  it('writes nothing while offline', async () => {
    const account = await seedTwitchAccount()
    helix.on('GET /streams', () => ({ body: { data: [] } }))
    await expect(recordOwnStream(account)).resolves.toBeNull()
    expect(await ccvRows(account.creatorId)).toEqual([])
  })

  describe('when the snapshot cannot be written', () => {
    async function seedWithFailingWrite(): Promise<PlatformAccountDoc> {
      helix.on('GET /streams', () => ({ body: { data: [helixStream({ viewer_count: 17 })] } }))
      const account = await seedTwitchAccount()
      vi.spyOn(Collection.prototype, 'insertOne').mockRejectedValueOnce(new Error('mongo is down'))
      return account
    }

    it('recordOwnStream reports it and still returns the stream', async () => {
      const account = await seedWithFailingWrite()
      await expect(recordOwnStream(account)).resolves.toMatchObject({ viewerCount: 17 })
      expect(reportError).toHaveBeenCalledTimes(1)
    })

    it('checkLive rejects, so the cron counts the account as failed', async () => {
      const account = await seedWithFailingWrite()
      await expect(checkLive(account)).rejects.toThrow('mongo is down')
    })
  })
})

describe('getFollowedStreams', () => {
  it('pages with the cursor, maps fields and skips a malformed item', async () => {
    const account = await seedTwitchAccount()
    helix.on('GET /streams/followed', ({ query }) =>
      query.get('after') === null
        ? {
            body: {
              data: [helixStream(), helixStream({ user_id: undefined })],
              pagination: { cursor: 'next' },
            },
          }
        : {
            body: {
              data: [helixStream({ id: '9002', user_id: '502', tags: null })],
              pagination: {},
            },
          },
    )

    const streams = await getFollowedStreams(account)

    expect(streams).toEqual([
      {
        streamId: '9001',
        broadcasterId: '501',
        login: 'friendly',
        displayName: 'Friendly',
        gameId: '32399',
        categoryName: 'Counter-Strike',
        title: 'ranked with chat',
        tags: ['English'],
        viewers: 20,
        startedAt: new Date('2026-12-22T18:00:00Z'),
        language: 'en',
      },
      expect.objectContaining({ broadcasterId: '502', tags: [] }),
    ])
    expect(reportError).toHaveBeenCalledTimes(1)
    const [first, second] = helix.callsTo('GET /streams/followed')
    expect(first!.query.get('user_id')).toBe(account.externalId)
    expect(first!.query.get('first')).toBe('100')
    expect(second!.query.get('after')).toBe('next')
  })

  it('strips control, direction and invisible marks from the text a broadcaster wrote', async () => {
    const account = await seedTwitchAccount()
    helix.on('GET /streams/followed', () => ({
      body: {
        data: [
          helixStream({
            user_name: '\u202EavoN\u202C',
            game_name: '\u2066Hades\u2069 II',
            title: 'one\u0000\u001B two\nthree \u200Ffo\u200Bur\u061C\u2060\u{E0068}\u{E0069}',
            tags: ['Eng\u200Elish', '\u202E'],
          }),
          // Emoji joiners are not direction marks.
          helixStream({ user_name: '\u200E', title: '\u{1F469}\u200D\u{1F680}' }),
        ],
      },
    }))

    const [first, second] = await getFollowedStreams(account)

    expect(first).toMatchObject({
      displayName: 'avoN',
      categoryName: 'Hades II',
      title: 'one two three four',
      tags: ['English'],
    })
    expect(second).toMatchObject({ displayName: '', title: '\u{1F469}\u200D\u{1F680}' })
  })

  it.each([null, '', 0, 'yesterday'])('skips a stream whose start is %j', async (startedAt) => {
    const account = await seedTwitchAccount()
    helix.on('GET /streams/followed', () => ({
      body: { data: [helixStream({ started_at: startedAt })] },
    }))
    await expect(getFollowedStreams(account)).resolves.toEqual([])
    expect(reportError).toHaveBeenCalledTimes(1)
  })

  it('stops at the page cap even if Twitch keeps returning a cursor', async () => {
    const account = await seedTwitchAccount()
    helix.on('GET /streams/followed', () => ({
      body: { data: [helixStream()], pagination: { cursor: 'forever' } },
    }))
    await getFollowedStreams(account)
    // Twitch lists at most 2,000 follows, 100 per page.
    expect(helix.callsTo('GET /streams/followed')).toHaveLength(20)
  })
})

describe('getCategoryStreams', () => {
  const FILTER = { gameId: '32399', language: 'en', minViewers: 10 }

  it('asks for one category, one language, live only', async () => {
    const account = await seedTwitchAccount()
    helix.on('GET /streams', () => ({ body: { data: [helixStream()], pagination: {} } }))

    await getCategoryStreams(account, FILTER)

    const query = helix.calls[0]!.query
    expect(query.getAll('game_id')).toEqual(['32399'])
    expect(query.get('language')).toBe('en')
    expect(query.get('type')).toBe('live')
  })

  it('stops paging once a page reaches channels below the smallest useful size', async () => {
    const account = await seedTwitchAccount()
    const sizes = [500, 9, 1]
    let page = 0
    helix.on('GET /streams', () => {
      const viewers = sizes[page]!
      page += 1
      return {
        body: {
          data: [helixStream({ viewer_count: viewers })],
          pagination: { cursor: `c${page}` },
        },
      }
    })
    const streams = await getCategoryStreams(account, FILTER)
    expect(streams.map((stream) => stream.viewers)).toEqual([500, 9])
  })

  it('caps the pages read in a category too large to walk', async () => {
    const account = await seedTwitchAccount()
    helix.on('GET /streams', () => ({
      body: { data: [helixStream({ viewer_count: 5000 })], pagination: { cursor: 'more' } },
    }))
    await getCategoryStreams(account, FILTER)
    expect(helix.callsTo('GET /streams')).toHaveLength(10)
  })
})

describe('id batches are chunked at 100', () => {
  const ids = Array.from({ length: 101 }, (_, index) => String(index + 1))

  it('getStreamsByUserIds', async () => {
    const account = await seedTwitchAccount()
    helix.on('GET /streams', ({ query }) => ({
      body: { data: query.getAll('user_id').map((id) => helixStream({ user_id: id })) },
    }))
    const streams = await getStreamsByUserIds(account, ids)
    expect(helix.calls.map((call) => call.query.getAll('user_id').length)).toEqual([100, 1])
    // Without an explicit page size Twitch returns 20 of the 100 asked for.
    expect(helix.calls[0]!.query.get('first')).toBe('100')
    expect(streams.map((stream) => stream.broadcasterId)).toEqual(ids)
  })

  it('getContentLabels, keyed by broadcaster id', async () => {
    const account = await seedTwitchAccount()
    helix.on('GET /channels', ({ query }) => ({
      body: {
        data: query.getAll('broadcaster_id').map((id) => ({
          broadcaster_id: id,
          content_classification_labels: id === '7' ? ['MatureGame'] : [],
        })),
      },
    }))
    const labels = await getContentLabels(account, ids)
    expect(helix.calls.map((call) => call.query.getAll('broadcaster_id').length)).toEqual([100, 1])
    expect(labels.get('7')).toEqual(['MatureGame'])
    expect(labels.size).toBe(101)
  })
})

describe('raids', () => {
  it('queueRaid posts from the account to the target', async () => {
    const account = await seedTwitchAccount()
    helix.on('POST /raids', () => ({
      body: { data: [{ created_at: '2026-12-22T20:00:00Z' }] },
    }))
    await expect(queueRaid(account, '501')).resolves.toBeUndefined()
    const [call] = helix.calls
    expect(call!.query.get('from_broadcaster_id')).toBe(account.externalId)
    expect(call!.query.get('to_broadcaster_id')).toBe('501')
  })

  it('cancelPendingRaid deletes for the account and accepts an empty 204', async () => {
    const account = await seedTwitchAccount()
    helix.on('DELETE /raids', () => ({ status: 204 }))
    await expect(cancelPendingRaid(account)).resolves.toBeUndefined()
    expect(helix.calls[0]!.query.get('broadcaster_id')).toBe(account.externalId)
  })

  it.each([400, 404, 409, 429, 500])(
    'a %i carries its status, with no wait and no second request',
    async (status) => {
      const account = await seedTwitchAccount()
      helix.on('POST /raids', () => ({ status, body: {} }))
      const error = await queueRaid(account, '501').catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(TwitchApiError)
      expect((error as TwitchApiError).status).toBe(status)
      expect(helix.calls).toHaveLength(1)
      expect(sleep).not.toHaveBeenCalled()
    },
  )
})

describe('HelixSession', () => {
  it('a Helix 401 forces one refresh, then retries with the new token', async () => {
    const account = await seedTwitchAccount()
    helix.on('POST /raids', ({ authorization }) =>
      authorization === 'Bearer refreshed-1' ? { body: { data: [] } } : { status: 401, body: {} },
    )
    await expect(queueRaid(account, '501')).resolves.toBeUndefined()
    expect(helix.refreshes()).toBe(1)
    const stored = await collections().platformAccounts.findOne({ _id: account._id })
    expect(decryptToken(stored!.accessToken)).toBe('refreshed-1')
  })

  it('a second 401 is a hard error carrying the status', async () => {
    const account = await seedTwitchAccount()
    helix.on('POST /raids', () => ({ status: 401, body: {} }))
    await expect(queueRaid(account, '501')).rejects.toMatchObject({ status: 401 })
    expect(helix.refreshes()).toBe(1)
    expect(helix.calls).toHaveLength(2)
  })

  it('does not refresh again when the token was already refreshed on the way in', async () => {
    const account = await seedTwitchAccount()
    helix.invalidTokens.add('stored-token')
    helix.on('POST /raids', () => ({ status: 401, body: {} }))
    await expect(queueRaid(account, '501')).rejects.toMatchObject({ status: 401 })
    expect(helix.refreshes()).toBe(1)
    expect(helix.calls).toHaveLength(1)
  })

  // The expiry refresh rotates the stored refresh token, so the one in the
  // account object the session was built from is spent.
  it('spends the rotated refresh token when a 401 follows an expiry refresh', async () => {
    const account = await seedTwitchAccount({ tokenExpiresAt: new Date(0) })
    helix.on('POST /raids', ({ authorization }) =>
      authorization === 'Bearer refreshed-2' ? { body: { data: [] } } : { status: 401, body: {} },
    )
    await expect(queueRaid(account, '501')).resolves.toBeUndefined()
    expect(helix.refreshTokensSent).toEqual(['stored-refresh', 'next-refresh-1'])
  })

  it('spends the rotated refresh token when validation rejects an expiry refresh', async () => {
    const account = await seedTwitchAccount({ tokenExpiresAt: new Date(0) })
    helix.invalidTokens.add('refreshed-1')
    helix.on('POST /raids', () => ({ body: { data: [] } }))
    await expect(queueRaid(account, '501')).resolves.toBeUndefined()
    expect(helix.refreshTokensSent).toEqual(['stored-refresh', 'next-refresh-1'])
  })

  it.each([500, 503])(
    'blames Twitch, not the token, when validation answers %i',
    async (status) => {
      const account = await seedTwitchAccount()
      helix.failValidation(status)
      await expect(queueRaid(account, '501')).rejects.toEqual(new TwitchApiError(status))
      expect(helix.refreshes()).toBe(0)
      expect(helix.calls).toHaveLength(0)
    },
  )

  it('reads a 429 from validation as a rate limit', async () => {
    const account = await seedTwitchAccount()
    helix.failValidation(429)
    await expect(queueRaid(account, '501')).rejects.toBeInstanceOf(TwitchRateLimitError)
    expect(helix.refreshes()).toBe(0)
  })

  it('shares one token across parallel calls, refreshing an expired one once', async () => {
    const account = await seedTwitchAccount({ tokenExpiresAt: new Date(0) })
    helix.on('GET /streams', () => ({ body: { data: [] } }))
    helix.on('GET /streams/followed', () => ({ body: { data: [] } }))
    const session = createHelixSession(account)

    await Promise.all([getOwnStream(account, session), getFollowedStreams(account, session)])

    expect(helix.refreshes()).toBe(1)
    expect(new Set(helix.calls.map((call) => call.authorization))).toEqual(
      new Set(['Bearer refreshed-1']),
    )
  })

  it('parallel 401s share one forced refresh', async () => {
    const account = await seedTwitchAccount()
    const reply = ({ authorization }: { authorization: string | null }): object =>
      authorization === 'Bearer refreshed-1' ? { body: { data: [] } } : { status: 401, body: {} }
    helix.on('GET /streams', reply)
    helix.on('GET /streams/followed', reply)
    const session = createHelixSession(account)

    await Promise.all([getOwnStream(account, session), getFollowedStreams(account, session)])

    expect(helix.refreshes()).toBe(1)
  })
  describe('with a time limit', () => {
    const TIMEOUT_MS = 10_000

    it('gives up on a request Twitch does not answer', async () => {
      const controller = new AbortController()
      const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal)
      const account = await seedTwitchAccount()
      helix.on('POST /raids', ({ signal }) => {
        setTimeout(() => controller.abort(new DOMException('', 'TimeoutError')), 0)
        return new Promise((_resolve, reject) =>
          signal!.addEventListener('abort', () => reject(signal!.reason)),
        )
      })
      const session = createHelixSession(account, { timeoutMs: TIMEOUT_MS })
      await expect(queueRaid(account, '501', session)).rejects.toMatchObject({
        name: 'TimeoutError',
      })
      expect(timeout).toHaveBeenCalledExactlyOnceWith(TIMEOUT_MS)
      expect(helix.validationSignals).toEqual([controller.signal])
    })

    it('ends one request at its own limit and leaves the session usable', async () => {
      const [whole, own] = [new AbortController(), new AbortController()]
      vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) =>
        ms === TIMEOUT_MS ? whole.signal : own.signal,
      )
      const account = await seedTwitchAccount()
      const session = createHelixSession(account, { timeoutMs: TIMEOUT_MS })
      const url = 'https://api.twitch.tv/helix/schedule'
      helix.on('GET /schedule', ({ signal }) => {
        own.abort(new DOMException('', 'TimeoutError'))
        signal!.throwIfAborted()
        return { body: {} }
      })
      await expect(session.request(url, { timeoutMs: 1_000 })).rejects.toMatchObject({
        name: 'TimeoutError',
      })
      expect((await session.request(url)).ok).toBe(true)

      whole.abort(new DOMException('', 'TimeoutError'))
      await expect(session.request(url, { timeoutMs: 1_000 })).rejects.toMatchObject({
        name: 'TimeoutError',
      })
    })

    const limitedFor = (waitMs: number): void =>
      helix.on('GET /streams', () => ({
        status: 429,
        body: {},
        headers: { 'Ratelimit-Reset': String((Date.now() + waitMs) / 1000) },
      }))

    it('does not wait out a 429 that lasts past the limit', async () => {
      const account = await seedTwitchAccount()
      limitedFor(TIMEOUT_MS + 5_000)
      const session = createHelixSession(account, { timeoutMs: TIMEOUT_MS })
      await expect(getOwnStream(account, session)).rejects.toBeInstanceOf(TwitchRateLimitError)
      expect(sleep).not.toHaveBeenCalled()
      expect(helix.calls).toHaveLength(1)
    })

    it('waits out a short 429 once', async () => {
      const account = await seedTwitchAccount()
      limitedFor(TIMEOUT_MS / 2)
      const session = createHelixSession(account, { timeoutMs: TIMEOUT_MS })
      await expect(getOwnStream(account, session)).rejects.toBeInstanceOf(TwitchRateLimitError)
      expect(sleep).toHaveBeenCalledOnce()
      expect(helix.calls).toHaveLength(2)
    })

    it('without one, waits as long as Twitch asks and aborts nothing', async () => {
      const account = await seedTwitchAccount()
      limitedFor(60_000)
      await expect(getOwnStream(account)).rejects.toBeInstanceOf(TwitchRateLimitError)
      expect(sleep).toHaveBeenCalledOnce()
      expect(helix.calls[0]!.signal).toBeNull()
    })
  })
})
