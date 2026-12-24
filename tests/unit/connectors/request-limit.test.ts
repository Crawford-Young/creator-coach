// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ObjectId } from 'mongodb'
import { collections, type PlatformAccountDoc } from '@/db'
import { GOOGLE_LINK_SCOPES, handleGoogleCallback } from '@/lib/connections/google-link'
import { __setSleepForTesting, twitchConnector } from '@/lib/connectors/twitch'
import { youtubeConnector } from '@/lib/connectors/youtube'
import { authorizedGet } from '@/lib/connectors/youtube-analytics'
import { encryptToken } from '@/lib/token-crypto'

vi.mock('@/lib/report-error', () => ({ reportError: vi.fn() }))

const REQUEST_TIMEOUT_MS = 30_000
const ONE_HOUR_MS = 3_600_000
const TIMED_OUT = { name: 'TimeoutError' }
const REFRESHED = { access_token: 'refreshed', expires_in: 3600, token_type: 'bearer' }

type Answer = 'silence' | { readonly status?: number; readonly body?: unknown }

/** Answers each request in turn; `silence` is a provider that never replies. */
function answerWith(...answers: Answer[]): ReturnType<typeof vi.fn<typeof fetch>> {
  const fetchMock = vi.fn<typeof fetch>(async (_url, init) => {
    const answer = answers.shift()
    if (answer === undefined) throw new Error('unexpected request')
    if (answer !== 'silence') return Response.json(answer.body ?? {}, { status: answer.status })
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
    })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

async function seedAccount(platform: 'twitch' | 'youtube'): Promise<PlatformAccountDoc> {
  const account: PlatformAccountDoc = {
    _id: new ObjectId(),
    creatorId: new ObjectId().toHexString(),
    platform,
    externalId: new ObjectId().toHexString(),
    handle: 'Streamer',
    accessToken: encryptToken('current'),
    refreshToken: encryptToken('refresh'),
    tokenExpiresAt: new Date(Date.now() + ONE_HOUR_MS),
    scopes: [],
    status: 'active',
    linkedAt: new Date(),
  }
  await collections().platformAccounts.insertOne(account)
  return account
}

const sleep = vi.fn(async () => undefined)

beforeEach(() => {
  sleep.mockClear()
  __setSleepForTesting(sleep)
  const timeout = AbortSignal.timeout.bind(AbortSignal)
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) =>
    timeout(ms === REQUEST_TIMEOUT_MS ? 20 : ms),
  )
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('a request the provider never answers', () => {
  it.each<[string, Answer[]]>([
    ['the token check', ['silence']],
    ['the first read', [{}, 'silence']],
    ['the read after a rate limit', [{}, { status: 429 }, 'silence']],
  ])('ends the Twitch sync at %s', async (_label, answers) => {
    answerWith(...answers)
    await expect(twitchConnector.syncChannel(await seedAccount('twitch'))).rejects.toMatchObject(
      TIMED_OUT,
    )
  })

  it.each<[string, Answer[]]>([
    ['the first read', ['silence']],
    ['the read after a token refresh', [{ status: 401 }, { body: REFRESHED }, 'silence']],
  ])('ends the YouTube sync and the analytics read at %s', async (_label, answers) => {
    answerWith(...answers)
    await expect(youtubeConnector.syncChannel(await seedAccount('youtube'))).rejects.toMatchObject(
      TIMED_OUT,
    )

    answerWith(...answers)
    await expect(
      authorizedGet(await seedAccount('youtube'), 'https://youtubeanalytics.googleapis.com/x'),
    ).rejects.toMatchObject(TIMED_OUT)
  })

  it.each<[string, Answer[]]>([
    ['the token exchange', ['silence']],
    [
      'the channel lookup',
      [
        { body: { ...REFRESHED, refresh_token: 'r', scope: GOOGLE_LINK_SCOPES.join(' ') } },
        'silence',
      ],
    ],
  ])('ends the YouTube link at %s and stores nothing', async (_label, answers) => {
    answerWith(...answers)
    const creatorId = new ObjectId().toHexString()

    await expect(
      handleGoogleCallback({ code: 'c', state: 's', stateCookie: 's', creatorId }),
    ).rejects.toMatchObject(TIMED_OUT)
    expect(await collections().platformAccounts.countDocuments({ creatorId })).toBe(0)
  })
})

it('does not count a wait for the rate limit against the next try', async () => {
  // The wait outlasts the limit of the request before it.
  sleep.mockImplementationOnce(() => new Promise((resolve) => setTimeout(resolve, 60)))
  const fetchMock = answerWith({}, { status: 429 }, { status: 500 })

  await expect(twitchConnector.syncChannel(await seedAccount('twitch'))).rejects.toMatchObject({
    status: 500,
  })
  const [first, second] = fetchMock.mock.calls.slice(1).map(([, init]) => init?.signal)
  expect(first?.aborted).toBe(true)
  expect(second).not.toBe(first)
})
