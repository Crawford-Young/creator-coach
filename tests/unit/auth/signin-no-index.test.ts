// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { Collection, MongoServerError, ObjectId, type Document } from 'mongodb'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDb } from '@/db'
import { logger } from '@/lib/logger'
import { Browser, fakeTwitch, type FakePerson } from '../../helpers/fake-twitch'

// Its own database, because a deploy goes on when the unique index on accounts
// cannot be built. Sign-in then does what it did before that index existed:
// every test here also passes on the version without it.
vi.hoisted(() => {
  process.env.MONGODB_DB = `signin-no-index-${process.pid}`
})

const ACCOUNT_KEY = { provider: 1, providerAccountId: 1 } as const

/** Without an email, so that two first sign-ins at once cannot see each other. */
function newPerson(): FakePerson {
  const id = randomUUID()
  return { id, name: `Streamer ${id}` }
}

const accounts = (): Collection => getDb().collection('accounts')
const keyOf = ({ id }: FakePerson): Document => ({ provider: 'twitch', providerAccountId: id })
const rowsOf = (person: FakePerson): Promise<Document[]> =>
  accounts().find(keyOf(person)).sort({ _id: 1 }).toArray()

/** A user made earlier, or the id of one that is gone. */
async function storeUser({ name }: FakePerson, isGone = false): Promise<ObjectId> {
  const _id = new ObjectId()
  if (!isGone) await getDb().collection('users').insertOne({ _id, name })
  return _id
}

/** Account rows for one person, oldest first, each with the user it names. */
async function storeRows(person: FakePerson, ...users: ObjectId[]): Promise<Document[]> {
  await accounts().insertMany(
    users.map((userId) => ({ _id: new ObjectId(), userId, type: 'oidc', ...keyOf(person) })),
  )
  return rowsOf(person)
}

async function signIn(person: FakePerson): Promise<string | undefined> {
  fakeTwitch(person)
  const browser = new Browser()
  expect(await browser.signIn()).toBe('/')
  return browser.userId()
}

async function storeTwice(): Promise<void> {
  const person = newPerson()
  await storeRows(person, await storeUser(person), await storeUser(person))
  await expect(accounts().createIndex(ACCOUNT_KEY, { unique: true })).rejects.toMatchObject({
    code: 11000,
  })
}

beforeEach(() => getDb().dropDatabase())
afterEach(() => vi.restoreAllMocks())
afterAll(() => getDb().dropDatabase())

describe.each([
  ['missing', async () => {}],
  ['not unique', () => accounts().createIndex(ACCOUNT_KEY)],
  ['kept out by rows stored twice', storeTwice],
])('with the index on accounts %s', (_state, prepare) => {
  beforeEach(prepare)

  it('signs a new person in, and the same user in again', async () => {
    const person = newPerson()

    const userId = await signIn(person)
    const rows = await rowsOf(person)

    expect(await signIn(person)).toBe(userId)
    expect(rows).toMatchObject([{ userId: new ObjectId(userId) }])
    expect(await rowsOf(person)).toEqual(rows)
  })

  it('signs a returning person in as who they are', async () => {
    const person = newPerson()
    const owner = await storeUser(person)
    const rows = await storeRows(person, owner)

    expect(await signIn(person)).toBe(owner.toHexString())

    expect(await rowsOf(person)).toEqual(rows)
  })

  it('makes two users of two first sign-ins at once, then keeps to the older row', async () => {
    const person = newPerson()
    fakeTwitch(person)
    const bothFoundNobody = Promise.withResolvers<void>()
    const real = Collection.prototype.insertOne
    let made = 0
    vi.spyOn(Collection.prototype, 'insertOne').mockImplementation(async function (
      this: Collection,
      doc,
    ) {
      if (this.collectionName === 'users') {
        made += 1
        if (made === 2) bothFoundNobody.resolve()
        await bothFoundNobody.promise
      }
      return real.call(this, doc)
    })
    const pair = [new Browser(), new Browser()]

    expect(await Promise.all(pair.map((browser) => browser.signIn()))).toEqual(['/', '/'])

    const rows = await rowsOf(person)
    const users = await Promise.all(pair.map((browser) => browser.userId()))
    expect(new Set(users).size).toBe(2)
    expect(rows.map(({ userId }) => String(userId)).sort()).toEqual([...users].sort())
    expect(await signIn(person)).toBe(String(rows[0]?.userId))
    expect(await rowsOf(person)).toEqual(rows)
  })

  it('links a new user beside an account row whose user is gone, and leaves that row', async () => {
    const person = newPerson()
    const [orphan] = await storeRows(person, await storeUser(person, true))

    const userId = await signIn(person)

    const rows = await rowsOf(person)
    expect(rows).toEqual([orphan, expect.objectContaining({ userId: new ObjectId(userId) })])
    expect(await signIn(person)).toBe(userId)
    expect(await rowsOf(person)).toEqual(rows)
  })
})

describe('a person whose account is stored twice', () => {
  it.each([
    ['the older one', false, 0],
    ['the one whose user still exists', true, 1],
  ])('signs in as %s, and both rows stay', async (_label, isFirstGone, expected) => {
    const person = newPerson()
    const users = [await storeUser(person, isFirstGone), await storeUser(person)]
    const rows = await storeRows(person, ...users)

    expect(await signIn(person)).toBe(users[expected]?.toHexString())

    expect(await rowsOf(person)).toEqual(rows)
  })
})

// These indexes do refuse the new link. Only the rule that no such row can be
// stored twice allows moving the old one, so without proof it stays.
describe('an account row whose user is gone, when the index cannot be confirmed', () => {
  async function expectUntouched(): Promise<void> {
    const person = newPerson()
    fakeTwitch(person)
    const rows = await storeRows(person, await storeUser(person, true))
    const log = vi.spyOn(logger, 'error')

    expect(await new Browser().signIn()).toBe('/signin?error=Configuration')

    expect(log.mock.calls.map(([fields]) => fields)).toEqual([
      { step: 'link-account', errors: ['MongoServerError 11000'] },
    ])
    expect(await rowsOf(person)).toEqual(rows)
  }

  it('stays when the index covers only some rows', async () => {
    await accounts().createIndex(ACCOUNT_KEY, {
      unique: true,
      partialFilterExpression: { provider: 'twitch' },
    })

    await expectUntouched()
  })

  it.each([
    ['refuses the question', new MongoServerError({ message: 'not allowed', code: 13 })],
    ['does not answer it', new Error('gone')],
  ])('stays when the database %s', async (_label, error) => {
    await accounts().createIndex(ACCOUNT_KEY, { unique: true })
    vi.spyOn(Collection.prototype, 'indexes').mockRejectedValue(error)

    await expectUntouched()
  })
})
