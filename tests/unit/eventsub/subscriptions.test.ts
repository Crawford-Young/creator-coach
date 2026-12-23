// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Collection, ObjectId } from 'mongodb'

const CALLBACK = 'https://coach.example/api/eventsub/twitch'
const SECRET = 'placeholder-eventsub-secret'

vi.hoisted(() => {
  // A database of its own: the cron check writes to every Twitch account there is.
  process.env.MONGODB_DB = 'creator-coach-test-eventsub-subscriptions'
})
vi.mock('@/lib/report-error', () => ({ reportError: vi.fn() }))
vi.mock('@/lib/eventsub/config', () => ({ getRaidSubscriptionConfig: vi.fn() }))
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: vi.fn(),
}))

import { after } from 'next/server'
import { collections, type PlatformAccountDoc } from '@/db'
import { getRaidSubscriptionConfig } from '@/lib/eventsub/config'
import { checkRaidSubscriptions, subscribeAfterSignIn } from '@/lib/eventsub/subscriptions'
import { logger } from '@/lib/logger'
import { reportError } from '@/lib/report-error'
import { seedTwitchAccount, stubHelix, type HelixStub } from '../../fixtures/helix'

const ROUTE = '/eventsub/subscriptions'
const SIXTY_DAYS_MS = 60 * 86_400_000
const PENDING = 'webhook_callback_verification_pending'
// Computed outside the app: HMAC-SHA256 of 'eventsub-secret-fingerprint' with SECRET, 16 hex digits.
const FINGERPRINT = 'afad3121ab822655'

let helix: HelixStub
let warn: ReturnType<typeof vi.spyOn>
const seeded: ObjectId[] = []

async function seed(overrides: Partial<PlatformAccountDoc> = {}): Promise<PlatformAccountDoc> {
  const account = await seedTwitchAccount({
    externalId: new ObjectId().toHexString(),
    ...overrides,
  })
  seeded.push(account._id)
  return account
}

function listed(
  broadcasterId: string,
  { status = 'enabled', callback = CALLBACK, id = `sub-${broadcasterId}` } = {},
): Record<string, unknown> {
  return {
    id,
    status,
    type: 'channel.raid',
    version: '1',
    condition: { from_broadcaster_user_id: '', to_broadcaster_user_id: broadcasterId },
    transport: { method: 'webhook', callback },
  }
}

function serveList(...items: unknown[]): void {
  helix.on(`GET ${ROUTE}`, () => ({ body: { data: items, pagination: {} } }))
}

function creates(account: PlatformAccountDoc): unknown[] {
  return helix
    .callsTo(`POST ${ROUTE}`)
    .map((call) => call.body as { condition: { to_broadcaster_user_id: string } })
    .filter((body) => body.condition.to_broadcaster_user_id === account.externalId)
}

function deletedIds(): (string | null)[] {
  return helix.callsTo(`DELETE ${ROUTE}`).map((call) => call.query.get('id'))
}

async function stateOf(
  account: PlatformAccountDoc,
): Promise<PlatformAccountDoc['raidSubscription']> {
  return (await collections().platformAccounts.findOne({ _id: account._id }))?.raidSubscription
}

/** An account whose subscription was made with the current secret, as a first cron run leaves it. */
async function seedSubscribed(): Promise<PlatformAccountDoc> {
  const account = await seed()
  const id = `sub-${account.externalId}`
  helix.on(`POST ${ROUTE}`, () => ({ status: 202, body: { data: [{ id, status: 'enabled' }] } }))
  await checkRaidSubscriptions()
  helix.on(`POST ${ROUTE}`, () => ({
    status: 202,
    body: { data: [{ id: 'new-sub', status: PENDING }] },
  }))
  helix.calls.length = 0
  return account
}

/**
 * Twitch as it is for one broadcaster: it holds one subscription and refuses a
 * second. The hooks run once an answer is settled, before the app gets it.
 */
