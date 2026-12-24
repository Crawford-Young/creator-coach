// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { MongoDBAdapter } from '@auth/mongodb-adapter'
import { MongoServerError, ObjectId } from 'mongodb'
import type { Adapter } from 'next-auth/adapters'
import { describe, expect, it } from 'vitest'
import { getClient, getDb } from '@/db'
import { env } from '@/env'
import { signInAdapter } from '@/lib/auth-adapter'

// @auth/mongodb-adapter declares `mongodb: ^6` as its peer, and this repo runs
// driver 7. The adapter is what stands between a sign-in and a session, so every
// method database-strategy Auth.js calls runs here against a real server.
const adapter = MongoDBAdapter(getClient, { databaseName: env.MONGODB_DB })

const SESSION_LIFETIME_MS = 60_000

function newUser(): { id: string; name: string; email: string; emailVerified: null } {
  return {
    id: randomUUID(),
    name: 'Adapter User',
    email: `${randomUUID()}@example.com`,
    emailVerified: null,
  }
}

describe('MongoDBAdapter on the installed mongodb driver', () => {
  it('creates a user and reads it back by id and by email', async () => {
    const data = newUser()

    const user = await adapter.createUser!(data)

    expect(user.id).toMatch(/^[0-9a-f]{24}$/)
    await expect(adapter.getUser!(user.id)).resolves.toMatchObject({
      id: user.id,
      email: data.email,
    })
    await expect(adapter.getUserByEmail!(data.email)).resolves.toMatchObject({ id: user.id })
  })

  it('returns null for a user, account and session that do not exist', async () => {
    await expect(adapter.getUser!(new ObjectId().toHexString())).resolves.toBeNull()
    await expect(
      adapter.getUserByAccount!({ provider: 'twitch', providerAccountId: randomUUID() }),
    ).resolves.toBeNull()
    await expect(adapter.getSessionAndUser!(randomUUID())).resolves.toBeNull()
  })

  it('updates a user in place', async () => {
    const user = await adapter.createUser!(newUser())

    const updated = await adapter.updateUser!({ id: user.id, name: 'Renamed' })

    expect(updated).toMatchObject({ id: user.id, email: user.email, name: 'Renamed' })
  })

  it('links an account, finds the user through it, and unlinks it', async () => {
    const user = await adapter.createUser!(newUser())
    const key = { provider: 'twitch', providerAccountId: randomUUID() }

    await adapter.linkAccount!({ ...key, userId: user.id, type: 'oidc' })

    const stored = await getDb().collection('accounts').findOne(key)
    expect(stored?.userId).toBeInstanceOf(ObjectId)
    await expect(adapter.getUserByAccount!(key)).resolves.toMatchObject({ id: user.id })

    await adapter.unlinkAccount!(key)
    await expect(adapter.getUserByAccount!(key)).resolves.toBeNull()
  })

  it('creates, reads, extends and deletes a session', async () => {
    const user = await adapter.createUser!(newUser())
    const sessionToken = randomUUID()
    const expires = new Date(Date.now() + SESSION_LIFETIME_MS)

    await adapter.createSession!({ sessionToken, userId: user.id, expires })

    const found = await adapter.getSessionAndUser!(sessionToken)
    expect(found?.user.id).toBe(user.id)
    expect(found?.session).toMatchObject({ sessionToken, userId: user.id, expires })

    const later = new Date(expires.getTime() + SESSION_LIFETIME_MS)
    await adapter.updateSession!({ sessionToken, expires: later })
    const extended = await adapter.getSessionAndUser!(sessionToken)
    expect(extended?.session.expires).toEqual(later)

    await adapter.deleteSession!(sessionToken)
    await expect(adapter.getSessionAndUser!(sessionToken)).resolves.toBeNull()
  })
})

