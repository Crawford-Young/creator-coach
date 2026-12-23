// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Collection, Db, MongoClient, MongoServerError, ObjectId } from 'mongodb'

vi.mock('@/lib/report-error', () => ({ reportError: vi.fn() }))

import {
  collections,
  getDb,
  type PlatformAccountDoc,
  type RaidExclusionDoc,
  type RaidLogDoc,
} from '@/db'
import { loadRaidAccess } from '@/lib/raids/access'
import { loadRaidFinder, type RaidFinder } from '@/lib/raids/finder'
import { reportError } from '@/lib/report-error'
import {
  helixStream,
  seedTwitchAccount,
  shortenRefreshTimeout,
  stubHelix,
  UNDECIDED_REFRESHES,
  type HelixStub,
} from '../../fixtures/helix'

type ReadyFinder = Extract<RaidFinder, { status: 'ready' }>

const NOW = new Date('2026-12-22T20:00:00Z')
const MINUTE_MS = 60_000
const DAY_MS = 86_400_000

let helix: HelixStub

beforeEach(() => {
  helix = stubHelix()
  vi.mocked(reportError).mockClear()
  helix.on('GET /channels', ({ query }) => ({
    body: {
      data: query.getAll('broadcaster_id').map((id) => ({
        broadcaster_id: id,
        content_classification_labels: [],
      })),
    },
  }))
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

interface Channels {
  /** null while offline. */
  readonly own: Record<string, unknown> | null
  readonly followed?: readonly Record<string, unknown>[]
  readonly category?: readonly Record<string, unknown>[]
}

function serve(account: PlatformAccountDoc, { own, followed = [], category = [] }: Channels): void {
  helix.on('GET /streams', ({ query }) => ({
    body: {
      data: query.has('game_id')
        ? category
        : own === null
          ? []
          : [helixStream({ user_id: account.externalId, viewer_count: 100, ...own })],
    },
  }))
  helix.on('GET /streams/followed', () => ({ body: { data: followed } }))
}

function stream(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return helixStream({ id: `s${id}`, user_id: id, user_login: `login${id}`, ...overrides })
}

async function loadReady(account: PlatformAccountDoc): Promise<ReadyFinder> {
  const finder = await loadRaidFinder(account, NOW)
  if (finder.status !== 'ready') throw new Error('expected a ready finder')
  return finder
}

function ids(finder: ReadyFinder): string[] {
  return finder.candidates.map((candidate) => candidate.broadcasterId)
}

async function logRaid(
  account: PlatformAccountDoc,
  overrides: Partial<RaidLogDoc>,
): Promise<RaidLogDoc> {
  const doc: RaidLogDoc = {
    _id: new ObjectId(),
    creatorId: account.creatorId,
    toBroadcasterId: '501',
    toLogin: 'login501',
    viewersAtStart: 100,
    startedAt: NOW,
    ...overrides,
  }
  await collections().raidLog.insertOne(doc)
  return doc
}

describe('loadRaidFinder: the pool', () => {
  it('merges followed and same-category channels, ranked, without yourself or duplicates', async () => {
    const account = await seedTwitchAccount()
    serve(account, {
      own: {},
      followed: [stream('501', { game_id: '1' }), stream('502')],
      category: [stream('502'), stream('503'), stream(account.externalId)],
    })

    const finder = await loadReady(account)

    // 502: category + size + followed; 503: category + size; 501: size + followed.
    // Each has 20 viewers against 100: 13 of the 25 size points.
    expect(ids(finder)).toEqual(['502', '503', '501'])
    expect(finder.candidates.map((candidate) => candidate.score)).toEqual([108, 93, 78])
    expect(finder.poolSize).toBe(3)
    expect(finder.isPartial).toBe(false)
  })

  it.each([
    [10, 2],
    [9, 1],
  ])(
    'pages your category and language until sizes stop scoring (%i viewers against 100)',
    async (viewers, pages) => {
      const account = await seedTwitchAccount()
      serve(account, { own: {} })
      helix.on('GET /streams', ({ query }) => {
        if (!query.has('game_id')) {
          const own = { user_id: account.externalId, viewer_count: 100, game_id: '77' }
          return { body: { data: [helixStream({ ...own, language: 'de' })] } }
        }
        const isLastPage = query.has('after')
        return {
          body: {
            data: [stream(isLastPage ? '502' : '501', { viewer_count: viewers })],
            pagination: isLastPage ? {} : { cursor: 'more' },
          },
        }
      })

      await loadReady(account)

      const category = helix.callsTo('GET /streams').filter((call) => call.query.has('game_id'))
      expect(category).toHaveLength(pages)
      expect(category[0]!.query.get('game_id')).toBe('77')
      expect(category[0]!.query.get('language')).toBe('de')
    },
  )

  it('leaves out channels marked "don\'t suggest", for this creator only', async () => {
    const account = await seedTwitchAccount()
    const exclude = (creatorId: string, broadcasterId: string): RaidExclusionDoc => ({
      _id: `${creatorId}:${broadcasterId}`,
      creatorId,
      broadcasterId,
      createdAt: NOW,
    })
    await collections().raidExclusions.insertMany([
      exclude(account.creatorId, '501'),
      exclude(new ObjectId().toHexString(), '502'),
    ])
    serve(account, { own: {}, followed: [stream('501'), stream('502')] })

    const finder = await loadReady(account)

    expect(ids(finder)).toEqual(['502'])
    expect(finder.poolSize).toBe(1)
  })

  it('lists the best 100 and says how many there were', async () => {
    const account = await seedTwitchAccount()
    const crowd = Array.from({ length: 101 }, (_, index) => stream(String(1000 + index)))
    // The lowest score, so it is the one that falls off the end.
    crowd[0] = stream('1000', { viewer_count: 5000 })
    serve(account, { own: {}, followed: crowd })

    const finder = await loadReady(account)

    expect(finder.candidates).toHaveLength(100)
    expect(ids(finder)).not.toContain('1000')
    expect(finder.poolSize).toBe(101)
  })

  it('gives the same ranking whatever order Twitch lists the channels in', async () => {
    const account = await seedTwitchAccount()
    const followed = ['501', '502', '503', '504'].map((id) => stream(id))
    serve(account, { own: {}, followed })
    const first = ids(await loadReady(account))
    serve(account, { own: {}, followed: [...followed].reverse() })
    expect(ids(await loadReady(account))).toEqual(first)
  })
})

describe('loadRaidFinder: live and offline', () => {
  it('live: says so with your viewers, and leaves a ccv snapshot', async () => {
    const account = await seedTwitchAccount()
    serve(account, { own: { viewer_count: 42 } })
    const finder = await loadReady(account)
    expect(finder.ownViewers).toBe(42)
    const rows = await collections()
      .metricSnapshots.find({ 'meta.creatorId': account.creatorId })
      .toArray()
    expect(rows.map((row) => row.metrics.ccv)).toEqual([42])
  })

  it('offline: lists live followed channels only, with no size', async () => {
    const account = await seedTwitchAccount()
    serve(account, { own: null, followed: [stream('501')], category: [stream('502')] })
    const finder = await loadReady(account)
    expect(finder.ownViewers).toBeNull()
    expect(ids(finder)).toEqual(['501'])
    expect(finder.candidates[0]!.sizeRatio).toBeNull()
    expect(helix.callsTo('GET /streams')).toHaveLength(1)
  })

  it('live with no category set: does not ask for a category', async () => {
    const account = await seedTwitchAccount()
    serve(account, { own: { game_id: '' }, followed: [stream('501')] })
    expect(ids(await loadReady(account))).toEqual(['501'])
    expect(helix.callsTo('GET /streams')).toHaveLength(1)
  })
})

describe('loadRaidFinder: rows', () => {
  it('carries only what the page shows', async () => {
    const account = await seedTwitchAccount()
    serve(account, { own: {}, followed: [stream('501', { viewer_count: 50 })] })
    helix.on('GET /channels', () => ({
      body: { data: [{ broadcaster_id: '501', content_classification_labels: ['MatureGame'] }] },
    }))

    const finder = await loadReady(account)

    expect(finder.candidates).toEqual([
      {
        broadcasterId: '501',
        streamId: 's501',
        login: 'login501',
        displayName: 'Friendly',
        categoryName: 'Counter-Strike',
        title: 'ranked with chat',
        tags: ['English'],
        viewers: 50,
        startedAt: '2026-12-22T18:00:00.000Z',
        sizeRatio: 0.5,
        labels: ['MatureGame'],
        score: 120,
        chips: [
          { kind: 'category', tone: 'positive', label: 'Same category' },
          { kind: 'size', tone: 'positive', label: 'Similar size to you' },
          { kind: 'followed', tone: 'positive', label: 'You follow them' },
        ],
      },
    ])
    expect(JSON.stringify(finder)).not.toMatch(/token|refresh|v1:/)
  })

  it('reads labels as unknown, not as none, when that call fails or omits a channel', async () => {
    const account = await seedTwitchAccount()
    serve(account, { own: {}, followed: [stream('501')] })
    helix.on('GET /channels', () => ({ body: { data: [] } }))
    expect((await loadReady(account)).candidates[0]!.labels).toBeNull()
    expect(reportError).not.toHaveBeenCalled()

    helix.on('GET /channels', () => ({ status: 500, body: {} }))
    expect((await loadReady(account)).candidates[0]!.labels).toBeNull()
    expect(reportError).toHaveBeenCalledTimes(1)
  })

  it('writes one sighting per listed row', async () => {
    const account = await seedTwitchAccount()
    serve(account, { own: {}, followed: [stream('501'), stream('502', { viewer_count: 7 })] })
    await loadReady(account)
    const rows = await collections()
      .channelSightings.find({ 'meta.creatorId': account.creatorId }, { projection: { _id: 0 } })
      .sort({ viewers: 1 })
      .toArray()
    expect(rows).toHaveLength(2)
    expect(rows[0]).toEqual({
      seenAt: NOW,
      meta: { creatorId: account.creatorId, broadcasterId: '502' },
      login: 'login502',
      gameId: '32399',
      categoryName: 'Counter-Strike',
      viewers: 7,
      language: 'en',
    })
  })

  describe('on a database without the collection', () => {
    let fresh: Db

    beforeEach(() => {
      const open = MongoClient.prototype.db
      const name = `raids-${new ObjectId().toHexString()}`
      vi.spyOn(MongoClient.prototype, 'db').mockImplementation(function (this: MongoClient) {
        return open.call(this, name)
      })
      fresh = getDb()
    })

    afterEach(() => fresh.dropDatabase())

    // Being live writes a viewer count to metricSnapshots in the same page open.
    it('creates both time-series collections before the first write', async () => {
      const account = await seedTwitchAccount()
      serve(account, { own: {}, followed: [stream('501')] })
      await loadReady(account)
      for (const name of ['metricSnapshots', 'channelSightings']) {
        expect(await fresh.listCollections({ name }).toArray()).toMatchObject([
          { type: 'timeseries' },
        ])
        expect(await fresh.collection(name).countDocuments()).toBe(1)
      }
      expect(reportError).not.toHaveBeenCalled()
    })

    it('writes to neither when creating them fails, and still lists the rows', async () => {
      const failure = new Error('not now')
      vi.spyOn(Db.prototype, 'createCollection').mockRejectedValue(failure)
      const account = await seedTwitchAccount()
      serve(account, { own: {}, followed: [stream('501')] })
      expect(await loadReady(account)).toMatchObject({
        ownViewers: 100,
        candidates: [{ broadcasterId: '501' }],
      })
      expect(
        await fresh.listCollections({ name: /metricSnapshots|channelSightings/ }).toArray(),
      ).toEqual([])
      expect(vi.mocked(reportError).mock.calls).toEqual([[failure]])
    })

    it('writes to plain ones, and leaves them plain', async () => {
      const names = ['metricSnapshots', 'channelSightings']
      for (const name of names) await fresh.createCollection(name)
      const account = await seedTwitchAccount()
      serve(account, { own: {}, followed: [stream('501')] })
      expect(ids(await loadReady(account))).toEqual(['501'])
      for (const name of names) {
        expect(await fresh.listCollections({ name }).toArray()).toMatchObject([
          { type: 'collection' },
        ])
        expect(await fresh.collection(name).countDocuments()).toBe(1)
      }
      expect(reportError).not.toHaveBeenCalled()
    })
  })

  it('still lists the rows when the sightings cannot be written', async () => {
    const account = await seedTwitchAccount()
    serve(account, { own: {}, followed: [stream('501')] })
    const failure = new Error('write refused')
    vi.spyOn(collections().channelSightings.constructor.prototype, 'insertMany').mockRejectedValue(
      failure,
    )
    expect(ids(await loadReady(account))).toEqual(['501'])
    expect(vi.mocked(reportError).mock.calls).toEqual([[failure]])
  })

  it('an empty pool is ready with no rows, and writes nothing', async () => {
    const account = await seedTwitchAccount()
    serve(account, { own: {} })
    const finder = await loadReady(account)
    expect(finder).toMatchObject({ candidates: [], poolSize: 0, pendingRaid: null })
    expect(reportError).not.toHaveBeenCalled()
  })
})

describe('loadRaidFinder: raids', () => {
  it('scores down a channel raided this week, and ignores canceled, older and foreign raids', async () => {
    const account = await seedTwitchAccount()
    const threeDaysAgo = new Date(NOW.getTime() - 3 * DAY_MS)
    await logRaid(account, { toBroadcasterId: '501', startedAt: threeDaysAgo })
    await logRaid(account, { toBroadcasterId: '502', startedAt: threeDaysAgo, canceledAt: NOW })
    await logRaid(account, {
      toBroadcasterId: '503',
      startedAt: new Date(NOW.getTime() - 8 * DAY_MS),
    })
    await logRaid(account, { toBroadcasterId: '504', creatorId: new ObjectId().toHexString() })
    serve(account, { own: null, followed: ['501', '502', '503', '504'].map((id) => stream(id)) })

    const finder = await loadReady(account)

    expect(
      Object.fromEntries(finder.candidates.map((row) => [row.broadcasterId, row.score])),
    ).toEqual({ '501': 45, '502': 65, '503': 65, '504': 65 })
    expect(finder.candidates.at(-1)!.chips[0]!.label).toBe('You started a raid here 3 days ago')
    expect(finder.pendingRaid).toBeNull()
  })

  it('dates the chip from the newest of several raids', async () => {
    const account = await seedTwitchAccount()
    await logRaid(account, { startedAt: new Date(NOW.getTime() - 2 * DAY_MS) })
    await logRaid(account, { startedAt: new Date(NOW.getTime() - 5 * DAY_MS) })
    serve(account, { own: null, followed: [stream('501')] })
    const finder = await loadReady(account)
    expect(finder.candidates[0]!.chips[0]!.label).toBe('You started a raid here 2 days ago')
  })

  it.each([
    ['just queued', 0, false, true],
    ['still under two minutes old', 2 * MINUTE_MS - 1, false, true],
    ['two minutes old', 2 * MINUTE_MS, false, false],
    ['canceled', 0, true, false],
  ])('pendingRaid for a raid %s', async (_label, age, isCanceled, isPending) => {
    const account = await seedTwitchAccount()
    const startedAt = new Date(NOW.getTime() - age)
    await logRaid(account, { startedAt, ...(isCanceled && { canceledAt: NOW }) })
    serve(account, { own: {} })
    expect((await loadReady(account)).pendingRaid).toEqual(
      isPending
        ? { toBroadcasterId: '501', toLogin: 'login501', startedAt: startedAt.toISOString() }
        : null,
    )
  })
})

describe('loadRaidFinder: raids you received', () => {
  async function receiveRaid(
    creatorId: string,
    fromBroadcasterId: string,
    daysAgo: number,
    viewers = 12,
  ): Promise<void> {
    await collections().incomingRaids.insertOne({
      _id: new ObjectId().toHexString(),
      creatorId,
      fromBroadcasterId,
      fromLogin: `login${fromBroadcasterId}`,
      viewers,
      receivedAt: new Date(NOW.getTime() - daysAgo * DAY_MS),
    })
  }

  it('ranks a recent raider first in any input order, dated from the newest raid', async () => {
    const account = await seedTwitchAccount()
    await receiveRaid(account.creatorId, '503', 5, 40)
    await receiveRaid(account.creatorId, '503', 2)
    await receiveRaid(account.creatorId, '502', 15)
    await receiveRaid(new ObjectId().toHexString(), '501', 1)
    const followed = ['501', '502', '503'].map((id) => stream(id))

    for (const order of [followed, [...followed].reverse()]) {
      serve(account, { own: null, followed: order })
      const finder = await loadReady(account)
      expect(ids(finder)).toEqual(['503', '501', '502'])
      expect(finder.candidates.map((row) => row.score)).toEqual([85, 65, 65])
      expect(finder.candidates[0]!.chips[0]!.label).toBe('Raided you 2 days ago (12 viewers)')
    }
  })

  it('still lists the channels, reported once, when incoming raids cannot be read', async () => {
    const account = await seedTwitchAccount()
    await receiveRaid(account.creatorId, '501', 1)
    serve(account, { own: null, followed: [stream('501')] })
    const failure = new Error('read refused')
    const prototype = collections().incomingRaids.constructor.prototype as Collection
    const find = prototype.find
    vi.spyOn(prototype, 'find').mockImplementation(function (this: Collection, ...args) {
      if (this.collectionName === 'incomingRaids') throw failure
      return find.apply(this, args)
    })

    const finder = await loadReady(account)

    expect(finder.candidates.map((row) => row.score)).toEqual([65])
    expect(vi.mocked(reportError).mock.calls).toEqual([[failure]])
  })
})

describe('loadRaidFinder: failures', () => {
  it('shares one token refresh across every call', async () => {
    const account = await seedTwitchAccount({ tokenExpiresAt: new Date(0) })
    serve(account, { own: {}, followed: [stream('501')] })
    await loadReady(account)
    expect(helix.refreshes()).toBe(1)
  })

  it.each(['raidLog', 'raidExclusions'])(
    'blames your saved data, not Twitch, when %s cannot be read',
    async (name) => {
      const account = await seedTwitchAccount()
      serve(account, { own: {} })
      const failure = new Error('no database')
      const find = Collection.prototype.find
      vi.spyOn(Collection.prototype, 'find').mockImplementation(function (
        this: Collection,
        ...args
      ) {
        if (this.collectionName === name) throw failure
        return find.apply(this, args)
      })
      await expect(loadRaidFinder(account, NOW)).resolves.toEqual({
        status: 'unavailable',
        cause: 'saved_data',
      })
      expect(vi.mocked(reportError).mock.calls).toEqual([[failure]])
    },
  )

  it('blames your saved data when a refreshed token cannot be stored', async () => {
    const account = await seedTwitchAccount({ tokenExpiresAt: new Date(0) })
    serve(account, { own: {} })
    const failure = new MongoServerError({ message: 'no database' })
    vi.spyOn(Collection.prototype, 'updateOne').mockRejectedValue(failure)
    await expect(loadRaidFinder(account, NOW)).resolves.toEqual({
      status: 'unavailable',
      cause: 'saved_data',
    })
    expect(vi.mocked(reportError).mock.calls).toEqual([[failure]])
  })

  it('a failed category read still lists followed channels, marked partial', async () => {
    const account = await seedTwitchAccount()
    serve(account, { own: {}, followed: [stream('501')] })
    helix.on('GET /streams', ({ query }) =>
      query.has('game_id')
        ? { status: 500, body: {} }
        : { body: { data: [stream(account.externalId)] } },
    )
    const finder = await loadReady(account)
    expect(ids(finder)).toEqual(['501'])
    expect(finder.isPartial).toBe(true)
    expect(reportError).toHaveBeenCalledTimes(1)
  })

  it.each(['GET /streams', 'GET /streams/followed'])(
    'is unavailable, and reported once, when %s fails',
    async (route) => {
      const account = await seedTwitchAccount()
      serve(account, { own: {} })
      helix.on(route, () => ({ status: 503, body: {} }))
      await expect(loadRaidFinder(account, NOW)).resolves.toEqual({ status: 'unavailable' })
      expect(reportError).toHaveBeenCalledTimes(1)
    },
  )

  it('is unavailable, not stuck, when Twitch does not answer within 15 seconds', async () => {
    const timeout = AbortSignal.timeout.bind(AbortSignal)
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => timeout(ms === 15_000 ? 1 : ms))
    const account = await seedTwitchAccount()
    serve(account, { own: {} })
    helix.on(
      'GET /streams/followed',
      ({ signal }) =>
        new Promise((_resolve, reject) => {
          signal?.throwIfAborted()
          signal?.addEventListener('abort', () => reject(signal.reason))
        }),
    )
    await expect(loadRaidFinder(account, NOW)).resolves.toEqual({ status: 'unavailable' })
    expect(reportError).toHaveBeenCalledTimes(1)
  })

  it('is unavailable, not signed out, when Twitch cannot check the token', async () => {
    const account = await seedTwitchAccount()
    serve(account, { own: {} })
    helix.failValidation(503)
    await expect(loadRaidFinder(account, NOW)).resolves.toEqual({ status: 'unavailable' })
    expect(reportError).toHaveBeenCalledTimes(1)
  })

  it.each(UNDECIDED_REFRESHES)(
    'is unavailable, not signed out, when a token refresh fails: %s',
    async (how) => {
      shortenRefreshTimeout()
      const account = await seedTwitchAccount({ tokenExpiresAt: new Date(0) })
      serve(account, { own: {} })
      helix.failRefresh(how)
      await expect(loadRaidFinder(account, NOW)).resolves.toEqual({ status: 'unavailable' })
      expect(reportError).toHaveBeenCalledTimes(1)
      await expect(loadRaidAccess(account.creatorId)).resolves.toMatchObject({ status: 'ready' })
    },
  )

  it('does not report a dead refresh token a second time', async () => {
    const account = await seedTwitchAccount({
      tokenExpiresAt: new Date(0),
      refreshToken: undefined,
    })
    serve(account, { own: {} })
    await expect(loadRaidFinder(account, NOW)).resolves.toEqual({ status: 'reauth' })
    // The one report is token-refresh's own.
    expect(reportError).toHaveBeenCalledTimes(1)
  })

  it('asks for a new sign-in when it dies midway through', async () => {
    const account = await seedTwitchAccount({ refreshToken: undefined })
    serve(account, { own: {}, followed: [stream('501')] })
    helix.on('GET /channels', () => ({ status: 401, body: {} }))
    await expect(loadRaidFinder(account, NOW)).resolves.toEqual({ status: 'reauth' })
    expect(reportError).toHaveBeenCalledTimes(1)
  })
  it.each(['a refused read', 'a refused token'])('asks for a new sign-in on %s', async (what) => {
    const account = await seedTwitchAccount()
    serve(account, { own: {} })
    if (what === 'a refused read') {
      helix.on('GET /streams/followed', () => ({ status: 401, body: {} }))
    } else for (const token of ['stored-token', 'refreshed-1']) helix.invalidTokens.add(token)
    await expect(loadRaidFinder(account, NOW)).resolves.toEqual({ status: 'reauth' })
    expect(reportError).toHaveBeenCalledTimes(1)
  })
})
