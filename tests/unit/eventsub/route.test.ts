// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Collection, MongoServerError, ObjectId } from 'mongodb'

vi.hoisted(() => {
  process.env.EVENTSUB_SECRET = 'placeholder-eventsub-secret'
})
vi.mock('@/lib/report-error', () => ({ reportError: vi.fn() }))

import { POST } from '@/app/api/eventsub/twitch/route'
import { collections, type IncomingRaidDoc, type PlatformAccountDoc } from '@/db'
import { MAX_BODY_BYTES } from '@/lib/eventsub/verify'
import { logger } from '@/lib/logger'
import { reportError } from '@/lib/report-error'
import { raidBody, signMessage, type SignedMessage } from '../../fixtures/eventsub'
import { seedTwitchAccount } from '../../fixtures/helix'

const MINUTE_MS = 60_000
const SECOND_MS = 1000

function post({ body, headers }: SignedMessage): Promise<Response> {
  const request = new Request('https://coach.example/api/eventsub/twitch', {
    method: 'POST',
    headers,
    body,
  })
  return POST(request)
}

function raidsFor(account: PlatformAccountDoc): Promise<IncomingRaidDoc[]> {
  return collections().incomingRaids.find({ creatorId: account.creatorId }).toArray()
}

function reported(): string {
  return vi
    .mocked(reportError)
    .mock.calls.map(([error]) => `${String(error)} ${JSON.stringify(error)}`)
    .join('\n')
}

let account: PlatformAccountDoc
let warn: ReturnType<typeof vi.spyOn>

beforeEach(async () => {
  vi.restoreAllMocks()
  vi.mocked(reportError).mockClear()
  warn = vi.spyOn(logger, 'warn')
  // The fixture's numeric ids repeat across parallel files; the handler looks up by this id.
  account = await seedTwitchAccount({ externalId: new ObjectId().toHexString() })
})

describe('POST /api/eventsub/twitch: rejections write nothing', () => {
  it('403 for a tampered body', async () => {
    const message = signMessage(raidBody(account.externalId))
    const response = await post({
      ...message,
      body: raidBody(account.externalId, { viewers: 999 }),
    })
    expect(response.status).toBe(403)
    expect(await raidsFor(account)).toEqual([])
  })

  it('403 for a wrong secret, logged as a fixed warning only', async () => {
    const message = signMessage(raidBody(account.externalId), { secret: 'some-other-secret' })
    expect((await post(message)).status).toBe(403)
    expect(await raidsFor(account)).toEqual([])
    expect(warn.mock.calls).toEqual([['eventsub: signature mismatch']])
    expect(reportError).not.toHaveBeenCalled()
  })

  it('403 for a signature of another length', async () => {
    const message = signMessage(raidBody(account.externalId))
    const headers = { ...message.headers, 'Twitch-Eventsub-Message-Signature': 'sha256=abc' }
    expect((await post({ ...message, headers })).status).toBe(403)
    expect(await raidsFor(account)).toEqual([])
  })

  it.each(['Id', 'Timestamp', 'Signature', 'Type'])('403 without the %s header', async (name) => {
    const message = signMessage(raidBody(account.externalId))
    const headers = { ...message.headers }
    delete headers[`Twitch-Eventsub-Message-${name}`]
    expect((await post({ ...message, headers })).status).toBe(403)
    expect(await raidsFor(account)).toEqual([])
  })

  it.each([
    ['stale', new Date(Date.now() - 10 * MINUTE_MS - SECOND_MS).toISOString()],
    ['future', new Date(Date.now() + 11 * MINUTE_MS).toISOString()],
    ['unreadable', 'yesterday'],
  ])('403 for a %s timestamp, even when signed', async (_label, timestamp) => {
    const message = signMessage(raidBody(account.externalId), { timestamp })
    expect((await post(message)).status).toBe(403)
    expect(await raidsFor(account)).toEqual([])
  })

  it.each([-1, 1])('accepts a timestamp just inside ten minutes (%i)', async (side) => {
    const timestamp = new Date(Date.now() + side * (10 * MINUTE_MS - 5 * SECOND_MS)).toISOString()
    expect((await post(signMessage(raidBody(account.externalId), { timestamp }))).status).toBe(204)
  })

  it.each([
    [MAX_BODY_BYTES, 204],
    [MAX_BODY_BYTES + 1, 413],
  ])('a signed body of %i bytes answers %i', async (bytes, status) => {
    const message = signMessage(raidBody(account.externalId).padEnd(bytes, ' '))
    expect((await post(message)).status).toBe(status)
  })

  it('400 when the sender goes away mid-body, and nothing is thrown or reported', async () => {
    const body = new ReadableStream({
      pull: (controller) => controller.error(new Error('client went away')),
    })
    const init = { method: 'POST', headers: signMessage('').headers, body, duplex: 'half' }
    const response = await POST(new Request('https://coach.example/x', init))
    expect(response.status).toBe(400)
    expect(reportError).not.toHaveBeenCalled()
  })

  it('403 for no body at all', async () => {
    const { headers } = signMessage(raidBody(account.externalId))
    const request = new Request('https://coach.example/x', { method: 'POST', headers })
    expect((await POST(request)).status).toBe(403)
  })

  it('413 for an oversized body, without reading all of it', async () => {
    const chunk = new Uint8Array(MAX_BODY_BYTES)
    let pulls = 0
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1
        controller.enqueue(chunk)
      },
    })
    const init = { method: 'POST', headers: signMessage('').headers, body, duplex: 'half' }
    const response = await POST(new Request('https://coach.example/x', init))
    expect(response.status).toBe(413)
    expect(pulls).toBeLessThan(5)
  })

  it.each([
    ['malformed JSON', '{"private-text'],
    ['an event with no raid in it', JSON.stringify({ subscription: { type: 'channel.raid' } })],
    ['no subscription', '{}'],
  ])('400 for %s with a valid signature, reported without the body', async (_label, body) => {
    expect((await post(signMessage(body))).status).toBe(400)
    expect(reportError).toHaveBeenCalledTimes(1)
    expect(reported()).not.toContain('private-text')
  })
})

