// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const START = new Date('2026-12-22T20:00:00Z')
const EXPIRES_IN_SEC = 3600
const MARGIN_SEC = 300

let fetchMock: ReturnType<typeof vi.fn>

async function loadModule(): Promise<typeof import('@/lib/connectors/app-token')> {
  vi.resetModules()
  return import('@/lib/connectors/app-token')
}

beforeEach(() => {
  vi.useFakeTimers({ now: START, toFake: ['Date'] })
  let count = 0
  fetchMock = vi.fn(async () => {
    count += 1
    return Response.json({ access_token: `app-${count}`, expires_in: EXPIRES_IN_SEC })
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('getAppAccessToken', () => {
  it('asks with client credentials in the body, never in the URL', async () => {
    const { getAppAccessToken } = await loadModule()
    await expect(getAppAccessToken()).resolves.toBe('app-1')
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://id.twitch.tv/oauth2/token')
    expect(init.method).toBe('POST')
    expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({
      client_id: process.env.AUTH_TWITCH_ID,
      client_secret: process.env.AUTH_TWITCH_SECRET,
      grant_type: 'client_credentials',
    })
  })

  it('keeps the token until shortly before it expires', async () => {
    const { getAppAccessToken } = await loadModule()
    await getAppAccessToken()
    vi.setSystemTime(START.getTime() + (EXPIRES_IN_SEC - MARGIN_SEC) * 1000 - 1)
    await expect(getAppAccessToken()).resolves.toBe('app-1')
    vi.setSystemTime(START.getTime() + (EXPIRES_IN_SEC - MARGIN_SEC) * 1000)
    await expect(getAppAccessToken()).resolves.toBe('app-2')
  })

  it('replaces the token when forced', async () => {
    const { getAppAccessToken } = await loadModule()
    await getAppAccessToken()
    await expect(getAppAccessToken({ forceRefresh: true })).resolves.toBe('app-2')
  })

  it('gives up when its caller does', async () => {
    const { getAppAccessToken } = await loadModule()
    const { signal } = new AbortController()
    await getAppAccessToken({ signal })
    expect((fetchMock.mock.calls[0] as [string, RequestInit])[1].signal).toBe(signal)
  })

  it('throws a typed error with the status, and asks again next time', async () => {
    const { getAppAccessToken } = await loadModule()
    fetchMock.mockResolvedValueOnce(Response.json({}, { status: 403 }))
    await expect(getAppAccessToken()).rejects.toMatchObject({ name: 'TwitchApiError', status: 403 })
    await expect(getAppAccessToken()).resolves.toBe('app-1')
  })
})
