// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { Collection, MongoServerSelectionError, ObjectId, type Document } from 'mongodb'
import { http, HttpResponse } from 'msw'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from 'vitest'
import { collections, ensureIndexes, getDb } from '@/db'
import { authConfig } from '@/lib/auth'
import { logger } from '@/lib/logger'
import { decryptToken, encryptToken } from '@/lib/token-crypto'
import { Browser, fakeTwitch, type FakePerson } from '../../helpers/fake-twitch'
import { server } from '../../mocks/server'

// Its own database, because some tests here drop an index on accounts.
vi.hoisted(() => {
  process.env.MONGODB_DB = `signin-flow-${process.pid}`
})

// The real Auth.js handler, adapter and database; only Twitch is fake.
vi.mock('@/lib/token-crypto', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/token-crypto')>()
  return { ...actual, encryptToken: vi.fn(actual.encryptToken) }
})

const ACCOUNT_INDEX = 'provider_1_providerAccountId_1'
const USER_INDEX = 'userId_1_provider_1'
const SECRET_URI = 'mongodb://admin:hunter2@db.example.test'
let errorLog: MockInstance<typeof logger.error>

function newPerson(): Required<FakePerson> {
  const id = randomUUID()
  return { id, email: `${id}@example.test`, name: 'Streamer' }
}