function serveTwitch(
  broadcasterId: string,
  hooks: {
    readonly beforeListAnswer?: () => Promise<void>
    readonly beforeCreateAnswer?: (made: number) => Promise<void>
  } = {},
): { readonly heldId: () => string | undefined } {
  let held: string | undefined
  let made = 0
  helix.on(`GET ${ROUTE}`, async () => {
    const data = held ? [listed(broadcasterId, { id: held })] : []
    await hooks.beforeListAnswer?.()
    return { body: { data, pagination: {} } }
  })
  helix.on(`POST ${ROUTE}`, async () => {
    if (held) return { status: 409, body: {} }
    made += 1
    const id = `made-${made}`
    held = id
    await hooks.beforeCreateAnswer?.(made)
    return { status: 202, body: { data: [{ id, status: PENDING }] } }
  })
  helix.on(`DELETE ${ROUTE}`, ({ query }) => {
    if (query.get('id') !== held) return { status: 404, body: {} }
    held = undefined
    return { status: 204 }
  })
  return { heldId: () => held }
}

/** Runs what a sign-in left for after its response. */
async function runScheduled(): Promise<void> {
  const task = vi.mocked(after).mock.lastCall![0] as () => Promise<void>
  await task()
}

async function signIn({ creatorId }: Pick<PlatformAccountDoc, 'creatorId'>): Promise<void> {
  subscribeAfterSignIn(creatorId)
  await runScheduled()
}

function useSecret(secret: string): void {
  vi.mocked(getRaidSubscriptionConfig).mockReturnValue({ callback: CALLBACK, secret })
}

beforeEach(() => {
  helix = stubHelix()
  warn = vi.spyOn(logger, 'warn')
  warn.mockClear()
  vi.mocked(reportError).mockClear()
  vi.mocked(after).mockReset()
  vi.mocked(getRaidSubscriptionConfig).mockReturnValue({ callback: CALLBACK, secret: SECRET })
  serveList()
  helix.on(`POST ${ROUTE}`, () => ({
    status: 202,
    body: { data: [{ id: 'new-sub', status: PENDING }] },
  }))
  helix.on(`DELETE ${ROUTE}`, () => ({ status: 204 }))
})

