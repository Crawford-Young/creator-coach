// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { inspect } from 'node:util'
import { Collection, MongoServerSelectionError, ObjectId } from 'mongodb'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { GET as googleCallback } from '@/app/api/connections/google/callback/route'
import { GET as googleStart } from '@/app/api/connections/google/start/route'
import OnboardingPage from '@/app/onboarding/page'
import SigninPage from '@/app/signin/page'
import { getDb } from '@/db'
import { savePersonaProfile } from '@/lib/actions/persona'
import { cancelRaid } from '@/lib/actions/raids'
import { auth } from '@/lib/auth'
import { requireDashboardCreator } from '@/lib/dashboard-auth'
import { logger } from '@/lib/logger'
import { requireCreator, UnauthorizedError } from '@/lib/tenant'

// The real NextAuth config, adapter and database; only the request's cookie is fake.
const request = vi.hoisted(() => ({ cookie: '' }))
vi.mock('next/headers', () => ({
  headers: () =>
    Promise.resolve(
      new Headers({
        cookie: request.cookie,
        host: 'localhost:3000',
        // Next sets it; without it Auth.js looks for the https cookie name.
        'x-forwarded-proto': 'http',
      }),
    ),
}))

const DAY_MS = 24 * 60 * 60 * 1000
/** Auth.js gives a session 30 days and renews it once it is a day old. */
const FRESH_MS = 30 * DAY_MS
const DUE_FOR_RENEWAL_MS = 10 * DAY_MS
const SECRET_URI = 'mongodb://admin:hunter2@db.example.test'
const LOOKUP_FAILED = 'The session could not be looked up'

let errorLog: MockInstance<typeof logger.error>

/** A session as sign-in leaves it, ending in `lifetimeMs`; returns its token. */
async function storeSession(lifetimeMs = FRESH_MS): Promise<string> {
  const userId = new ObjectId()
  const sessionToken = randomUUID()
  await getDb().collection('users').insertOne({ _id: userId, name: 'Aria' })
  await getDb()
    .collection('sessions')
    .insertOne({ userId, sessionToken, expires: new Date(Date.now() + lifetimeMs) })
  return sessionToken
}

/** Calls `read` as the request of the browser that holds this session cookie. */
function as<T>(sessionToken: string | null, read: () => T): T {
  request.cookie = sessionToken === null ? '' : `authjs.session-token=${sessionToken}`
  return read()
}

/** Makes one driver method on `sessions` fail, for one session, as an unreachable server does. */
function breakSession(
  method: 'findOne' | 'findOneAndUpdate' | 'findOneAndDelete',
  sessionToken: string,
  until: Promise<void> = Promise.resolve(),
): void {
  const real = Collection.prototype[method] as (...args: unknown[]) => unknown
  vi.spyOn(Collection.prototype, method).mockImplementation(function (
    this: Collection,
    ...args: unknown[]
  ) {
    const { sessionToken: asked } = (args[0] ?? {}) as { readonly sessionToken?: string }
    if (this.collectionName !== 'sessions' || asked !== sessionToken) return real.apply(this, args)
    return until.then(() => {
      throw new MongoServerSelectionError(`no server at ${SECRET_URI}`, {} as never)
    })
  } as never)
}

beforeEach(() => {
  errorLog = vi.spyOn(logger, 'error')
})
afterEach(() => vi.restoreAllMocks())

