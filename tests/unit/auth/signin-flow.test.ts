// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { Collection, MongoServerSelectionError, ObjectId, type Document } from 'mongodb'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { collections, getDb } from '@/db'
import { logger } from '@/lib/logger'
import { decryptToken, encryptToken } from '@/lib/token-crypto'
import { Browser, fakeTwitch, type FakePerson } from '../../helpers/fake-twitch'
import { server } from '../../mocks/server'

// The real Auth.js handler, adapter and database; only Twitch is fake.
vi.mock('@/lib/token-crypto', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/token-crypto')>()
  return { ...actual, encryptToken: vi.fn(actual.encryptToken) }
})

const SECRET_URI = 'mongodb://admin:hunter2@db.example.test'
let errorLog: MockInstance<typeof logger.error>

function newPerson(): Required<FakePerson> {
  const id = randomUUID()
  return { id, email: `${id}@example.test`, name: 'Streamer' }
}

/** Makes one driver method fail as an unreachable server does, on one collection. */
function breakDatabase(
  method: 'find' | 'findOne' | 'findOneAndUpdate' | 'insertOne',
  name: string,
): void {
  const real = Collection.prototype[method] as (...args: unknown[]) => unknown
  vi.spyOn(Collection.prototype, method).mockImplementation(function (
    this: Collection,
    ...args: unknown[]
  ) {
    if (this.collectionName !== name) return real.apply(this, args)
    throw new MongoServerSelectionError(`no server at ${SECRET_URI}`, {} as never)
  } as never)
}

const usersWith = (email: string): Promise<Document[]> =>
  getDb().collection('users').find({ email }).toArray()

/** An id made `minutes` ago; its random part keeps parallel tests apart. */
function idFrom(minutes: number): ObjectId {
  const seconds = Math.floor(Date.now() / 1000) - minutes * 60
  return new ObjectId(seconds.toString(16) + randomUUID().replaceAll('-', '').slice(0, 16))
}