afterEach(async () => {
  await collections().platformAccounts.deleteMany({ _id: { $in: seeded.splice(0) } })
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('checkRaidSubscriptions', () => {
  it('does nothing at all when switched off', async () => {
    vi.mocked(getRaidSubscriptionConfig).mockReturnValue(null)
    await seed()
    await expect(checkRaidSubscriptions()).resolves.toEqual([])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('recreates a missing subscription with an app token, and stores its id', async () => {
    const account = await seed()
    await checkRaidSubscriptions()
    expect(creates(account)).toEqual([
      {
        type: 'channel.raid',
        version: '1',
        condition: { to_broadcaster_user_id: account.externalId },
        transport: { method: 'webhook', callback: CALLBACK, secret: SECRET },
      },
    ])
    expect(helix.callsTo(`POST ${ROUTE}`)[0]!.authorization).toMatch(/^Bearer app-/)
    expect(await stateOf(account)).toEqual({
      id: 'new-sub',
      status: PENDING,
      secretFingerprint: FINGERPRINT,
    })
  })

  it.each(['enabled', PENDING])(
    'leaves a subscription that is %s alone, wherever it is in the pages',
    async (status) => {
      const account = await seedSubscribed()
      helix.on(`GET ${ROUTE}`, ({ query }) => ({
        body:
          query.get('after') === 'next'
            ? { data: [listed(account.externalId, { status })], pagination: {} }
            : { data: [], pagination: { cursor: 'next' } },
      }))
      await checkRaidSubscriptions()
      expect(creates(account)).toEqual([])
      expect(deletedIds()).toEqual([])
      expect(await stateOf(account)).toEqual({
        id: `sub-${account.externalId}`,
        status,
        secretFingerprint: FINGERPRINT,
      })
    },
  )

  it('replaces its own dead subscription and never removes any other', async () => {
    const account = await seedSubscribed()
    const dead = { status: 'notification_failures_exceeded' }
    serveList(
      listed(account.externalId, dead),
      listed(account.externalId, { ...dead, id: 'elsewhere', callback: 'https://other.example' }),
      listed('someone-else', dead),
      { ...listed(account.externalId, { ...dead, id: 'no-callback' }), transport: {} },
    )
    await checkRaidSubscriptions()
    expect(deletedIds()).toEqual([`sub-${account.externalId}`])
    expect(creates(account)).toHaveLength(1)
  })

  it('carries on when the dead subscription is already gone', async () => {
    const account = await seed()
    serveList(listed(account.externalId, { status: 'authorization_revoked' }))
    helix.on(`DELETE ${ROUTE}`, () => ({ status: 404, body: {} }))
    await checkRaidSubscriptions()
    expect(creates(account)).toHaveLength(1)
    expect(reportError).not.toHaveBeenCalled()
  })

  it('fails the account when Twitch refuses the removal', async () => {
    const account = await seed()
    serveList(listed(account.externalId, { status: 'user_removed' }))
    helix.on(`DELETE ${ROUTE}`, () => ({ status: 500, body: {} }))
    expect(await checkRaidSubscriptions()).toContainEqual(
      expect.objectContaining({ ok: false, error: 'api_error' }),
    )
    expect(creates(account)).toEqual([])
  })

  it('skips and reports a malformed list item', async () => {
    const account = await seedSubscribed()
    serveList({ id: 7 }, listed(account.externalId))
    await checkRaidSubscriptions()
    expect(creates(account)).toEqual([])
    expect(reportError).toHaveBeenCalledTimes(1)
  })

  it('replaces a live subscription made with another secret, once', async () => {
    const account = await seedSubscribed()
    const before = (await stateOf(account))!
    serveList(listed(account.externalId))
    useSecret('a-different-eventsub-secret')

    await checkRaidSubscriptions()

    expect(deletedIds()).toEqual([`sub-${account.externalId}`])
    expect(creates(account)).toHaveLength(1)
    const stored = (await stateOf(account))!
    expect(stored).toMatchObject({ id: 'new-sub', status: PENDING })
    expect(stored.secretFingerprint).not.toBe(before.secretFingerprint)

    helix.calls.length = 0
    serveList(listed(account.externalId, { id: 'new-sub' }))
    await checkRaidSubscriptions()
    expect(deletedIds()).toEqual([])
    expect(creates(account)).toEqual([])
    expect(await stateOf(account)).toEqual({ ...stored, status: 'enabled' })
  })

  it('replaces a live subscription whose secret is unknown', async () => {
    const account = await seed()
    serveList(listed(account.externalId))
    await checkRaidSubscriptions()
    expect(deletedIds()).toEqual([`sub-${account.externalId}`])
    expect(creates(account)).toHaveLength(1)
  })

  it('replaces a live subscription another deployment made in place of ours', async () => {
    const account = await seedSubscribed()
    serveList(listed(account.externalId, { id: 'not-ours' }))
    await checkRaidSubscriptions()
    expect(deletedIds()).toEqual(['not-ours'])
    expect(creates(account)).toHaveLength(1)
    expect((await stateOf(account))!.id).toBe('new-sub')
  })

  it('on a 409, does not take the subscription that got there first for its own', async () => {
    const account = await seed()
    helix.on(`POST ${ROUTE}`, () => {
      serveList(listed(account.externalId))
      return { status: 409, body: {} }
    })
    expect(await checkRaidSubscriptions()).toEqual([
      { platform: 'twitch', task: 'raid_subscription', ok: true },
    ])
    expect(reportError).not.toHaveBeenCalled()
    expect(warn.mock.calls).toEqual([
      [{ externalId: account.externalId }, 'eventsub: another run or deployment subscribed first'],
    ])
    expect(await stateOf(account)).toBeUndefined()
  })

  it.each(['both read the list first', 'the second runs inside the first one'])(
    'settles after two runs at once, when %s',
    async (order) => {
      const account = await seed()
      const isNested = order === 'the second runs inside the first one'
      const bothListed = Promise.withResolvers<void>()
      let lists = 0
      const twitch = serveTwitch(account.externalId, {
        beforeListAnswer: async () => {
          lists += 1
          if (lists === 2 || isNested) bothListed.resolve()
          await bothListed.promise
        },
        // The first run hears its id only after the second has replaced and stored it.
        beforeCreateAnswer: async (made) => {
          if (isNested && made === 1) await checkRaidSubscriptions()
        },
      })

      await (isNested
        ? checkRaidSubscriptions()
        : Promise.all([checkRaidSubscriptions(), checkRaidSubscriptions()]))
      expect(helix.callsTo(`POST ${ROUTE}`)).toHaveLength(2)
      await checkRaidSubscriptions()
      expect((await stateOf(account))!.id).toBe(twitch.heldId())

      helix.calls.length = 0
      await checkRaidSubscriptions()
      expect(creates(account)).toEqual([])
      expect(deletedIds()).toEqual([])
      expect(reportError).not.toHaveBeenCalled()
    },
  )

  it('does not forget what another run stored while this one read the list', async () => {
    const account = await seed()
    let lists = 0
    const twitch = serveTwitch(account.externalId, {
      beforeListAnswer: async () => {
        lists += 1
        if (lists === 1) await checkRaidSubscriptions()
      },
    })
    await checkRaidSubscriptions()
    expect(twitch.heldId()).toBe('made-1')
    expect((await stateOf(account))!.id).toBe('made-1')
  })

  it('keeps one subscription for creators who share a Twitch id, day after day', async () => {
    const first = await seed()
    const second = await seed({ externalId: first.externalId })
    const twitch = serveTwitch(first.externalId)
    for (let day = 1; day <= 4; day += 1) {
      expect(await checkRaidSubscriptions()).toEqual([
        { platform: 'twitch', task: 'raid_subscription', ok: true },
      ])
      expect(twitch.heldId()).toBe('made-1')
      expect((await stateOf(first))!.id).toBe('made-1')
      expect(await stateOf(second)).toEqual(await stateOf(first))
    }

    // One who joins later takes the same one, at sign-in.
    const third = await seed({ externalId: first.externalId })
    await signIn(third)
    expect(twitch.heldId()).toBe('made-1')
    expect(await stateOf(third)).toEqual(await stateOf(first))

    // So does the one the database lists first.
    await collections().platformAccounts.updateOne(
      { _id: first._id },
      { $unset: { raidSubscription: true } },
    )
    await signIn(first)
    expect(await stateOf(first)).toEqual(await stateOf(second))
    expect(creates(first)).toHaveLength(1)
    expect(deletedIds()).toEqual([])
  })

  it.each(['is gone', 'is dead'])(
    'leaves nothing for sign-in to trust when ours %s and the create fails',
    async (how) => {
      const account = await seedSubscribed()
      if (how === 'is dead') serveList(listed(account.externalId, { status: 'user_removed' }))
      const answerCreate = { status: 202, body: { data: [{ id: 'new-sub', status: PENDING }] } }
      helix.on(`POST ${ROUTE}`, () => ({ status: 500, body: {} }))
      expect((await checkRaidSubscriptions())[0]!.ok).toBe(false)
      expect(await stateOf(account)).toBeUndefined()

      serveList()
      helix.on(`POST ${ROUTE}`, () => answerCreate)
      await signIn(account)
      expect((await stateOf(account))!.id).toBe('new-sub')
    },
  )

  it('forgets the stored state before it asks Twitch to delete', async () => {
    const account = await seedSubscribed()
    serveList(listed(account.externalId, { status: 'user_removed' }))
    helix.on(`DELETE ${ROUTE}`, () => ({ status: 500, body: {} }))
    await checkRaidSubscriptions()
    expect(await stateOf(account)).toBeUndefined()
  })

  it('deletes every one of ours when none can be kept', async () => {
    const account = await seed()
    serveList(
      listed(account.externalId, { status: 'user_removed', id: 'one' }),
      listed(account.externalId, { status: 'authorization_revoked', id: 'two' }),
      listed(account.externalId, { id: 'three' }),
    )
    await checkRaidSubscriptions()
    expect(deletedIds()).toEqual(['one', 'two', 'three'])
  })

  it.each(['none', 'a dead one'])('fails the account on a 409 when %s is listed', async (what) => {
    const account = await seed()
    helix.on(`POST ${ROUTE}`, () => {
      if (what === 'a dead one') serveList(listed(account.externalId, { status: 'user_removed' }))
      return { status: 409, body: {} }
    })
    expect(await checkRaidSubscriptions()).toContainEqual(
      expect.objectContaining({ ok: false, error: 'api_error' }),
    )
    expect(await stateOf(account)).toBeUndefined()
  })

  it('asks for raid subscriptions only, and passes over any other type', async () => {
    const account = await seed()
    serveList({
      ...listed(account.externalId, { status: 'user_removed' }),
      type: 'channel.follow',
    })
    await checkRaidSubscriptions()
    expect(helix.callsTo(`GET ${ROUTE}`)[0]!.query.get('type')).toBe('channel.raid')
    expect(deletedIds()).toEqual([])
    expect(reportError).not.toHaveBeenCalled()
  })

  it('changes nothing when the list never ends', async () => {
    const account = await seed()
    helix.on(`GET ${ROUTE}`, () => ({
      body: {
        data: [listed(account.externalId, { status: 'user_removed' })],
        pagination: { cursor: 'again' },
      },
    }))
    await expect(checkRaidSubscriptions()).resolves.toEqual([
      { platform: 'twitch', task: 'raid_subscription', ok: false, error: 'internal_error' },
    ])
    expect(deletedIds()).toEqual([])
    expect(creates(account)).toEqual([])
    expect(reportError).toHaveBeenCalledTimes(1)
  })

  it('retries a 401 with a new app token', async () => {
    const account = await seedSubscribed()
    let refused = false
    helix.on(`GET ${ROUTE}`, () => {
      if (refused) return { body: { data: [listed(account.externalId)] } }
      refused = true
      return { status: 401, body: {} }
    })
    const rows = await checkRaidSubscriptions()
    expect(rows.every((row) => row.ok)).toBe(true)
    const [first, second] = helix.callsTo(`GET ${ROUTE}`).map((call) => call.authorization)
    expect(second).toMatch(/^Bearer app-/)
    expect(second).not.toBe(first)
  })

  it('puts one time limit on a call, its new app token and its retry', async () => {
    // Past any app token an earlier test left in memory, so the first call needs a new one.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + SIXTY_DAYS_MS })
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    helix.on(`GET ${ROUTE}`, () => ({ status: 401, body: {} }))
    await checkRaidSubscriptions()
    expect(timeout.mock.calls).toEqual([[10_000]])
    const limit = timeout.mock.results[0]!.value as AbortSignal
    timeout.mockRestore()
    const signals = vi.mocked(fetch).mock.calls.map(([, init]) => init?.signal)
    // Token, call, new token, retry.
    expect(signals).toHaveLength(4)
    expect(signals.every((signal) => signal === limit)).toBe(true)
  })

  it('gives up on a second 401', async () => {
    helix.on(`GET ${ROUTE}`, () => ({ status: 401, body: {} }))
    await seed()
    await expect(checkRaidSubscriptions()).resolves.toEqual([
      { platform: 'twitch', task: 'raid_subscription', ok: false, error: 'api_error' },
    ])
    expect(helix.callsTo(`GET ${ROUTE}`)).toHaveLength(2)
    expect(reportError).toHaveBeenCalledTimes(1)
  })

  it('reports one failing account by code and still does the others', async () => {
    const failing = await seed()
    const fine = await seed({ status: 'reauth_required' })
    const gone = await seed({ status: 'disconnected' })
    helix.on(`POST ${ROUTE}`, ({ body }) =>
      JSON.stringify(body).includes(failing.externalId)
        ? { status: 400, body: { message: 'private detail' } }
        : { status: 202, body: { data: [{ id: 'new-sub', status: PENDING }] } },
    )
    const rows = await checkRaidSubscriptions()
    expect(rows.filter((row) => !row.ok)).toEqual([
      { platform: 'twitch', task: 'raid_subscription', ok: false, error: 'api_error' },
    ])
    expect(rows).toContainEqual({ platform: 'twitch', task: 'raid_subscription', ok: true })
    expect(await stateOf(fine)).toEqual({
      id: 'new-sub',
      status: PENDING,
      secretFingerprint: FINGERPRINT,
    })
    expect(creates(gone)).toEqual([])
  })
})

describe('subscribeAfterSignIn', () => {
  it('schedules nothing when switched off', () => {
    vi.mocked(getRaidSubscriptionConfig).mockReturnValue(null)
    subscribeAfterSignIn('creator')
    expect(after).not.toHaveBeenCalled()
  })

  it('creates one after the response for a new account', async () => {
    const account = await seed()
    subscribeAfterSignIn(account.creatorId)
    expect(fetch).not.toHaveBeenCalled()
    await runScheduled()
    expect(creates(account)).toHaveLength(1)
    expect(await stateOf(account)).toEqual({
      id: 'new-sub',
      status: PENDING,
      secretFingerprint: FINGERPRINT,
    })
  })

  it.each(['revoked', PENDING] as const)(
    'checks with Twitch when the state is %s',
    async (status) => {
      const account = await seedSubscribed()
      const raidSubscription = { ...(await stateOf(account))!, status }
      await collections().platformAccounts.updateOne(
        { _id: account._id },
        { $set: { raidSubscription } },
      )
      await signIn(account)
      expect(helix.callsTo(`GET ${ROUTE}`)).toHaveLength(1)
    },
  )

  it('replaces an enabled one made with another secret', async () => {
    const account = await seedSubscribed()
    serveList(listed(account.externalId))
    useSecret('a-different-eventsub-secret')
    await signIn(account)
    expect(deletedIds()).toEqual([`sub-${account.externalId}`])
    expect(creates(account)).toHaveLength(1)
  })

  it('leaves an enabled subscription, or a missing account, alone', async () => {
    const account = await seedSubscribed()
    await signIn(account)
    await signIn({ creatorId: new ObjectId().toHexString() })
    expect(helix.calls).toEqual([])
  })

  it('reports a failure and never rejects', async () => {
    const account = await seed()
    helix.on(`POST ${ROUTE}`, () => ({ status: 500, body: {} }))
    await expect(signIn(account)).resolves.toBeUndefined()
    expect(reportError).toHaveBeenCalledTimes(1)
  })

  it('reports and never rejects when the account cannot be read', async () => {
    const failure = new Error('database gone')
    const findOne = vi.spyOn(Collection.prototype, 'findOne').mockRejectedValueOnce(failure)
    await expect(signIn({ creatorId: 'creator' })).resolves.toBeUndefined()
    findOne.mockRestore()
    expect(vi.mocked(reportError).mock.calls).toEqual([[failure]])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('reports, and never throws, when the work cannot be scheduled', () => {
    const failure = new Error('outside a request')
    vi.mocked(after).mockImplementation(() => {
      throw failure
    })
    expect(() => subscribeAfterSignIn('creator')).not.toThrow()
    expect(vi.mocked(reportError).mock.calls).toEqual([[failure]])
  })

  it('does not break sign-in when the app address cannot be read', () => {
    const error = new TypeError('Invalid URL')
    vi.mocked(getRaidSubscriptionConfig).mockImplementation(() => {
      throw error
    })
    expect(() => subscribeAfterSignIn('creator')).not.toThrow()
    expect(reportError).toHaveBeenCalledWith(error)
  })
})
