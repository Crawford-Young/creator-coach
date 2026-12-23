// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { Collection, MongoServerError, ObjectId, type Document } from 'mongodb'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { collections, getDb } from '@/db'
import { logger } from '@/lib/logger'
import { decryptToken } from '@/lib/token-crypto'
import { Browser, fakeTwitch, type FakePerson, type FakeTokens } from '../../helpers/fake-twitch'

// Sign-ins at the same moment, through the real Auth.js handler, adapter and
// database. These also pin what src/lib/auth-adapter.ts relies on inside
// Auth.js: an upgrade that changes it fails here.

const NOT_LINKED = '/signin?error=OAuthAccountNotLinked'
const FAILED = '/signin?error=Configuration'
const UNFORCED_ROUNDS = 10
const LINK_ATTEMPTS = 3
const CONFIRM_LIMIT_MS = 2000
const PAST_THE_GRACE_MS = 6 * 60 * 1000

type Method = 'insertOne' | 'updateOne'
type DriverCall = () => Promise<unknown>

let errorLog: MockInstance<typeof logger.error>

/** The name is unique, so it also finds the users of a person without an email. */
function newPerson(withEmail = true): FakePerson {
  const id = randomUUID()
  return { id, name: `Streamer ${id}`, ...(withEmail && { email: `${id}@example.test` }) }
}

const keyOf = (person: FakePerson): Document => ({
  provider: 'twitch',
  providerAccountId: person.id,
})
const accountsOf = (person: FakePerson): Promise<Document[]> =>
  getDb().collection('accounts').find(keyOf(person)).toArray()
const usersOf = (person: FakePerson): Promise<Document[]> =>
  getDb().collection('users').find({ name: person.name }).toArray()

/** Puts `step` around one driver method; it decides when the real call runs. */
function intercept(method: Method, step: (name: string, call: DriverCall) => unknown): void {
  const real = Collection.prototype[method] as (...args: unknown[]) => Promise<unknown>
  vi.spyOn(Collection.prototype, method).mockImplementation(function (
    this: Collection,
    ...args: unknown[]
  ) {
    return step(this.collectionName, () => real.apply(this, args))
  } as never)
}

/** A place where the first two callers wait for each other. */
function meetingPoint(): () => Promise<void> {
  const both = Promise.withResolvers<void>()
  let arrived = 0
  return () => {
    arrived += 1
    if (arrived === 2) both.resolve()
    return both.promise
  }
}

/**
 * Two first sign-ins that have both found neither an account nor an email when
 * they make their users. One links, and the other tries to after it; `held` is
 * stopped at its link until the other sign-in has ended.
 */
async function collide(browsers: readonly [Browser, Browser], held: 'winner' | 'loser') {
  const atCreate = meetingPoint()
  const linked = Promise.withResolvers<void>()
  const otherEnded = Promise.withResolvers<void>()
  let links = 0
  intercept('insertOne', async (name, call) => {
    if (name === 'users') await atCreate()
    if (name !== 'accounts') return call()
    links += 1
    if (links === 2) {
      await (held === 'loser' ? otherEnded.promise : linked.promise)
      return call()
    }
    const result = await call()
    linked.resolve()
    if (held === 'winner') await otherEnded.promise
    return result
  })
  const landings = browsers.map((browser) => browser.signIn())
  void Promise.race(landings).then(() => otherEnded.resolve())
  const ended = await Promise.all(landings)
  expect(links).toBe(2)
  vi.mocked(Collection.prototype.insertOne).mockRestore()
  return ended
}

/** The one user this person has: their account, creator, tokens and every browser's session. */
async function expectOneUser(
  person: FakePerson,
  tokens: FakeTokens,
  browsers: readonly Browser[],
): Promise<string> {
  const accounts = await accountsOf(person)
  expect(accounts).toHaveLength(1)
  const userId = String(accounts[0]?.userId)
  for (const browser of browsers) expect(await browser.userId()).toBe(userId)

  const ids = (await usersOf(person)).map(({ _id }) => _id as ObjectId)
  const creators = await collections()
    .creators.find({ userId: { $in: ids.map(String) } })
    .toArray()
  expect(creators.map((creator) => creator.userId)).toEqual([userId])
  const sessions = await getDb()
    .collection('sessions')
    .find({ userId: { $in: ids } })
    .toArray()
  expect(new Set(sessions.map((session) => String(session.userId)))).toEqual(new Set([userId]))

  const linked = await collections().platformAccounts.find({ externalId: person.id }).toArray()
  expect(linked.map((row) => row.creatorId)).toEqual([creators[0]?._id.toHexString()])
  expect(decryptToken(linked[0]?.accessToken ?? '')).toBe(tokens.access)
  expect(decryptToken(linked[0]?.refreshToken ?? '')).toBe(tokens.refresh)
  return userId
}