describe('POST /api/eventsub/twitch: messages', () => {
  it('logs a raid', async () => {
    const message = signMessage(raidBody(account.externalId))
    expect((await post(message)).status).toBe(204)
    expect(await raidsFor(account)).toEqual([
      {
        _id: expect.any(ObjectId),
        creatorId: account.creatorId,
        messageId: message.headers['Twitch-Eventsub-Message-Id'],
        fromBroadcasterId: '501',
        fromLogin: 'friendly',
        viewers: 12,
        receivedAt: expect.any(Date),
      },
    ])
  })

  it('accepts nanosecond timestamps', async () => {
    const timestamp = new Date().toISOString().replace('Z', '634234Z')
    expect((await post(signMessage(raidBody(account.externalId), { timestamp }))).status).toBe(204)
  })

  it('keeps one row for a duplicate delivery and still answers 2XX', async () => {
    const message = signMessage(raidBody(account.externalId))
    const responses = await Promise.all([post(message), post(message)])
    expect(responses.map((response) => response.status)).toEqual([204, 204])
    const logged = await raidsFor(account)
    expect(logged).toHaveLength(1)
    expect((await post(message)).status).toBe(204)
    expect(await raidsFor(account)).toEqual(logged)
    expect(reportError).not.toHaveBeenCalled()
  })

  it('answers 2XX and writes nothing for a broadcaster nobody here owns', async () => {
    const message = signMessage(raidBody('999999999'))
    expect((await post(message)).status).toBe(204)
    const messageId = message.headers['Twitch-Eventsub-Message-Id']!
    expect(await collections().incomingRaids.findOne({ messageId })).toBeNull()
  })

  it('gives the raid to the active, most recently linked Twitch account', async () => {
    const externalId = new ObjectId().toHexString()
    const linkedAt = (day: number): Date => new Date(Date.UTC(2026, 11, day))
    const rows = [
      { status: 'reauth_required', linkedAt: linkedAt(4) },
      { status: 'active', linkedAt: linkedAt(1) },
      { status: 'active', linkedAt: linkedAt(2) },
      { status: 'active', linkedAt: linkedAt(3), platform: 'youtube' },
    ] as const
    const seeded = []
    for (const row of rows) seeded.push(await seedTwitchAccount({ externalId, ...row }))

    await post(signMessage(raidBody(externalId)))

    const counts = await Promise.all(seeded.map(async (row) => (await raidsFor(row)).length))
    expect(counts).toEqual([0, 0, 1, 0])
  })

  it('writes nothing for a disconnected account', async () => {
    const gone = await seedTwitchAccount({
      externalId: new ObjectId().toHexString(),
      status: 'disconnected',
    })
    expect((await post(signMessage(raidBody(gone.externalId)))).status).toBe(204)
    expect(await raidsFor(gone)).toEqual([])
  })

  it('reads a duplicate key from a racing delivery as already logged', async () => {
    const race = new MongoServerError({ message: 'E11000 duplicate key', code: 11000 })
    vi.spyOn(Collection.prototype, 'updateOne').mockRejectedValue(race)
    expect((await post(signMessage(raidBody(account.externalId)))).status).toBe(204)
    expect(reportError).not.toHaveBeenCalled()
  })

  it('answers 500 when the write fails, so Twitch sends it again', async () => {
    const failure = new Error('write refused')
    vi.spyOn(Collection.prototype, 'updateOne').mockRejectedValue(failure)
    expect((await post(signMessage(raidBody(account.externalId)))).status).toBe(500)
    expect(vi.mocked(reportError).mock.calls).toEqual([[failure]])
  })

  it('answers the challenge exactly, as text/plain', async () => {
    const challenge = 'pogchamp-kappa-360noscope-<b>'
    const body = JSON.stringify({ challenge, subscription: { id: 'sub-1' } })
    const response = await post(signMessage(body, { type: 'webhook_callback_verification' }))
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toMatch(/^text\/plain/)
    expect(await response.text()).toBe(challenge)
  })

  it('marks a revoked subscription once, and reports it once', async () => {
    const id = `sub-${new ObjectId().toHexString()}`
    const state = { id, status: 'enabled', secretFingerprint: 'abc' } as const
    const mine = await seedTwitchAccount({ raidSubscription: state })
    const body = JSON.stringify({ subscription: { id, status: 'user_removed' } })
    for (let delivery = 0; delivery < 2; delivery += 1) {
      expect((await post(signMessage(body, { type: 'revocation' }))).status).toBe(204)
    }
    const stored = await collections().platformAccounts.findOne({ _id: mine._id })
    expect(stored!.raidSubscription).toEqual({ ...state, status: 'revoked' })
    expect(reportError).toHaveBeenCalledTimes(1)
    expect(warn).not.toHaveBeenCalled()
  })

  it('warns, and reports nothing, for a revocation no account matches', async () => {
    const body = JSON.stringify({ subscription: { id: 'nobody', status: 'user_removed' } })
    expect((await post(signMessage(body, { type: 'revocation' }))).status).toBe(204)
    expect(warn.mock.calls).toEqual([['eventsub: revoked subscription matches no account']])
    expect(reportError).not.toHaveBeenCalled()
  })

  // The type header is outside the signature, so a captured raid could be replayed as this.
  it.each(['enabled', 'webhook_callback_verification_pending', undefined])(
    '400 for a revocation whose signed status is %s',
    async (status) => {
      const id = `sub-${new ObjectId().toHexString()}`
      const state = { id, status: 'enabled', secretFingerprint: 'abc' } as const
      const mine = await seedTwitchAccount({ raidSubscription: state })
      const body = JSON.stringify({ subscription: { id, status } })
      expect((await post(signMessage(body, { type: 'revocation' }))).status).toBe(400)
      const stored = await collections().platformAccounts.findOne({ _id: mine._id })
      expect(stored!.raidSubscription).toEqual(state)
    },
  )

  it.each([
    ['a message type', 'something_new', '{}'],
    [
      'a subscription type',
      'notification',
      JSON.stringify({ subscription: { type: 'channel.follow' }, event: {} }),
    ],
  ])('ignores %s it does not use', async (_label, type, body) => {
    expect((await post(signMessage(body, { type }))).status).toBe(204)
    expect(reportError).not.toHaveBeenCalled()
  })
})

describe('POST /api/eventsub/twitch: switched off', () => {
  it('answers 404 when EVENTSUB_SECRET is unset', async () => {
    vi.stubEnv('EVENTSUB_SECRET', '')
    vi.resetModules()
    const { POST: post404 } = await import('@/app/api/eventsub/twitch/route')
    const { body, headers } = signMessage(raidBody(account.externalId))
    const request = new Request('https://coach.example/x', { method: 'POST', headers, body })
    expect((await post404(request)).status).toBe(404)
    expect(await raidsFor(account)).toEqual([])
    vi.unstubAllEnvs()
  })
})
