// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { Collection, ObjectId } from 'mongodb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/report-error', () => ({ reportError: vi.fn() }))

import { collections, type PlatformAccountDoc, type RaidLogDoc } from '@/db'
import { __setSleepForTesting } from '@/lib/connectors/twitch'
import { loadRaidAccess } from '@/lib/raids/access'
import {
  cancelRaidFor,
  excludeChannelFor,
  suggestChannelAgainFor,
  startRaidFor,
} from '@/lib/raids/commands'
import { RAID_ERROR_MESSAGE } from '@/lib/raids/messages'
import { reportError } from '@/lib/report-error'
import {
  helixStream,
  seedTwitchAccount,
  shortenRefreshTimeout,
  stubHelix,
  UNDECIDED_REFRESHES,
  type HelixStub,
} from '../../fixtures/helix'

const TARGET = '501'
const OWN_VIEWERS = 33
const SECOND_MS = 1000
const OK = { ok: true }
const QUEUED = { ok: true, startedAt: expect.any(String) }

let helix: HelixStub

beforeEach(() => {
  helix = stubHelix()
  __setSleepForTesting(async () => undefined)
  vi.mocked(reportError).mockClear()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function failure(code: string): object {
  return { ok: false, code }
}

/** Both channels live unless a test names who is. */
function streamsLive(account: PlatformAccountDoc, live = [account.externalId, TARGET]): void {
  helix.on('GET /streams', ({ query }) => ({
    body: {
      data: query
        .getAll('user_id')
        .filter((id) => live.includes(id))
        .map((id) => helixStream({ user_id: id, viewer_count: id === TARGET ? 20 : OWN_VIEWERS })),
    },
  }))
}

async function seedReady(): Promise<PlatformAccountDoc> {
  const account = await seedTwitchAccount()
  streamsLive(account)
  helix.on('POST /raids', () => ({ body: { data: [] } }))
  helix.on('DELETE /raids', () => ({ status: 204 }))
  return account
}

async function seedRaid(
  account: PlatformAccountDoc,
  ageSec: number,
  overrides: Partial<RaidLogDoc> = {},
): Promise<RaidLogDoc> {
  const doc: RaidLogDoc = {
    _id: new ObjectId(),
    creatorId: account.creatorId,
    toBroadcasterId: TARGET,
    toLogin: 'friendly',
    viewersAtStart: OWN_VIEWERS,
    startedAt: new Date(Date.now() - ageSec * SECOND_MS),
    ...overrides,
  }
  await collections().raidLog.insertOne(doc)
  return doc
}

const raidRows = (account: PlatformAccountDoc): Promise<RaidLogDoc[]> =>
  collections().raidLog.find({ creatorId: account.creatorId }).sort({ startedAt: 1 }).toArray()

async function claimOf(account: PlatformAccountDoc): Promise<Date | undefined> {
  const doc = await collections().platformAccounts.findOne({ _id: account._id })
  return doc!.raidClaimedAt
}

/** Makes one collection method reject, leaving every other collection alone. */
function failOn(collection: string, method: 'findOne' | 'insertOne' | 'updateOne', nth = 1): void {
  const original = Collection.prototype[method] as (...args: unknown[]) => Promise<unknown>
  let seen = 0
  vi.spyOn(Collection.prototype, method).mockImplementation(async function (
    this: Collection,
    ...args: unknown[]
  ) {
    if (this.collectionName === collection) {
      seen += 1
      if (seen === nth) throw new Error('mongo is down')
    }
    return original.apply(this, args) as never
  } as never)
}

describe('startRaidFor', () => {
  it('queues the raid, logs it with your viewers, and releases the claim', async () => {
    const account = await seedReady()

    await expect(startRaidFor(account.creatorId, TARGET)).resolves.toEqual(QUEUED)

    const [call] = helix.callsTo('POST /raids')
    expect(call!.query.get('from_broadcaster_id')).toBe(account.externalId)
    expect(call!.query.get('to_broadcaster_id')).toBe(TARGET)
    const rows = await raidRows(account)
    expect(rows).toEqual([
      {
        _id: expect.any(ObjectId),
        creatorId: account.creatorId,
        toBroadcasterId: TARGET,
        toLogin: 'friendly',
        viewersAtStart: OWN_VIEWERS,
        startedAt: expect.any(Date),
      },
    ])
    expect(await claimOf(account)).toBeUndefined()
  })

  it('passes an access problem through and asks Twitch nothing', async () => {
    const noScopes = await seedTwitchAccount({ scopes: ['openid'] })
    const expired = await seedTwitchAccount({ status: 'reauth_required' })
    await expect(startRaidFor(randomUUID(), TARGET)).resolves.toEqual(failure('no_twitch'))
    await expect(startRaidFor(noScopes.creatorId, TARGET)).resolves.toEqual(
      failure('missing_scopes'),
    )
    await expect(startRaidFor(expired.creatorId, TARGET)).resolves.toEqual(failure('reauth'))
    expect(helix.calls).toEqual([])
  })

  it('refuses to raid yourself', async () => {
    const account = await seedReady()
    await expect(startRaidFor(account.creatorId, account.externalId)).resolves.toEqual(
      failure('self'),
    )
    expect(helix.calls).toEqual([])
  })

  it.each([
    ['offline', 'you are not live', [TARGET]],
    ['target_offline', 'the target has gone offline', ['me']],
  ])('is %s when %s, and spends no raid request', async (code, _label, live) => {
    const account = await seedReady()
    streamsLive(
      account,
      live.map((id) => (id === 'me' ? account.externalId : id)),
    )
    await expect(startRaidFor(account.creatorId, TARGET)).resolves.toEqual(failure(code))
    expect(helix.callsTo('POST /raids')).toEqual([])
    expect(await claimOf(account)).toBeUndefined()
  })

  it('answers a double click with in_progress and sends one raid', async () => {
    const account = await seedReady()
    let finish = (): void => undefined
    const reachedTwitch = new Promise<void>((reached) => {
      helix.on('POST /raids', async () => {
        reached()
        await new Promise<void>((resolve) => (finish = resolve))
        return { body: { data: [] } }
      })
    })

    const first = startRaidFor(account.creatorId, TARGET)
    await reachedTwitch
    await expect(startRaidFor(account.creatorId, TARGET)).resolves.toEqual(failure('in_progress'))
    finish()

    await expect(first).resolves.toEqual(QUEUED)
    expect(helix.callsTo('POST /raids')).toHaveLength(1)
    expect(await raidRows(account)).toHaveLength(1)
  })

  it('respects a claim inside its 15 second lease, and takes over one past it', async () => {
    const account = await seedReady()
    const setClaim = (ageSec: number): Promise<unknown> =>
      collections().platformAccounts.updateOne(
        { _id: account._id },
        { $set: { raidClaimedAt: new Date(Date.now() - ageSec * SECOND_MS) } },
      )

    await setClaim(10)
    await expect(startRaidFor(account.creatorId, TARGET)).resolves.toEqual(failure('in_progress'))
    expect(await claimOf(account)).toBeInstanceOf(Date)

    await setClaim(16)
    await expect(startRaidFor(account.creatorId, TARGET)).resolves.toEqual(QUEUED)
  })

  it('leaves a claim that another request took over', async () => {
    const account = await seedReady()
    const takenOver = new Date(Date.now() + SECOND_MS)
    helix.on('POST /raids', async () => {
      await collections().platformAccounts.updateOne(
        { _id: account._id },
        { $set: { raidClaimedAt: takenOver } },
      )
      return { body: { data: [] } }
    })
    await startRaidFor(account.creatorId, TARGET)
    expect(await claimOf(account)).toEqual(takenOver)
  })

  it.each([
    [400, 'refused'],
    [409, 'already_raiding'],
    [429, 'rate_limited'],
  ])('a %i is %s: one request, no log row, nothing reported', async (status, code) => {
    const account = await seedReady()
    helix.on('POST /raids', () => ({ status, body: {} }))
    await expect(startRaidFor(account.creatorId, TARGET)).resolves.toEqual(failure(code))
    expect(helix.callsTo('POST /raids')).toHaveLength(1)
    expect(await raidRows(account)).toEqual([])
    expect(await claimOf(account)).toBeUndefined()
    expect(reportError).not.toHaveBeenCalled()
  })

  it.each([
    [401, 'reauth'],
    [500, 'failed'],
  ])('a %i is %s and is reported', async (status, code) => {
    const account = await seedReady()
    helix.on('POST /raids', () => ({ status, body: {} }))
    await expect(startRaidFor(account.creatorId, TARGET)).resolves.toEqual(failure(code))
    expect(reportError).toHaveBeenCalledTimes(1)
  })

  it('a network failure is failed, reported, and releases the claim', async () => {
    const account = await seedReady()
    helix.on('POST /raids', () => new Error('socket hang up'))
    await expect(startRaidFor(account.creatorId, TARGET)).resolves.toEqual(failure('failed'))
    expect(reportError).toHaveBeenCalledTimes(1)
    expect(await claimOf(account)).toBeUndefined()
  })

  it.each([
    [400, 'not_sent'],
    [401, 'reauth'],
    [429, 'read_limited'],
    [500, 'not_sent'],
  ])('a %i from the live check is %s, not a verdict on the target', async (status, code) => {
    const account = await seedReady()
    helix.on('GET /streams', () => ({ status, body: {} }))
    await expect(startRaidFor(account.creatorId, TARGET)).resolves.toEqual(failure(code))
    expect(helix.callsTo('POST /raids')).toEqual([])
  })

  it('a dead refresh token is reauth, reported once by the refresh itself', async () => {
    const account = await seedTwitchAccount({
      tokenExpiresAt: new Date(0),
      refreshToken: undefined,
    })
    await expect(startRaidFor(account.creatorId, TARGET)).resolves.toEqual(failure('reauth'))
    expect(reportError).toHaveBeenCalledTimes(1)
  })

  describe('409, already raiding', () => {
    beforeEach(() => helix.on('POST /raids', () => ({ status: 409, body: {} })))

    async function startOn409(seed: (account: PlatformAccountDoc) => Promise<unknown>) {
      const account = await seedTwitchAccount()
      streamsLive(account)
      await seed(account)
      const before = await raidRows(account)
      const result = await startRaidFor(account.creatorId, TARGET)
      expect(await raidRows(account)).toEqual(before)
      return result
    }

    it('is ok when this channel is the raid you just queued', async () => {
      let startedAt: Date | undefined
      const result = await startOn409(async (account) => {
        startedAt = (await seedRaid(account, 60)).startedAt
      })
      expect(result).toEqual({ ok: true, startedAt: startedAt!.toISOString() })
    })

    it.each([
      ['it was canceled', 60, { canceledAt: new Date() }],
      ['it is over 2 minutes old', 121, {}],
      ['it went to another channel', 60, { toBroadcasterId: '999' }],
      ['it belongs to another creator', 60, { creatorId: 'someone-else' }],
    ])('stays already_raiding when %s', async (_label, ageSec, overrides) => {
      await expect(startOn409((account) => seedRaid(account, ageSec, overrides))).resolves.toEqual(
        failure('already_raiding'),
      )
    })

    it('is failed, reported, and frees the claim when the raid log cannot be read', async () => {
      const account = await seedTwitchAccount()
      streamsLive(account)
      failOn('raidLog', 'findOne')
      await expect(startRaidFor(account.creatorId, TARGET)).resolves.toEqual(failure('failed'))
      expect(helix.callsTo('POST /raids')).toHaveLength(1)
      expect(await claimOf(account)).toBeUndefined()
      expect(reportError).toHaveBeenCalledTimes(1)
    })
  })

  it('is still ok when the log row cannot be written: Twitch has queued the raid', async () => {
    const account = await seedReady()
    failOn('raidLog', 'insertOne')
    await expect(startRaidFor(account.creatorId, TARGET)).resolves.toEqual(QUEUED)
    expect(reportError).toHaveBeenCalledTimes(1)
    expect(await claimOf(account)).toBeUndefined()
  })

  it('is still ok when the claim cannot be released: it lapses', async () => {
    const account = await seedReady()
    failOn('platformAccounts', 'updateOne', 2)
    await expect(startRaidFor(account.creatorId, TARGET)).resolves.toEqual(QUEUED)
    expect(reportError).toHaveBeenCalledTimes(1)
    expect(await claimOf(account)).toBeInstanceOf(Date)
  })
})

describe('cancelRaidFor', () => {
  it('cancels on Twitch, then marks only the latest recent raid', async () => {
    const account = await seedReady()
    await seedRaid(account, 100, { toBroadcasterId: '1' })
    await seedRaid(account, 30, { toBroadcasterId: '2' })

    await expect(cancelRaidFor(account.creatorId)).resolves.toEqual(OK)

    expect(helix.callsTo('DELETE /raids')[0]!.query.get('broadcaster_id')).toBe(account.externalId)
    const [older, latest] = await raidRows(account)
    expect(older!.canceledAt).toBeUndefined()
    expect(latest!.canceledAt).toBeInstanceOf(Date)
  })

  it('leaves a raid over 2 minutes old alone: that one has already fired', async () => {
    const account = await seedReady()
    await seedRaid(account, 121)
    await expect(cancelRaidFor(account.creatorId)).resolves.toEqual(OK)
    expect((await raidRows(account))[0]!.canceledAt).toBeUndefined()
  })

  it('is no_twitch without an account', async () => {
    await expect(cancelRaidFor(randomUUID())).resolves.toEqual(failure('no_twitch'))
  })

  it('a 404 is no_pending_raid, and does not mark the raid that fired', async () => {
    const account = await seedReady()
    await seedRaid(account, 100)
    helix.on('DELETE /raids', () => ({ status: 404, body: {} }))
    await expect(cancelRaidFor(account.creatorId)).resolves.toEqual(failure('no_pending_raid'))
    expect((await raidRows(account))[0]!.canceledAt).toBeUndefined()
    expect(reportError).not.toHaveBeenCalled()
  })

  it('a 404 from the token check is not about the raid, even right after a cancel', async () => {
    const account = await seedReady()
    await seedRaid(account, 125, { canceledAt: new Date(Date.now() - SECOND_MS) })
    helix.failValidation(404)
    await expect(cancelRaidFor(account.creatorId)).resolves.toEqual(failure('failed'))
    expect(helix.callsTo('DELETE /raids')).toHaveLength(0)
    expect(reportError).toHaveBeenCalledOnce()
  })

  it('a 409 from the token check does not say a raid is pending', async () => {
    const account = await seedReady()
    await seedRaid(account, 10)
    helix.failValidation(409)
    await expect(startRaidFor(account.creatorId, TARGET)).resolves.toEqual(failure('not_sent'))
    expect(helix.callsTo('POST /raids')).toHaveLength(0)
  })

  it('a 404 right after a cancel is ok: a second click on Cancel', async () => {
    const account = await seedReady()
    await seedRaid(account, 125, { canceledAt: new Date(Date.now() - SECOND_MS) })
    helix.on('DELETE /raids', () => ({ status: 404, body: {} }))
    await expect(cancelRaidFor(account.creatorId)).resolves.toEqual(OK)
  })

  it.each([
    ['the cancel is old', [[300, 200]]],
    [
      'a later raid was started since',
      [
        [60, 40],
        [20, undefined],
      ],
    ],
  ])('a 404 is still no_pending_raid when %s', async (_label, raids) => {
    const account = await seedReady()
    for (const [ageSec, canceledAgo] of raids) {
      await seedRaid(
        account,
        ageSec!,
        canceledAgo === undefined
          ? {}
          : { canceledAt: new Date(Date.now() - canceledAgo * SECOND_MS) },
      )
    }
    helix.on('DELETE /raids', () => ({ status: 404, body: {} }))
    await expect(cancelRaidFor(account.creatorId)).resolves.toEqual(failure('no_pending_raid'))
  })

  it.each([
    [429, 'rate_limited', 0],
    [500, 'failed', 1],
  ])('a %i is %s after one request', async (status, code, reports) => {
    const account = await seedReady()
    helix.on('DELETE /raids', () => ({ status, body: {} }))
    await expect(cancelRaidFor(account.creatorId)).resolves.toEqual(failure(code))
    expect(helix.callsTo('DELETE /raids')).toHaveLength(1)
    expect(reportError).toHaveBeenCalledTimes(reports)
  })

  it('is still ok when the log row cannot be marked: Twitch has canceled the raid', async () => {
    const account = await seedReady()
    await seedRaid(account, 30)
    vi.spyOn(Collection.prototype, 'findOneAndUpdate').mockRejectedValueOnce(new Error('down'))
    await expect(cancelRaidFor(account.creatorId)).resolves.toEqual(OK)
    expect(reportError).toHaveBeenCalledTimes(1)
  })
})

describe('excludeChannelFor', () => {
  const exclusions = (creatorId: string): Promise<{ broadcasterId: string; createdAt: Date }[]> =>
    collections().raidExclusions.find({ creatorId }).toArray()

  it('stores one row per channel, keeping the first date on a repeat', async () => {
    const creatorId = randomUUID()
    await expect(excludeChannelFor(creatorId, TARGET)).resolves.toEqual(OK)
    const [first] = await exclusions(creatorId)
    await expect(excludeChannelFor(creatorId, TARGET)).resolves.toEqual(OK)
    expect(await exclusions(creatorId)).toEqual([first])
    expect(first).toMatchObject({ broadcasterId: TARGET, createdAt: expect.any(Date) })
  })

  it('settles concurrent calls on one row', async () => {
    const creatorId = randomUUID()
    const results = await Promise.all(
      Array.from({ length: 8 }, () => excludeChannelFor(creatorId, TARGET)),
    )
    expect(results).toEqual(Array.from({ length: 8 }, () => OK))
    expect(await exclusions(creatorId)).toHaveLength(1)
  })
})

describe('suggestChannelAgainFor', () => {
  const excluded = async (creatorId: string): Promise<string[]> => {
    const rows = await collections().raidExclusions.find({ creatorId }).toArray()
    return rows.map((row) => row.broadcasterId).sort()
  }

  it("removes this creator's row for this channel and no other", async () => {
    const [creatorId, otherId] = [randomUUID(), randomUUID()]
    await excludeChannelFor(creatorId, TARGET)
    await excludeChannelFor(creatorId, '999')
    await excludeChannelFor(otherId, TARGET)

    await expect(suggestChannelAgainFor(creatorId, TARGET)).resolves.toEqual(OK)

    expect(await excluded(creatorId)).toEqual(['999'])
    expect(await excluded(otherId)).toEqual([TARGET])
  })

  it('removes an older row that stands under another _id, beside the new one or alone', async () => {
    const creatorId = randomUUID()
    const older = { _id: new ObjectId() as unknown as string, creatorId, broadcasterId: '998' }
    await collections().raidExclusions.insertOne({ ...older, createdAt: new Date() })

    await expect(suggestChannelAgainFor(creatorId, '998')).resolves.toEqual(OK)

    expect(await excluded(creatorId)).toEqual([])
  })

  it('is done when the row is already gone', async () => {
    await expect(suggestChannelAgainFor(randomUUID(), TARGET)).resolves.toEqual(OK)
  })
})

describe('what a failed read says', () => {
  const REFUSED = { status: 401, body: {} }

  it('a rate limited read does not quote the raid limit', async () => {
    const account = await seedReady()
    helix.on('GET /streams', () => ({ status: 429, body: {} }))
    await expect(startRaidFor(account.creatorId, TARGET)).resolves.toEqual(failure('read_limited'))
    expect(RAID_ERROR_MESSAGE.read_limited).not.toContain('10')
    expect(helix.callsTo('POST /raids')).toHaveLength(0)
  })

  it('does not wait out a rate limit that would outlast the claim', async () => {
    const sleep = vi.fn(async () => undefined)
    __setSleepForTesting(sleep)
    const account = await seedReady()
    helix.on('GET /streams', () => ({
      status: 429,
      body: {},
      headers: { 'Ratelimit-Reset': String(Date.now() / SECOND_MS + 30) },
    }))
    await expect(startRaidFor(account.creatorId, TARGET)).resolves.toEqual(failure('read_limited'))
    expect(sleep).not.toHaveBeenCalled()
  })

  it('bounds the requests of a start and of a cancel below the claim lease', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    const account = await seedReady()
    await startRaidFor(account.creatorId, TARGET)
    await cancelRaidFor(account.creatorId)
    expect(timeout.mock.calls).toEqual([[10_000], [10_000]])
    expect(helix.calls.every((call) => call.signal !== null)).toBe(true)
  })

  it('asks for a new sign-in when Twitch refuses every token', async () => {
    const account = await seedReady()
    for (const token of ['stored-token', 'refreshed-1']) helix.invalidTokens.add(token)
    await expect(cancelRaidFor(account.creatorId)).resolves.toEqual(failure('reauth'))
    expect(reportError).toHaveBeenCalledTimes(1)
  })

  it('does not ask for a new sign-in when Twitch cannot check the token', async () => {
    const account = await seedReady()
    helix.failValidation(503)
    await expect(cancelRaidFor(account.creatorId)).resolves.toEqual(failure('failed'))
    expect(helix.refreshes()).toBe(0)
  })

  describe.each(UNDECIDED_REFRESHES)('when a token refresh fails: %s', (how) => {
    async function seedExpired(): Promise<PlatformAccountDoc> {
      shortenRefreshTimeout()
      const account = await seedReady()
      helix.failRefresh(how)
      const expired = { tokenExpiresAt: new Date(0) }
      await collections().platformAccounts.updateOne({ _id: account._id }, { $set: expired })
      return account
    }

    it('a start says nothing was sent, frees the claim and keeps the sign-in', async () => {
      const account = await seedExpired()
      await expect(startRaidFor(account.creatorId, TARGET)).resolves.toEqual(failure('not_sent'))
      expect(helix.calls).toEqual([])
      expect(reportError).toHaveBeenCalledTimes(1)
      const stored = await collections().platformAccounts.findOne({ _id: account._id })
      expect(stored).toEqual({ ...account, tokenExpiresAt: new Date(0) })
    })

    it('a cancel fails without marking the raid canceled or the sign-in dead', async () => {
      const account = await seedExpired()
      await seedRaid(account, 30)
      await expect(cancelRaidFor(account.creatorId)).resolves.toEqual(failure('failed'))
      expect(helix.calls).toEqual([])
      expect(reportError).toHaveBeenCalledTimes(1)
      expect((await raidRows(account))[0]!.canceledAt).toBeUndefined()
      await expect(loadRaidAccess(account.creatorId)).resolves.toMatchObject({ status: 'ready' })
    })
  })

  it('asks for a new sign-in when a read is refused after a refresh', async () => {
    const account = await seedReady()
    helix.on('GET /streams', () => REFUSED)
    await expect(startRaidFor(account.creatorId, TARGET)).resolves.toEqual(failure('reauth'))
  })
})
