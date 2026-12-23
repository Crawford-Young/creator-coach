// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { ObjectId } from 'mongodb'
import { afterAll, expect, it, vi } from 'vitest'
import { getDb } from '@/db'
import { Browser, fakeTwitch } from '../../helpers/fake-twitch'

// Its own database, where nothing built the indexes: a deploy goes on without
// them when the database cannot be reached.
vi.hoisted(() => {
  process.env.MONGODB_DB = `signin-no-index-${process.pid}`
})

afterAll(() => getDb().dropDatabase())

it('finds the living user behind an account row whose user is gone', async () => {
  const id = randomUUID()
  fakeTwitch({ id, email: `${id}@example.test`, name: 'Streamer' })
  const accounts = getDb().collection('accounts')
  const browser = new Browser()
  expect(await browser.signIn()).toBe('/')
  const userId = await browser.userId()
  const key = { provider: 'twitch', providerAccountId: id }
  // Older than the living one, so it is read first.
  await accounts.insertOne({ _id: ObjectId.createFromTime(1), userId: new ObjectId(), ...key })
  const before = await accounts.find(key).toArray()

  expect(await browser.signIn()).toBe('/')
  const elsewhere = new Browser()
  expect(await elsewhere.signIn()).toBe('/')

  expect(await elsewhere.userId()).toBe(userId)
  expect(before).toHaveLength(2)
  expect(await accounts.find(key).toArray()).toEqual(before)
})
