// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/report-error', () => ({ reportError: vi.fn() }))

import { collections } from '@/db'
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

afterEach(() => vi.unstubAllGlobals())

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
})