describe('auth()', () => {
  it('says who is signed in', async () => {
    const session = await as(await storeSession(), auth)

    expect(session?.user?.name).toBe('Aria')
  })

  it.each([
    ['no cookie', () => Promise.resolve(null)],
    ['an unknown cookie', () => Promise.resolve(randomUUID())],
    ['an expired session', () => storeSession(-DAY_MS)],
  ])('says there is no session for %s', async (_label, cookie) => {
    expect(await as(await cookie(), auth)).toBeNull()
    expect(errorLog).not.toHaveBeenCalled()
  })

  it('throws when the session could not be looked up, logging it once and nothing secret', async () => {
    const token = await storeSession()
    breakSession('findOne', token)

    const error: unknown = await as(token, auth).catch((thrown: unknown) => thrown)

    expect(error).toMatchObject({ message: LOOKUP_FAILED })
    // Next prints the whole error, causes included.
    for (const secret of [SECRET_URI, token]) expect(inspect(error)).not.toContain(secret)
    expect(errorLog.mock.calls).toEqual([
      [{ step: 'load-session', errors: ['MongoServerSelectionError'] }, 'sign-in step failed'],
    ])
  })

  it('throws when a session due for renewal could not be renewed', async () => {
    const token = await storeSession(DUE_FOR_RENEWAL_MS)
    breakSession('findOneAndUpdate', token)

    await expect(as(token, auth)).rejects.toThrow(LOOKUP_FAILED)
    expect(errorLog).toHaveBeenCalledTimes(1)
  })

  it('says there is no session for an expired one whose row could not be removed', async () => {
    const token = await storeSession(-DAY_MS)
    breakSession('findOneAndDelete', token)

    expect(await as(token, auth)).toBeNull()
  })

  it('finds the session again once the database is back', async () => {
    const token = await storeSession()
    breakSession('findOne', token)
    await expect(as(token, auth)).rejects.toThrow(LOOKUP_FAILED)
    vi.restoreAllMocks()

    expect((await as(token, auth))?.user?.name).toBe('Aria')
  })

  it('keeps a failure to the request it happened in', async () => {
    const [failing, working] = await Promise.all([storeSession(), storeSession()])
    let fail = (): void => {}
    breakSession('findOne', failing, new Promise((resolve) => (fail = resolve)))

    // All in flight at once: two finish while the first is failing, the last after it.
    const failed = as(failing, auth).catch((error: unknown) => error)
    const during = [as(working, auth), as(randomUUID(), auth)] as const
    const [signedIn, signedOut] = await Promise.all(during)
    const after = [as(working, auth), as(randomUUID(), auth), as(null, auth)] as const
    fail()

    expect(await failed).toMatchObject({ message: LOOKUP_FAILED })
    expect(signedIn?.user?.name).toBe('Aria')
    expect(signedOut).toBeNull()
    const [stillIn, unknown, none] = await Promise.all(after)
    expect(stillIn?.user?.name).toBe('Aria')
    expect([unknown, none]).toEqual([null, null])
  })
})

describe('whoever asks for the session', () => {
  const readers: readonly (readonly [string, () => Promise<unknown>])[] = [
    ['requireCreator', requireCreator],
    ['requireDashboardCreator', requireDashboardCreator],
    ['/signin', () => SigninPage({ searchParams: Promise.resolve({}) })],
    ['/onboarding', OnboardingPage],
    ['saving a profile', () => savePersonaProfile({}, 'u1', null)],
    ['a raid action', cancelRaid],
  ]

  it.each(readers)('%s fails when it could not be looked up', async (_label, read) => {
    const token = await storeSession()
    breakSession('findOne', token)

    await expect(as(token, read)).rejects.toThrow(LOOKUP_FAILED)
  })

  it.each([
    ['connecting YouTube', googleStart],
    ['the return from Google', googleCallback],
  ])('%s leads back to settings when it could not be looked up', async (_label, route) => {
    const token = await storeSession()
    breakSession('findOne', token)

    const response = await as(token, () => route(new NextRequest('http://localhost:3000/link')))
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/settings?googleLinkError=our_side',
    )
  })

  it('still sends someone signed out to sign in', async () => {
    const token = randomUUID()

    await expect(as(token, requireCreator)).rejects.toThrow(UnauthorizedError)
    for (const read of [requireDashboardCreator, OnboardingPage]) {
      await expect(as<Promise<unknown>>(token, read)).rejects.toMatchObject({
        digest: expect.stringContaining('/signin'),
      })
    }
    expect(await as(token, () => savePersonaProfile({}, 'u1', null))).toEqual({
      ok: false,
      message: "You're signed out. Sign in again in another tab, then save.",
    })
  })
})