/** What a sign-in that broke off before linking leaves behind: a user and nothing else. */
async function leaveUnlinkedUser(email: string, minutesAgo: number): Promise<ObjectId> {
  const _id = idFrom(minutesAgo)
  await getDb().collection('users').insertOne({ _id, email, name: 'Leftover' })
  return _id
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

  it('asks about the index on accounts only to move a row whose user is gone', async () => {
    const asked: string[] = []
    for (const method of ['indexes', 'aggregate'] as const) {
      const real = Collection.prototype[method] as (...args: unknown[]) => unknown
      vi.spyOn(Collection.prototype, method).mockImplementation(function (
        this: Collection,
        ...args: unknown[]
      ) {
        asked.push(this.collectionName)
        return real.apply(this, args)
      } as never)
    }
    fakeTwitch(newPerson())

    expect(await new Browser().signIn()).toBe('/')
    expect(await new Browser().signIn()).toBe('/')

    expect(asked).not.toContain('accounts')

    const next = newPerson()
    fakeTwitch(next)
    await getDb()
      .collection('accounts')
      .insertOne({ userId: new ObjectId(), provider: 'twitch', providerAccountId: next.id })
    expect(await new Browser().signIn()).toBe('/')
    expect(asked).toContain('accounts')
  })

  it('stores no token on the account row, and encrypted ones on the platform account', async () => {
    const person = newPerson()
    const tokens = fakeTwitch(person)
    const browser = new Browser()

    await browser.signIn()
    expect(await browser.signIn()).toBe('/')

    const userId = await browser.userId()
    const rows = await getDb()
      .collection('accounts')
      .find({ providerAccountId: person.id })
      .toArray()
    expect(rows).toEqual([
      {
        _id: expect.any(ObjectId),
        userId: new ObjectId(userId),
        type: 'oidc',
        provider: 'twitch',
        providerAccountId: person.id,
      },
    ])
    for (const token of Object.values(tokens)) expect(JSON.stringify(rows)).not.toContain(token)
    const linked = await collections().platformAccounts.findOne({ externalId: person.id })
    expect(decryptToken(linked?.accessToken ?? '')).toBe(tokens.access)
    expect(decryptToken(linked?.refreshToken ?? '')).toBe(tokens.refresh)
    expect(linked?.accessToken).not.toContain(tokens.access)
  })

  it('signs in with a second Twitch account and leaves the first one linked', async () => {
    const first = newPerson()
    const firstTokens = fakeTwitch(first)
    const browser = new Browser()
    await browser.signIn()
    const userId = await browser.userId()
    fakeTwitch(newPerson())

    expect(await browser.signIn()).toBe('/')

    expect(await browser.userId()).toBe(userId)
    const creator = await collections().creators.findOne({ userId })
    const linked = await collections()
      .platformAccounts.find({ creatorId: creator?._id.toHexString() })
      .toArray()
    expect(linked.map((row) => [row.externalId, decryptToken(row.accessToken)])).toEqual([
      [first.id, firstTokens.access],
    ])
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
    ['load-user', 'find', 'accounts'],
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

describe('sign-ins that used to be locked out', () => {
  const NOT_LINKED = '/signin?error=OAuthAccountNotLinked'

  it('makes a new user past an old unlinked one, which stays as it was', async () => {
    const person = newPerson()
    fakeTwitch(person)
    const leftover = await leaveUnlinkedUser(person.email, 6)
    const browser = new Browser()

    expect(await browser.signIn()).toBe('/')
    expect(await browser.signIn()).toBe('/')

    expect(await browser.userId()).not.toBe(leftover.toHexString())
    const users = await usersWith(person.email)
    expect(users).toHaveLength(2)
    expect(users).toContainEqual({ _id: leftover, email: person.email, name: 'Leftover' })
  })

  it('refuses while the unlinked user is young enough to be a sign-in still running', async () => {
    const person = newPerson()
    fakeTwitch(person)
    await leaveUnlinkedUser(person.email, 4)

    expect(await new Browser().signIn()).toBe(NOT_LINKED)

    expect(await usersWith(person.email)).toHaveLength(1)
  })

  it('makes one user when a second first sign-in overtakes the first', async () => {
    const person = newPerson()
    fakeTwitch(person)
    const first = new Browser()
    const second = new Browser()
    const real = Collection.prototype.insertOne
    let overtaker: Promise<string> | undefined
    vi.spyOn(Collection.prototype, 'insertOne').mockImplementation(async function (
      this: Collection,
      doc,
    ) {
      // The first sign-in has made its user and is about to link it.
      if (this.collectionName === 'accounts' && !overtaker) {
        overtaker = second.signIn()
        await overtaker
      }
      return real.call(this, doc)
    })

    expect(await first.signIn()).toBe('/')
    expect(await overtaker).toBe(NOT_LINKED)
    expect(await second.session()).toBeNull()
    expect(await usersWith(person.email)).toHaveLength(1)

    expect(await second.signIn()).toBe('/')
    expect(await second.userId()).toBe(await first.userId())
    expect(await usersWith(person.email)).toHaveLength(1)
  })

  it.each([
    [
      'a linked account',
      (userId: ObjectId) =>
        getDb()
          .collection('accounts')
          .insertOne({ userId, provider: 'twitch', providerAccountId: randomUUID() }),
    ],
    [
      'a creator',
      (userId: ObjectId) =>
        collections().creators.insertOne({
          _id: new ObjectId(),
          userId: userId.toHexString(),
          displayName: 'Owner',
          timezone: 'UTC',
          platforms: [],
          createdAt: new Date(),
        }),
    ],
  ])('never signs a stranger in over a user with %s, by email', async (_label, own) => {
    const stranger = newPerson()
    fakeTwitch(stranger)
    // An older leftover must not hide the real user behind it.
    await leaveUnlinkedUser(stranger.email, 120)
    await own(await leaveUnlinkedUser(stranger.email, 60))
    const browser = new Browser()

    expect(await browser.signIn()).toBe(NOT_LINKED)

    expect(await browser.session()).toBeNull()
    expect(await usersWith(stranger.email)).toHaveLength(2)
  })

  it('gives an account row whose user is gone to the person who signs in with it', async () => {
    const person = newPerson()
    fakeTwitch(person)
    const key = { provider: 'twitch', providerAccountId: person.id }
    const orphan = { _id: idFrom(60), userId: idFrom(60), ...key }
    await getDb().collection('accounts').insertOne(orphan)
    const browser = new Browser()

    expect(await browser.signIn()).toBe('/')
    const userId = await browser.userId()
    expect(await browser.signIn()).toBe('/')

    expect(await browser.userId()).toBe(userId)
    const rows = await getDb().collection('accounts').find(key).toArray()
    expect(rows).toEqual([{ ...orphan, userId: new ObjectId(userId) }])
  })
})
