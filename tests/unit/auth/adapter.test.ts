// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { MongoDBAdapter } from '@auth/mongodb-adapter'
import { ObjectId } from 'mongodb'
import { describe, expect, it } from 'vitest'
import { getClient, getDb } from '@/db'
import { env } from '@/env'

// @auth/mongodb-adapter declares `mongodb: ^6` as its peer, and this repo runs
// driver 7. The adapter is what stands between a sign-in and a session, so every
// method database-strategy Auth.js calls runs here against a real server.
const adapter = MongoDBAdapter(getClient(), { databaseName: env.MONGODB_DB })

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