beforeEach(() => {
  errorLog = vi.spyOn(logger, 'error')
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('two first sign-ins with one Twitch account at once', () => {
  it.each([
    ['with an email, the winner done first', true, 'loser'],
    ['with an email, the loser done first', true, 'winner'],
    ['without an email, the winner done first', false, 'loser'],
    ['without an email, the loser done first', false, 'winner'],
  ] as const)('end as one user: %s', async (_label, withEmail, held) => {
    const person = newPerson(withEmail)
    const tokens = fakeTwitch(person)
    const pair = [new Browser(), new Browser()] as const

    expect(await collide(pair, held)).toEqual(['/', '/'])

    const userId = await expectOneUser(person, tokens, pair)
    expect(errorLog).not.toHaveBeenCalled()
    // The loser's user stays, with nothing attached to it.
    const users = await usersOf(person)
    expect(users).toHaveLength(2)

    const later = new Browser()
    expect(await later.signIn()).toBe('/')
    expect(await expectOneUser(person, tokens, [...pair, later])).toBe(userId)
    expect(await usersOf(person)).toEqual(users)
  })

  it.each([
    ['with', true],
    ['without', false],
  ])('end as one user, unforced, %s an email', async (_label, withEmail) => {
    for (let round = 0; round < UNFORCED_ROUNDS; round += 1) {
      const person = newPerson(withEmail)
      const tokens = fakeTwitch(person)
      const browsers = [new Browser(), new Browser(), new Browser()]

      const landings = await Promise.all(browsers.map((browser) => browser.signIn()))

      // With an email, one that finds the other's half-made user is refused.
      const refused = browsers.filter((_, i) => landings[i] === NOT_LINKED)
      expect(landings.filter((landing) => landing === '/')).toHaveLength(3 - refused.length)
      if (!withEmail) expect(refused).toEqual([])
      expect(refused.length).toBeLessThan(3)
      for (const browser of refused) expect(await browser.signIn()).toBe('/')
      await expectOneUser(person, tokens, browsers)
    }
  })

  // The refusal shows that the index is enforced, so its build must be finished.
  it('end as one user where the database lists the index but refuses its build state', async () => {
    const person = newPerson()
    const tokens = fakeTwitch(person)
    const real = Collection.prototype.aggregate as (...args: unknown[]) => unknown
    let refusals = 0
    vi.spyOn(Collection.prototype, 'aggregate').mockImplementation(function (
      this: Collection,
      ...args: unknown[]
    ) {
      if (this.collectionName !== 'accounts') return real.apply(this, args)
      refusals += 1
      throw new MongoServerError({ message: 'not allowed', code: 8000 })
    } as never)
    const pair = [new Browser(), new Browser()] as const

    expect(await collide(pair, 'loser')).toEqual(['/', '/'])

    expect(refusals).toBe(1)
    await expectOneUser(person, tokens, pair)
  })

  it('stop the clock of the index check, and take a late failure of it quietly', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    const started = vi.spyOn(globalThis, 'setTimeout')
    const stopped = vi.spyOn(globalThis, 'clearTimeout')
    const clocks = (): unknown[] =>
      started.mock.results
        .filter((_, i) => started.mock.calls[i]?.[1] === CONFIRM_LIMIT_MS)
        .map(({ value }) => value)
    const cleared = (): unknown[] => stopped.mock.calls.map(([timer]) => timer)
    try {
      fakeTwitch(newPerson())
      expect(await collide([new Browser(), new Browser()], 'loser')).toEqual(['/', '/'])
      expect(clocks()).toHaveLength(1)
      expect(cleared()).toEqual(expect.arrayContaining(clocks()))

      const answer = Promise.withResolvers<never>()
      const real = Collection.prototype.indexes
      vi.spyOn(Collection.prototype, 'indexes').mockImplementation(function (this: Collection) {
        return this.collectionName === 'accounts' ? answer.promise : real.call(this)
      } as never)
      fakeTwitch(newPerson())
      expect(await collide([new Browser(), new Browser()], 'loser')).toContain(FAILED)
      answer.reject(new Error('too late'))
      await new Promise((resolve) => setImmediate(resolve))
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      process.off('unhandledRejection', unhandled)
    }
  })

  it('leave a user that locks nobody out of its email later', async () => {
    const person = newPerson()
    fakeTwitch(person)
    const pair = [new Browser(), new Browser()] as const
    await collide(pair, 'loser')
    const winner = new ObjectId(await pair[0].userId())
    const loser = (await usersOf(person)).find(({ _id }) => !winner.equals(_id))
    // Only the loser's user still has the address.
    await getDb().collection('users').deleteOne({ _id: winner })
    const other = { ...newPerson(), ...(person.email && { email: person.email }) }
    const tokens = fakeTwitch(other)
    const browser = new Browser()

    expect(await browser.signIn()).toBe(NOT_LINKED)
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + PAST_THE_GRACE_MS })
    expect(await browser.signIn()).toBe('/')

    expect(await expectOneUser(other, tokens, [browser])).not.toBe(String(loser?._id))
    expect(await usersOf(person)).toEqual([loser])
  })
})

