// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ObjectId } from 'mongodb'

const CALLBACK = 'https://coach.example/api/eventsub/twitch'
const SECRET = 'placeholder-eventsub-secret'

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
import { reportError } from '@/lib/report-error'
import { seedTwitchAccount, stubHelix, type HelixStub } from '../../fixtures/helix'

const ROUTE = '/eventsub/subscriptions'
const SIXTY_DAYS_MS = 60 * 86_400_000
const PENDING = 'webhook_callback_verification_pending'
const FINGERPRINT = expect.stringMatching(/^[0-9a-f]{16}$/) as string

let helix: HelixStub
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

function useSecret(secret: string): void {
  vi.mocked(getRaidSubscriptionConfig).mockReturnValue({ callback: CALLBACK, secret })
}

beforeEach(() => {
  helix = stubHelix()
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
    const account = await seed()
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
    expect(stored).toEqual({ id: 'new-sub', status: PENDING, secretFingerprint: FINGERPRINT })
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

  it('on a 409, lists again and stores the subscription that got there first', async () => {
    const account = await seed()
    helix.on(`POST ${ROUTE}`, ({ body }) => {
      // Parallel suites' accounts share this database.
      if (!JSON.stringify(body).includes(account.externalId)) {
        return { status: 202, body: { data: [{ id: 'other', status: PENDING }] } }
      }
      serveList(listed(account.externalId))
      return { status: 409, body: {} }
    })
    await checkRaidSubscriptions()
    expect(reportError).not.toHaveBeenCalled()
    expect(await stateOf(account)).toEqual({
      id: `sub-${account.externalId}`,
      status: 'enabled',
      secretFingerprint: FINGERPRINT,
    })
  })

  it('fails the account on a 409 when no live subscription turns up', async () => {
    const account = await seed()
    helix.on(`POST ${ROUTE}`, () => ({ status: 409, body: {} }))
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
  async function runScheduled(): Promise<void> {
    const task = vi.mocked(after).mock.calls[0]![0] as () => Promise<void>
    await task()
  }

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
      subscribeAfterSignIn(account.creatorId)
      await runScheduled()
      expect(helix.callsTo(`GET ${ROUTE}`)).toHaveLength(1)
    },
  )

  it('replaces an enabled one made with another secret', async () => {
    const account = await seedSubscribed()
    serveList(listed(account.externalId))
    useSecret('a-different-eventsub-secret')
    subscribeAfterSignIn(account.creatorId)
    await runScheduled()
    expect(deletedIds()).toEqual([`sub-${account.externalId}`])
    expect(creates(account)).toHaveLength(1)
  })

  it('leaves an enabled subscription, or a missing account, alone', async () => {
    const account = await seedSubscribed()
    subscribeAfterSignIn(account.creatorId)
    await runScheduled()
    vi.mocked(after).mockReset()
    subscribeAfterSignIn(new ObjectId().toHexString())
    await runScheduled()
    expect(helix.calls).toEqual([])
  })

  it('reports a failure and never rejects', async () => {
    const account = await seed()
    helix.on(`POST ${ROUTE}`, () => ({ status: 500, body: {} }))
    subscribeAfterSignIn(account.creatorId)
    await expect(runScheduled()).resolves.toBeUndefined()
    expect(reportError).toHaveBeenCalledTimes(1)
  })

  it('reports, and never throws, when the work cannot be scheduled', () => {
    const failure = new Error('outside a request')
    vi.mocked(after).mockImplementation(() => {
      throw failure
    })
    expect(() => subscribeAfterSignIn('creator')).not.toThrow()
    expect(vi.mocked(reportError).mock.calls).toEqual([[failure]])
  })
})
