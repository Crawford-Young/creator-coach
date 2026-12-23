// @vitest-environment node
import { randomUUID } from 'node:crypto'
import {
  Collection,
  MongoClient,
  MongoServerError,
  MongoServerSelectionError,
  type Db,
} from 'mongodb'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { server as msw } from '../../mocks/server'

const KEY = { creatorId: 1, platform: 1 } as const
const REFUSAL = {
  name: 'CollectionNotWritableError',
  message: 'platformAccounts lacks the unique index its writes rely on: run `just db-indexes`',
}
const SERVER_TIMEOUT_MS = 60_000

let assertWritable: (typeof import('@/db/writable'))['assertWritable']
let hasUniqueIndex: (typeof import('@/db/writable'))['hasUniqueIndex']
let client: MongoClient
let db: Db
const cleanups: (() => Promise<unknown>)[] = []

/** A database and a process memory of its own for every test. */
async function connect(uri: string): Promise<void> {
  const name = `writable-${randomUUID().slice(0, 8)}`
  vi.stubEnv('MONGODB_URI', uri)
  vi.stubEnv('MONGODB_DB', name)
  vi.stubGlobal('mongoClient', undefined) // where src/db keeps its client
  vi.resetModules()
  ;({ assertWritable, hasUniqueIndex } = await import('@/db/writable'))
  const { getClient } = await import('@/db')
  const app = getClient()
  client = new MongoClient(uri)
  db = client.db(name)
  const opened = { client, db }
  cleanups.push(() => app.close())
  cleanups.push(async () => {
    await opened.db.dropDatabase()
    await opened.client.close()
  })
}

const SHARED_URI = process.env.MONGODB_URI!
beforeEach(() => connect(SHARED_URI))
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('assertWritable', () => {
  it('refuses a missing collection, and creates nothing', async () => {
    await expect(assertWritable('platformAccounts')).rejects.toMatchObject(REFUSAL)
    expect(await db.listCollections().toArray()).toEqual([])
  })

  it.each([
    ['not unique', KEY, {}],
    ['on other keys', { creatorId: 1 }, { unique: true }],
    ['in another key order', { platform: 1, creatorId: 1 }, { unique: true }],
    ['sparse', KEY, { unique: true, sparse: true }],
    ['partial', KEY, { unique: true, partialFilterExpression: { platform: 'twitch' } }],
  ] as const)('refuses an index that is %s', async (_, key, options) => {
    await db.collection('platformAccounts').createIndex(key, options)

    await expect(assertWritable('platformAccounts')).rejects.toMatchObject(REFUSAL)
  })

  it('picks up a later fix, then remembers the pass for that collection only', async () => {
    await expect(assertWritable('platformAccounts')).rejects.toMatchObject(REFUSAL)
    await db.collection('platformAccounts').createIndex(KEY, { unique: true })
    await assertWritable('platformAccounts')
    await db.collection('platformAccounts').dropIndexes()

    await assertWritable('platformAccounts')
    await expect(assertWritable('platformAccounts', 'contentItems')).rejects.toMatchObject({
      name: REFUSAL.name,
    })
  })

  it('accepts a listed index when the server refuses the stats, and asks again next time', async () => {
    await db.collection('platformAccounts').createIndex(KEY, { unique: true })
    const stats = vi.spyOn(Collection.prototype, 'aggregate').mockImplementation(() => {
      throw new MongoServerError({ message: 'not allowed', code: 8000 })
    })

    await assertWritable('platformAccounts')
    await assertWritable('platformAccounts')

    expect(stats).toHaveBeenCalledTimes(2)
    stats.mockRestore()
  })

  it('passes an outage through as itself', async () => {
    await connect('mongodb://127.0.0.1:1/?serverSelectionTimeoutMS=300')
    cleanups.pop() // nothing there to drop

    await expect(assertWritable('platformAccounts')).rejects.toMatchObject({
      name: MongoServerSelectionError.name,
    })
  }, 20_000)

  it(
    'refuses an index still being built, which is listed but not enforced yet',
    async () => {
      msw.close() // it wraps every socket
      cleanups.push(async () => msw.listen()) // the shared setup closes it
      const mongod = await MongoMemoryServer.create({
        instance: { args: ['--setParameter', 'enableTestCommands=1'] },
      })
      cleanups.push(() => mongod.stop())
      await connect(mongod.getUri())
      const failPoint = (mode: string): Promise<unknown> =>
        client.db('admin').command({ configureFailPoint: 'hangAfterStartingIndexBuild', mode })
      await db.collection('platformAccounts').insertOne({ creatorId: 'a', platform: 'twitch' })
      await failPoint('alwaysOn')
      const build = db.collection('platformAccounts').createIndex(KEY, { unique: true })
      await vi.waitFor(async () => {
        expect(await db.collection('platformAccounts').indexes()).toHaveLength(2)
      }, 5_000)

      await expect(assertWritable('platformAccounts')).rejects.toMatchObject(REFUSAL)

      await failPoint('off')
      await build
      await assertWritable('platformAccounts')
    },
    SERVER_TIMEOUT_MS,
  )
})

describe('hasUniqueIndex', () => {
  it('asks the database every time, so an index that is gone counts as gone', async () => {
    const accounts = db.collection('accounts')
    const key = { provider: 1, providerAccountId: 1 } as const
    expect(await hasUniqueIndex('accounts')).toBe(false)
    await accounts.createIndex(key, { unique: true })
    expect(await hasUniqueIndex('accounts')).toBe(true)

    await accounts.dropIndexes()
    await accounts.createIndex(key)

    expect(await hasUniqueIndex('accounts')).toBe(false)
  })

  it('counts a listed index as there when the server refuses the stats', async () => {
    await db
      .collection('accounts')
      .createIndex({ provider: 1, providerAccountId: 1 }, { unique: true })
    const stats = vi.spyOn(Collection.prototype, 'aggregate').mockImplementation(() => {
      throw new MongoServerError({ message: 'not allowed', code: 8000 })
    })

    expect(await hasUniqueIndex('accounts')).toBe(true)

    expect(stats).toHaveBeenCalledTimes(1)
    stats.mockRestore()
  })
})