/** Makes one driver method fail as an unreachable server does, on one collection. */
function breakDatabase(
  method: 'find' | 'findOne' | 'findOneAndDelete' | 'findOneAndUpdate' | 'insertOne',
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

beforeAll(() => ensureIndexes())
afterAll(() => getDb().dropDatabase())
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

  it('asks about the index on accounts only once it has refused a link', async () => {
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

  it('logs one end-session line, without the token, when a session cannot be deleted', async () => {
    fakeTwitch(newPerson())
    const browser = new Browser()
    await browser.signIn()
    const userId = new ObjectId(await browser.userId())
    const session = await getDb().collection('sessions').findOne({ userId })
    expect(session?.sessionToken).toEqual(expect.any(String))
    breakDatabase('findOneAndDelete', 'sessions')

    expect(await browser.signOut()).toBe('/signin')

    expect(loggedLines()).toEqual([{ step: 'end-session', errors: ['MongoServerSelectionError'] }])
    const output = JSON.stringify(errorLog.mock.calls)
    for (const secret of [SECRET_URI, session?.sessionToken]) expect(output).not.toContain(secret)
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

    const fresh = new Browser()
    expect(await fresh.signIn()).toBe('/')
    expect(await fresh.userId()).toBe(userId)
    const rows = await getDb().collection('accounts').find(key).toArray()
    expect(rows).toEqual([{ ...orphan, userId: new ObjectId(userId) }])
  })
})

describe('each person signs in with one Twitch account', () => {
  const REFUSED = '/signin?error=AccountNotLinked'
  const LINK_REFUSED = { step: 'link-account', errors: ['AccountNotLinked'] }
  const LOAD_REFUSED = { step: 'load-user', errors: ['AccountNotLinked'] }
  const STALE_TOKEN = 'stale-token'

  interface SignedIn {
    readonly person: Required<FakePerson>
    readonly browser: Browser
    readonly userId: string
    readonly creatorId: string
  }

  async function creatorIdOf(userId: string | undefined): Promise<string> {
    const creator = await collections().creators.findOne({ userId })
    return creator!._id.toHexString()
  }

  async function signedIn(person = newPerson()): Promise<SignedIn> {
    fakeTwitch(person)
    const browser = new Browser()
    expect(await browser.signIn()).toBe('/')
    const userId = (await browser.userId())!
    return { person, browser, userId, creatorId: await creatorIdOf(userId) }
  }

  const accountRow = (person: FakePerson, userId: string): Document => ({
    userId: new ObjectId(userId),
    type: 'oidc',
    provider: 'twitch',
    providerAccountId: person.id,
  })

  /** Every stored row about these people, tokens and scopes included. */
  async function storedAbout(owner: SignedIn, ...others: FakePerson[]): Promise<Document[][]> {
    const people = [owner.person, ...others]
    const ids = people.map(({ id }) => id)
    const emails = people.map(({ email }) => email)
    const db = getDb()
    const users = await db
      .collection('users')
      .find({ email: { $in: emails } })
      .toArray()
    const userIds = [owner.userId, ...users.map(({ _id }) => _id.toHexString())]
    const accounts = { $or: [{ providerAccountId: { $in: ids } }, { userId: users[0]?._id }] }
    const channels = { $or: [{ externalId: { $in: ids } }, { creatorId: owner.creatorId }] }
    return [
      users,
      await db.collection('accounts').find(accounts).toArray(),
      await db
        .collection('creators')
        .find({ userId: { $in: userIds } })
        .toArray(),
      await db.collection('platformAccounts').find(channels).toArray(),
    ]
  }

  /** Signs `person` in on the owner's browser; nothing stored and nobody signed in may change. */
  async function expectNothingChanged(
    owner: SignedIn,
    person: FakePerson,
    landsOn: string,
  ): Promise<void> {
    const before = await storedAbout(owner, person)
    const signInEvent = vi.spyOn(authConfig.events!, 'signIn' as never)
    fakeTwitch(person)

    expect(await owner.browser.signIn()).toBe(landsOn)

    expect(signInEvent).not.toHaveBeenCalled()
    expect(await storedAbout(owner, person)).toEqual(before)
    expect(await owner.browser.userId()).toBe(owner.userId)
    expect(await owner.browser.session()).toMatchObject({ user: { email: owner.person.email } })
  }

  it('keeps the signed-in person as they are when another Twitch account comes back', async () => {
    const owner = await signedIn()

    await expectNothingChanged(owner, newPerson(), REFUSED)

    expect(loggedLines()).toEqual([LINK_REFUSED])
  })

  it('reconnects an expired channel only with its own Twitch account', async () => {
    const owner = await signedIn()
    const { platformAccounts } = collections()
    const channel = { creatorId: owner.creatorId, platform: 'twitch' as const }
    await platformAccounts.updateOne(channel, {
      $set: { status: 'reauth_required', accessToken: STALE_TOKEN, scopes: [] },
    })

    await expectNothingChanged(owner, newPerson(), REFUSED)

    const tokens = fakeTwitch(owner.person)
    expect(await owner.browser.signIn()).toBe('/')
    expect(authConfig.events!.signIn).toHaveBeenCalledTimes(1)
    const renewed = await platformAccounts.findOne(channel)
    expect(renewed).toMatchObject({ status: 'active', externalId: owner.person.id })
    expect(renewed?.scopes).not.toEqual([])
    expect(decryptToken(renewed!.accessToken)).toBe(tokens.access)
  })

  it('gives the other person their own account in their own browser', async () => {
    const owner = await signedIn()
    const other = newPerson()
    await expectNothingChanged(owner, other, REFUSED)

    const own = await signedIn(other)

    expect(own.userId).not.toBe(owner.userId)
    expect(own.creatorId).not.toBe(owner.creatorId)
    const channels = await collections()
      .platformAccounts.find({ creatorId: own.creatorId })
      .toArray()
    expect(channels.map(({ externalId }) => externalId)).toEqual([other.id])
    expect(await own.browser.session()).toMatchObject({ user: { email: other.email } })
  })

  it('keeps two people apart when one signs in on the other one’s browser', async () => {
    const owner = await signedIn()
    const other = await signedIn()

    await expectNothingChanged(owner, other.person, '/signin?error=OAuthAccountNotLinked')

    expect(loggedLines()).toEqual([{ step: 'link-account', errors: ['OAuthAccountNotLinked'] }])
  })

  it('goes by the link, whatever channel is stored', async () => {
    const owner = await signedIn()
    const other = newPerson()
    const accounts = getDb().collection('accounts')
    await accounts.deleteMany({ providerAccountId: owner.person.id })
    await accounts.insertOne(accountRow(owner.person, owner.userId))
    await collections().platformAccounts.updateOne(
      { creatorId: owner.creatorId },
      { $set: { externalId: other.id } },
    )

    await expectNothingChanged(owner, other, REFUSED)

    expect((await signedIn(owner.person)).userId).toBe(owner.userId)
  })

  // Such rows keep an index from being built, so a deploy can meet them for good.
  describe.each([
    ['neither index on accounts', [ACCOUNT_INDEX, USER_INDEX]],
    ['only the one that allows an account once', [USER_INDEX]],
  ])('with links stored earlier, and %s', (_label, missing) => {
    beforeAll(async () => {
      for (const name of missing) await getDb().collection('accounts').dropIndex(name)
    })
    afterAll(async () => {
      await getDb().collection('accounts').deleteMany({})
      await ensureIndexes()
    })

    it('opens an account with the Twitch account the person started with', async () => {
      const owner = await signedIn()
      const later = newPerson()
      await getDb().collection('accounts').insertOne(accountRow(later, owner.userId))
      // The oldest link decides, not the stored channel.
      await collections().platformAccounts.updateOne(
        { creatorId: owner.creatorId },
        { $set: { externalId: later.id } },
      )
      const before = await storedAbout(owner, later)
      fakeTwitch(later)
      const fresh = new Browser()

      expect(await fresh.signIn()).toBe(REFUSED)

      expect(await fresh.session()).toBeNull()
      expect(await storedAbout(owner, later)).toEqual(before)
      expect(loggedLines()).toEqual([LOAD_REFUSED])
      await expectNothingChanged(owner, later, REFUSED)
      expect((await signedIn(owner.person)).userId).toBe(owner.userId)
    })

    it('passes over links of deleted users, whatever they had linked first', async () => {
      const person = newPerson()
      const gone = idFrom(60).toHexString()
      await getDb()
        .collection('accounts')
        .insertMany([accountRow(newPerson(), gone), accountRow(person, gone)])

      const { browser, userId } = await signedIn(person)

      expect(userId).not.toBe(gone)
      expect(await browser.signIn()).toBe('/')
      expect(await browser.userId()).toBe(userId)
    })

    it.runIf(missing.includes(ACCOUNT_INDEX))(
      'finds the account a person started with among their links',
      async () => {
        const owner = await signedIn()
        const other = newPerson()
        await getDb().collection('accounts').insertOne(accountRow(other, owner.userId))
        const own = await leaveUnlinkedUser(other.email, 30)
        await getDb().collection('accounts').insertOne(accountRow(other, own.toHexString()))

        expect((await signedIn(other)).userId).toBe(own.toHexString())
      },
    )
  })

  describe('for a signed-in person whose link is missing', () => {
    async function withoutLink(): Promise<SignedIn> {
      const owner = await signedIn()
      await getDb().collection('accounts').deleteMany({ providerAccountId: owner.person.id })
      return owner
    }
    const linksOf = async ({ userId }: SignedIn): Promise<string[]> => {
      const rows = await getDb()
        .collection('accounts')
        .find({ userId: new ObjectId(userId) })
        .toArray()
      return rows.map(({ providerAccountId }) => providerAccountId as string)
    }

    it('links the account of their channel again', async () => {
      const owner = await withoutLink()

      fakeTwitch(owner.person)
      expect(await owner.browser.signIn()).toBe('/')

      expect(await linksOf(owner)).toEqual([owner.person.id])
      expect((await signedIn(owner.person)).userId).toBe(owner.userId)
    })

    it('refuses an account that is not the one of their channel', async () => {
      const owner = await withoutLink()

      await expectNothingChanged(owner, newPerson(), REFUSED)

      expect(loggedLines()).toEqual([LINK_REFUSED])
    })

    /** Lets the second sign-in finish while the first is about to store its link. */
    function overtake(
      second: () => Promise<string>,
      method: 'insertOne' | 'updateOne' = 'insertOne',
    ): () => Promise<string> | undefined {
      const real = Collection.prototype[method] as (...args: unknown[]) => unknown
      let overtaker: Promise<string> | undefined
      vi.spyOn(Collection.prototype, method).mockImplementation(async function (
        this: Collection,
        ...args: unknown[]
      ) {
        if (this.collectionName === 'accounts' && !overtaker) {
          overtaker = second()
          await overtaker
        }
        return real.apply(this, args)
      } as never)
      return () => overtaker
    }

    // The new row's `_id` settles these, so a deploy without the index is safe too.
    describe.each([
      ['with', []],
      ['without', [USER_INDEX]],
    ])('%s the index by user', (_label, missing) => {
      beforeAll(async () => {
        for (const name of missing) await getDb().collection('accounts').dropIndex(name)
      })
      afterAll(async () => {
        await getDb().collection('accounts').deleteMany({})
        await ensureIndexes()
      })

      it('links one of two new accounts that arrive at once', async () => {
        const owner = await withoutLink()
        await collections().platformAccounts.deleteMany({ creatorId: owner.creatorId })
        const [first, second] = [newPerson(), newPerson()]
        const overtaker = overtake(() => {
          fakeTwitch(second)
          return owner.browser.signIn()
        })
        fakeTwitch(first)

        expect(await owner.browser.signIn()).toBe(REFUSED)

        expect(await overtaker()).toBe('/')
        expect(await linksOf(owner)).toEqual([second.id])
        expect(loggedLines()).toEqual([LINK_REFUSED])
      })

      it('accepts the same account twice at once', async () => {
        const owner = await withoutLink()
        const overtaker = overtake(() => owner.browser.signIn())
        fakeTwitch(owner.person)

        expect(await owner.browser.signIn()).toBe('/')

        expect(await overtaker()).toBe('/')
        expect(await linksOf(owner)).toEqual([owner.person.id])
      })
    })

    // Taking over the row of a deleted user keeps that row's id, so only the
    // index by user can refuse the other link.
    it.each([
      ['a new one is stored second', 'insertOne'],
      ['the row of a deleted user is taken over second', 'updateOne'],
    ] as const)('links one of two accounts at once when %s', async (_label, method) => {
      const owner = await withoutLink()
      await collections().platformAccounts.deleteMany({ creatorId: owner.creatorId })
      const [fresh, orphaned] = [newPerson(), newPerson()]
      const orphan = accountRow(orphaned, idFrom(60).toHexString())
      await getDb().collection('accounts').insertOne(orphan)
      const [first, second] = method === 'insertOne' ? [fresh, orphaned] : [orphaned, fresh]
      const overtaker = overtake(() => {
        fakeTwitch(second)
        return owner.browser.signIn()
      }, method)
      fakeTwitch(first)

      expect(await owner.browser.signIn()).toBe(REFUSED)

      expect(await overtaker()).toBe('/')
      expect(await linksOf(owner)).toEqual([second.id])
      expect(loggedLines()).toEqual([LINK_REFUSED])
    })
  })

  it.each([
    ['load-user', 'find', 'accounts'],
    ['link-account', 'findOne', 'accounts'],
    ['link-account', 'findOne', 'creators'],
    ['link-account', 'findOne', 'platformAccounts'],
  ] as const)('links nothing when the %s check fails on %s %s', async (step, method, name) => {
    const owner = await signedIn()
    // Without this the first check already settles it and the later ones never run.
    if (name !== 'accounts') {
      await getDb().collection('accounts').deleteMany({ providerAccountId: owner.person.id })
    }
    const other = newPerson()
    const before = await storedAbout(owner, other)
    fakeTwitch(other)
    breakDatabase(method, name)

    expect(await owner.browser.signIn()).toBe('/signin?error=Configuration')

    vi.restoreAllMocks()
    expect(await storedAbout(owner, other)).toEqual(before)
    expect(await owner.browser.userId()).toBe(owner.userId)
  })

  it('signs nobody in when the oldest link cannot be read', async () => {
    const { person } = await signedIn()
    breakDatabase('findOne', 'accounts')
    const browser = new Browser()

    expect(await browser.signIn()).toBe('/signin?error=Configuration')

    expect(await browser.session()).toBeNull()
    expect(loggedLines()).toEqual([{ step: 'load-user', errors: ['MongoServerSelectionError'] }])
    expect(await usersWith(person.email)).toHaveLength(1)
  })
})