describe('an account row whose user is gone', () => {
  it('goes to one user when two sign-ins find it at once', async () => {
    const person = newPerson()
    const tokens = fakeTwitch(person)
    const orphan = { _id: new ObjectId(), userId: new ObjectId(), ...keyOf(person) }
    await getDb().collection('accounts').insertOne(orphan)
    const pair = [new Browser(), new Browser()] as const
    const atCreate = meetingPoint()
    const atRepair = meetingPoint()
    intercept('insertOne', async (name, call) => {
      if (name === 'users') await atCreate()
      return call()
    })
    // Both have read the old userId when the first of them replaces it.
    intercept('updateOne', async (name, call) => {
      if (name === 'accounts') await atRepair()
      return call()
    })

    expect(await Promise.all(pair.map((browser) => browser.signIn()))).toEqual(['/', '/'])

    const userId = await expectOneUser(person, tokens, pair)
    expect(await accountsOf(person)).toEqual([{ ...orphan, userId: new ObjectId(userId) }])
    expect(errorLog).not.toHaveBeenCalled()
  })
})

describe('an account that stays taken without an owner to go on as', () => {
  /** Counts the links tried, and runs `beforeFirst` ahead of the first of them. */
  function countLinks(beforeFirst: () => Promise<unknown>): () => number {
    let links = 0
    intercept('insertOne', async (name, call) => {
      if (name !== 'accounts') return call()
      links += 1
      // An endless loop would outlive this test.
      if (links > 2 * LINK_ATTEMPTS) throw new Error('tried too often')
      if (links === 1) await beforeFirst()
      return call()
    })
    return () => links
  }

  it('is given up after three tries when the row already names the new user, who is gone', async () => {
    const person = newPerson()
    fakeTwitch(person)
    const links = countLinks(async () => {
      const [user] = await usersOf(person)
      await getDb().collection('users').deleteOne({ _id: user?._id })
      await getDb()
        .collection('accounts')
        .bulkWrite([{ insertOne: { document: { userId: user?._id, ...keyOf(person) } } }])
    })

    expect(await new Browser().signIn()).toBe(FAILED)

    expect(links()).toBe(LINK_ATTEMPTS)
    expect(errorLog.mock.calls.map(([fields]) => fields)).toEqual([
      { step: 'link-account', errors: ['MongoServerError 11000'] },
    ])
    expect(await accountsOf(person)).toHaveLength(1)
  })

  it('is given up after three tries when no row is found under it', async () => {
    const person = newPerson()
    fakeTwitch(person)
    const accounts = getDb().collection('accounts')
    const row = { _id: new ObjectId(), userId: new ObjectId(), ...keyOf(person) }
    await accounts.insertOne(row)
    // What an index that compares ids differently, such as by letter case, looks like.
    const real = Collection.prototype.findOne as (...args: unknown[]) => Promise<unknown>
    vi.spyOn(Collection.prototype, 'findOne').mockImplementation(function (
      this: Collection,
      ...args: unknown[]
    ) {
      return this.collectionName === 'accounts' ? Promise.resolve(null) : real.apply(this, args)
    } as never)
    const links = countLinks(async () => {})

    expect(await new Browser().signIn()).toBe(FAILED)

    expect(links()).toBe(LINK_ATTEMPTS)
    expect(await accountsOf(person)).toEqual([row])
  })
})

describe('a signed-in person linking a second Twitch account', () => {
  it('is refused, and stays who they are, when another sign-in links it first', async () => {
    const owner = newPerson()
    const ownerTokens = fakeTwitch(owner)
    const signedIn = new Browser()
    await signedIn.signIn()
    const ownerId = await signedIn.userId()
    const newcomer = newPerson()
    const newcomerTokens = fakeTwitch(newcomer)
    const other = new Browser()
    let overtaker: Promise<string> | undefined
    intercept('insertOne', async (name, call) => {
      // Auth.js found the account free and is about to link it to `owner`.
      if (name === 'accounts' && !overtaker) {
        overtaker = other.signIn()
        await overtaker
      }
      return call()
    })

    expect(await signedIn.signIn()).toBe(NOT_LINKED)
    expect(await overtaker).toBe('/')

    // One line, the same as when Auth.js itself refuses.
    expect(errorLog.mock.calls.map(([fields]) => fields)).toEqual([
      { step: 'link-account', errors: ['OAuthAccountNotLinked'] },
    ])
    expect(await signedIn.session()).toMatchObject({ user: { name: owner.name } })
    expect(await expectOneUser(owner, ownerTokens, [signedIn])).toBe(ownerId)
    expect(await expectOneUser(newcomer, newcomerTokens, [other])).not.toBe(ownerId)

    expect(await signedIn.signIn()).toBe(NOT_LINKED)
    expect(await signedIn.userId()).toBe(ownerId)
  })
})
