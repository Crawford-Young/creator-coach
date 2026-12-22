// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { Collection, MongoServerSelectionError } from 'mongodb'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { collections } from '@/db'
import { logger } from '@/lib/logger'
import { encryptToken } from '@/lib/token-crypto'
import { Browser, fakeTwitch, type FakePerson } from '../../helpers/fake-twitch'
import { server } from '../../mocks/server'

// The real Auth.js handler, adapter and database; only Twitch is fake.
vi.mock('@/lib/token-crypto', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/token-crypto')>()
  return { ...actual, encryptToken: vi.fn(actual.encryptToken) }
})

const SECRET_URI = 'mongodb://admin:hunter2@db.example.test'
let errorLog: MockInstance<typeof logger.error>

function newPerson(): FakePerson {
  const id = randomUUID()
  return { id, email: `${id}@example.test`, name: 'Streamer' }
}

/** Makes one driver method fail as an unreachable server does, on one collection. */
function breakDatabase(method: 'findOne' | 'findOneAndUpdate' | 'insertOne', name: string): void {
  const real = Collection.prototype[method] as (...args: unknown[]) => unknown
  vi.spyOn(Collection.prototype, method).mockImplementation(function (
    this: Collection,
    ...args: unknown[]
  ) {
    if (this.collectionName !== name) return real.apply(this, args)
    throw new MongoServerSelectionError(`no server at ${SECRET_URI}`, {} as never)
  } as never)
}

function loggedLines(): readonly unknown[] {
  return errorLog.mock.calls.map(([fields]) => fields)
}

beforeEach(() => {
  errorLog = vi.spyOn(logger, 'error')
})
afterEach(() => {
  vi.mocked(encryptToken).mockReset()
  vi.restoreAllMocks()
})

describe('Twitch sign-in through the real handler', () => {
  it('signs a new person in, provisions them, and signs the same user in again', async () => {
    const person = newPerson()
    fakeTwitch(person)
    const first = new Browser()
    const second = new Browser()

    expect(await first.signIn()).toBe('/')
    expect(await second.signIn()).toBe('/')

    const userId = await first.userId()
    expect(userId).toBeDefined()
    expect(await second.userId()).toBe(userId)
    const creator = await collections().creators.findOne({ userId })
    const linked = await collections()
      .platformAccounts.find({ creatorId: creator?._id.toHexString() })
      .toArray()
    expect(linked.map((row) => row.externalId)).toEqual([person.id])
    expect(errorLog).not.toHaveBeenCalled()
  })

  it('returns to /signin with a code when Twitch reports a refusal', async () => {
    fakeTwitch(newPerson())
    const answer = { error: 'access_denied', error_description: 'secret words' }

    expect(await new Browser().signIn(answer)).toBe('/signin?error=OAuthCallbackError')

    expect(loggedLines()).toEqual([{ step: 'oauth-callback', errors: ['OAuthCallbackError'] }])
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain('secret words')
  })

  it('returns to /signin when Twitch cannot be reached', async () => {
    server.use(
      http.get('https://id.twitch.tv/oauth2/.well-known/openid-configuration', () =>
        HttpResponse.error(),
      ),
    )

    expect(await new Browser().signIn()).toBe('/signin?error=Configuration')

    expect(loggedLines()).toEqual([expect.objectContaining({ step: 'start-sign-in' })])
  })

  it.each([
    ['load-user', 'findOne', 'accounts'],
    ['create-user', 'insertOne', 'users'],
    ['link-account', 'insertOne', 'accounts'],
    ['create-session', 'insertOne', 'sessions'],
  ] as const)(
    'names %s once, without personal data, when the database fails there',
    async (step, method, collection) => {
      const person = newPerson()
      const tokens = fakeTwitch(person)
      breakDatabase(method, collection)

      expect(await new Browser().signIn()).toBe('/signin?error=Configuration')

      expect(loggedLines()).toEqual([{ step, errors: ['MongoServerSelectionError'] }])
      const output = JSON.stringify(errorLog.mock.calls)
      const secrets = [SECRET_URI, person.id, person.email, tokens.access, tokens.id]
      for (const secret of secrets) expect(output).not.toContain(secret)
    },
  )

  it('logs one load-session line when a session cannot be read', async () => {
    fakeTwitch(newPerson())
    const browser = new Browser()
    await browser.signIn()
    breakDatabase('findOne', 'sessions')

    expect(await browser.session()).toBeNull()

    expect(loggedLines()).toEqual([{ step: 'load-session', errors: ['MongoServerSelectionError'] }])
  })

  it('keeps the person signed in when the tokens cannot be encrypted', async () => {
    fakeTwitch(newPerson())
    vi.mocked(encryptToken).mockImplementation((plain) => {
      throw new Error(`bad key for ${plain}`)
    })
    const browser = new Browser()

    expect(await browser.signIn()).toBe('/')

    expect(await browser.session()).not.toBeNull()
    expect(loggedLines()).toEqual([{ step: 'sync-twitch-account', errors: ['Error'] }])
  })

  it('keeps the person signed in when their creator cannot be provisioned', async () => {
    fakeTwitch(newPerson())
    breakDatabase('findOneAndUpdate', 'creators')
    const browser = new Browser()

    expect(await browser.signIn()).toBe('/')

    expect(await browser.session()).not.toBeNull()
    expect(loggedLines()).toEqual([
      { step: 'provision-creator', errors: ['MongoServerSelectionError'] },
    ])
  })
})