describe('signInAdapter linking an account', () => {
  const base = adapter as Required<Adapter>
  const signIn = signInAdapter(base)
  const newLink = (userId: string) => ({
    userId,
    type: 'oidc' as const,
    provider: 'twitch',
    providerAccountId: randomUUID(),
  })
  const rowsOf = ({ providerAccountId }: { providerAccountId: string }) =>
    getDb().collection('accounts').find({ providerAccountId }).toArray()
  const serverError = (code: number, keyPattern: object) =>
    new MongoServerError({ code, keyPattern })
  const ACCOUNT_KEY = { provider: 1, providerAccountId: 1 }

  it('points each user that lost its account at its own winner', async () => {
    const winners = await Promise.all([1, 2, 3].map(() => signIn.createUser!(newUser())))
    const links = winners.map(({ id }) => newLink(id))
    for (const link of links) await signIn.linkAccount!(link)
    const losers = await Promise.all([1, 2, 3].map(() => signIn.createUser!(newUser())))

    await Promise.all(
      losers.map(({ id }, i) => signIn.linkAccount!({ ...newLink(id), ...links[i], userId: id })),
    )

    expect(losers).toEqual(winners)
  })

  it('accepts the same link twice, as two tabs of one signed-in person send it', async () => {
    const { id } = await base.createUser(newUser())
    const link = newLink(id)

    await signIn.linkAccount!(link)
    await signIn.linkAccount!(link)

    expect(await rowsOf(link)).toHaveLength(1)
  })

  it('links again when the row in the way is gone before it is read', async () => {
    const { id } = await base.createUser(newUser())
    const link = newLink(id)
    let calls = 0
    const linkAccount: typeof base.linkAccount = async (data) => {
      calls += 1
      if (calls === 1) throw serverError(11000, ACCOUNT_KEY)
      await base.linkAccount(data)
    }

    await signInAdapter({ ...base, linkAccount }).linkAccount!(link)

    expect(await rowsOf(link)).toMatchObject([{ userId: new ObjectId(id) }])
  })

  it('accepts the link again when it is a row that moved to the person', async () => {
    const { id } = await base.createUser(newUser())
    const link = newLink(id)
    // A moved row keeps its own id, so the refusal names the account instead.
    const moved = { ...link, _id: new ObjectId(), userId: new ObjectId(id) }
    await getDb().collection('accounts').insertOne(moved)

    await signIn.linkAccount!(link)

    expect(await rowsOf(link)).toEqual([moved])
  })

  it('leaves the row of a deleted user with whoever takes it during the lookup', async () => {
    const winner = await signIn.createUser!(newUser())
    const link = newLink(winner.id)
    const orphan = { ...link, userId: new ObjectId() }
    await getDb().collection('accounts').insertOne(orphan)
    let isTaken = false
    const getUser: typeof base.getUser = async (id) => {
      const user = await base.getUser(id)
      if (!user && !isTaken) {
        isTaken = true
        await signIn.linkAccount!(link)
      }
      return user
    }
    const late = signInAdapter({ ...base, getUser })
    const loser = await late.createUser!(newUser())

    await late.linkAccount!({ ...link, userId: loser.id })

    expect(isTaken).toBe(true)
    expect(loser).toEqual(winner)
    expect(await rowsOf(link)).toMatchObject([{ userId: new ObjectId(winner.id) }])
  })

  it('leaves the row with its owner when the owner cannot be read', async () => {
    const winner = await signIn.createUser!(newUser())
    const link = newLink(winner.id)
    await signIn.linkAccount!(link)
    const error = new Error('connection lost')
    const failing = signInAdapter({ ...base, getUser: () => Promise.reject(error) })
    const loser = await failing.createUser!(newUser())

    await expect(failing.linkAccount!({ ...link, userId: loser.id })).rejects.toBe(error)

    expect(await rowsOf(link)).toMatchObject([{ userId: new ObjectId(winner.id) }])
  })

  it.each([
    ['a duplicate key on another index', serverError(11000, { email: 1 })],
    ['another server error', serverError(13, ACCOUNT_KEY)],
  ])('fails on %s, and signs nobody in as the owner', async (_label, error) => {
    const winner = await signIn.createUser!(newUser())
    const link = newLink(winner.id)
    await signIn.linkAccount!(link)
    const linkAccount = async (): Promise<void> => {
      throw error
    }
    const failing = signInAdapter({ ...base, linkAccount })
    const loser = await failing.createUser!(newUser())
    const { id } = loser

    await expect(failing.linkAccount!({ ...link, userId: id })).rejects.toBe(error)

    expect(loser.id).toBe(id)
  })
})
