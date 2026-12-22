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

beforeEach(() => {
  helix = stubHelix()
  vi.mocked(reportError).mockClear()
  vi.mocked(after).mockReset()
  vi.mocked(getRaidSubscriptionConfig).mockReturnValue({ callback: CALLBACK, secret: SECRET })
  serveList()
  helix.on(`POST ${ROUTE}`, () => ({ status: 202, body: { data: [{ id: 'new-sub' }] } }))
  helix.on(`DELETE ${ROUTE}`, () => ({ status: 204 }))
})

afterEach(async () => {
  await collections().platformAccounts.deleteMany({ _id: { $in: seeded.splice(0) } })
  vi.unstubAllGlobals()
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
    expect(await stateOf(account)).toEqual({ id: 'new-sub', status: 'active' })
  })

  it.each(['enabled', 'webhook_callback_verification_pending'])(
    'leaves a subscription that is %s alone, wherever it is in the pages',
    async (status) => {
      const account = await seed()
      helix.on(`GET ${ROUTE}`, ({ query }) => ({
        body:
          query.get('after') === 'next'
            ? { data: [listed(account.externalId, { status })], pagination: {} }
            : { data: [], pagination: { cursor: 'next' } },
      }))
      await checkRaidSubscriptions()
      expect(creates(account)).toEqual([])
      expect(deletedIds()).toEqual([])
      expect(await stateOf(account)).toEqual({ id: `sub-${account.externalId}`, status: 'active' })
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
    const account = await seed()
    serveList({ id: 7 }, listed(account.externalId))
    await checkRaidSubscriptions()
    expect(creates(account)).toEqual([])
    expect(reportError).toHaveBeenCalledTimes(1)
  })

  it('reads a 409 as already subscribed', async () => {
    const account = await seed()
    helix.on(`POST ${ROUTE}`, () => ({ status: 409, body: {} }))
    await checkRaidSubscriptions()
    expect(reportError).not.toHaveBeenCalled()
    expect(await stateOf(account)).toBeUndefined()
  })

  it('gets one new app token on a 401, and gives up on a second', async () => {
    helix.on(`GET ${ROUTE}`, () => ({ status: 401, body: {} }))
    await seed()
    const before = helix.appTokens()
    await expect(checkRaidSubscriptions()).resolves.toEqual([
      { platform: 'twitch', task: 'raid_subscription', ok: false, error: 'api_error' },
    ])
    expect(helix.callsTo(`GET ${ROUTE}`)).toHaveLength(2)
    expect(helix.appTokens() - before).toBeLessThanOrEqual(2)
    expect(reportError).toHaveBeenCalledTimes(1)
  })

  it('reports one failing account by code and still does the others', async () => {
    const failing = await seed()
    const fine = await seed({ status: 'reauth_required' })
    const gone = await seed({ status: 'disconnected' })
    helix.on(`POST ${ROUTE}`, ({ body }) =>
      JSON.stringify(body).includes(failing.externalId)
        ? { status: 400, body: { message: 'private detail' } }
        : { status: 202, body: { data: [{ id: 'new-sub' }] } },
    )
    const rows = await checkRaidSubscriptions()
    expect(rows.filter((row) => !row.ok)).toEqual([
      { platform: 'twitch', task: 'raid_subscription', ok: false, error: 'api_error' },
    ])
    expect(rows).toContainEqual({ platform: 'twitch', task: 'raid_subscription', ok: true })
    expect(await stateOf(fine)).toEqual({ id: 'new-sub', status: 'active' })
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

  it.each([undefined, { id: 'old', status: 'revoked' as const }])(
    'creates one after the response when the stored state is %o',
    async (raidSubscription) => {
      const account = await seed({ raidSubscription })
      subscribeAfterSignIn(account.creatorId)
      expect(fetch).not.toHaveBeenCalled()
      await runScheduled()
      expect(creates(account)).toHaveLength(1)
      expect(await stateOf(account)).toEqual({ id: 'new-sub', status: 'active' })
    },
  )

  it('leaves an active subscription, or a missing account, alone', async () => {
    const account = await seed({ raidSubscription: { id: 'x', status: 'active' } })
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
