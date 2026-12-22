// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { MongoServerSelectionError } from 'mongodb'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { logger } from '@/lib/logger'
import { SwitchableServer } from '../../helpers/switchable-server'
import { server as msw } from '../../mocks/server'

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }))
vi.mock('next-auth', () => ({ default: vi.fn(() => ({})) }))
vi.mock('@/lib/provision', () => ({ provisionCreator: vi.fn() }))
vi.mock('@/lib/connections/twitch-sync', () => ({ syncTwitchAccount: vi.fn() }))

const SELECTION_LIMIT_MS = 5_000
const SLACK_MS = 1_500
const RETRY_MS = 1_000
const TEST_TIMEOUT_MS = 60_000

let server: SwitchableServer
let db: typeof import('@/db')
let readSession: () => Promise<unknown>

// A failed session read also logs its own sign-in line; this suite counts the client's.
const databaseLines = (): readonly unknown[][] =>
  vi.mocked(logger.error).mock.calls.filter(([, message]) => message === 'Database unreachable')

const readCreator = (): Promise<unknown> => db.collections().creators.findOne({ userId: 'nobody' })

beforeAll(async () => {
  msw.close() // it wraps every socket, and this suite is about real ones
  server = await new SwitchableServer(Number(new URL(process.env.MONGODB_URI!).port)).reserve()
  vi.stubEnv('MONGODB_URI', `mongodb://127.0.0.1:${server.port}/`)
  db = await import('@/db')
  const { authConfig } = await import('@/lib/auth')
  readSession = async () => authConfig.adapter!.getSessionAndUser!(randomUUID())
})

beforeEach(() => vi.mocked(logger.error).mockClear())

afterAll(async () => {
  await db.getClient().close()
  await server.down()
  vi.unstubAllEnvs()
  msw.listen() // the shared setup closes it
})

// One process and one address throughout, in order: the point is what an
// instance does next, after the database it depends on comes and goes.
describe('getClient while the database comes and goes', () => {
  it(
    'fails within the limit, then recovers in the same process',
    async () => {
      const stale = db.getClient()

      const started = performance.now()
      const down = await Promise.allSettled([readCreator(), readSession(), readCreator()])
      expect(performance.now() - started).toBeLessThan(SELECTION_LIMIT_MS + SLACK_MS)
      expect(down.map((result) => result.status)).toEqual(['rejected', 'rejected', 'rejected'])
      expect(databaseLines()).toHaveLength(1)
      await expect(stale.db().command({ ping: 1 })).rejects.toThrow('Topology is closed')

      await server.up()

      await expect(readSession()).resolves.toBeNull()
      await expect(readCreator()).resolves.toBeNull()
      expect(db.getClient()).not.toBe(stale)
    },
    TEST_TIMEOUT_MS,
  )

  it('shares one healthy client between concurrent requests', async () => {
    const healthy = db.getClient()
    const opened = vi.fn()
    healthy.on('topologyOpening', opened)

    await Promise.all(Array.from({ length: 5 }, () => Promise.all([readCreator(), readSession()])))

    expect(db.getClient()).toBe(healthy)
    expect(opened).not.toHaveBeenCalled()
  })

  it(
    'keeps the client through a loss that no operation met, and logs nothing',
    async () => {
      const healthy = db.getClient()

      const lost = new Promise((resolve) => healthy.once('serverHeartbeatFailed', resolve))
      await server.down()
      await lost
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS))
      await server.up()

      // The driver retried at once, and with no operation to hurry it looks
      // again only after its 10 s heartbeat: until then it takes the database
      // for lost.
      await new Promise((resolve) => setTimeout(resolve, SELECTION_LIMIT_MS + SLACK_MS))
      await expect(readCreator()).resolves.toBeNull()
      expect(db.getClient()).toBe(healthy)
      expect(logger.error).not.toHaveBeenCalled()
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'keeps the client through long losses and logs each of them once',
    async () => {
      const healthy = db.getClient()

      await server.down()
      await expect(readCreator()).rejects.toThrow(MongoServerSelectionError)
      await expect(readSession()).rejects.toThrow(MongoServerSelectionError)
      expect(databaseLines()).toEqual([
        [
          expect.objectContaining({
            step: 'outage',
            failures: { 'MongoNetworkError:ECONNREFUSED': 1 },
          }),
          'Database unreachable',
        ],
      ])

      await server.up()
      await expect(readCreator()).resolves.toBeNull()

      await server.down()
      await expect(readCreator()).rejects.toThrow(MongoServerSelectionError)
      expect(databaseLines()).toHaveLength(2)

      await server.up()
      await expect(readCreator()).resolves.toBeNull()
      expect(db.getClient()).toBe(healthy)
    },
    TEST_TIMEOUT_MS,
  )

  it('replaces a client that was closed', async () => {
    const closed = db.getClient()
    await closed.close()

    await expect(readCreator()).resolves.toBeNull()
    expect(db.getClient()).not.toBe(closed)
    expect(logger.error).not.toHaveBeenCalled()
  })
})
