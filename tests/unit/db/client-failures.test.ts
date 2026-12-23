// @vitest-environment node
import dns from 'node:dns'
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net'
import { ReadPreference, type MongoClient } from 'mongodb'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createClient } from '@/db/client'
import { logger } from '@/lib/logger'
import { SwitchableServer } from '../../helpers/switchable-server'
import { server as msw } from '../../mocks/server'

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }))

const TEST_TIMEOUT_MS = 30_000
const USER = 'someone'
const PASSWORD = 'hunter2'
const HOST = 'db.invalid'
// What Atlas answers when the caller's address is not on the access list:
// a fatal TLS alert, internal_error (80).
const TLS_INTERNAL_ERROR_ALERT = Buffer.from([0x15, 0x03, 0x03, 0x00, 0x02, 0x02, 0x50])

const cleanups: (() => unknown)[] = []

// It wraps every socket, and loses the code of a TLS alert on the way.
beforeAll(() => msw.close())
afterAll(() => msw.listen()) // the shared setup closes it

beforeEach(() => vi.mocked(logger.error).mockClear())

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

async function listen(
  onSocket: (socket: Socket) => void,
): Promise<{ server: Server; port: number }> {
  const server = createServer(onSocket)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanups.push(() => server.close())
  return { server, port: (server.address() as AddressInfo).port }
}

function open(uri: string): MongoClient {
  const client = createClient(uri)
  cleanups.push(() => client.close())
  return client
}

const ping = (client: MongoClient): Promise<unknown> => client.db('x').command({ ping: 1 })

/** The one line that was logged, after checking that it gives nothing away. */
function loggedLine(...secrets: (string | number)[]): unknown {
  expect(logger.error).toHaveBeenCalledOnce()
  const [fields, message] = vi.mocked(logger.error).mock.calls[0] as unknown as [object, string]
  const text = JSON.stringify([fields, message])
  for (const secret of ['mongodb', '127.0.0.1', HOST, USER, PASSWORD, ...secrets]) {
    expect(text).not.toContain(String(secret))
  }
  return fields
}

describe('the line logged when the database cannot be reached', () => {
  it(
    'names a refused connection, once for concurrent callers',
    async () => {
      const { port } = await new SwitchableServer(0).reserve()
      const client = open(`mongodb://${USER}:${PASSWORD}@127.0.0.1:${port}/`)

      await Promise.allSettled([client.connect(), client.connect(), ping(client)])

      expect(loggedLine(port)).toEqual({
        step: 'connect',
        error: 'MongoServerSelectionError',
        topology: 'Unknown',
        failures: { 'MongoNetworkError:ECONNREFUSED': 1 },
      })
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'names the TLS alert of a blocked address, counted per server',
    async () => {
      const servers = await Promise.all(
        [1, 2].map(() =>
          listen((socket) => {
            socket.on('error', () => {})
            socket.once('data', () => socket.end(TLS_INTERNAL_ERROR_ALERT))
          }),
        ),
      )
      const hosts = servers.map(({ port }) => `127.0.0.1:${port}`).join(',')

      await expect(
        ping(open(`mongodb://${USER}:${PASSWORD}@${hosts}/?tls=true&replicaSet=rs-secret`)),
      ).rejects.toThrow()

      expect(loggedLine('rs-secret', ...servers.map(({ port }) => port))).toEqual({
        step: 'connect',
        error: 'MongoServerSelectionError',
        topology: 'ReplicaSetNoPrimary',
        failures: { 'MongoNetworkError:ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR': 2 },
      })
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'names a host that does not resolve',
    async () => {
      const failure = Object.assign(new Error(`getaddrinfo ENOTFOUND ${HOST}`), {
        code: 'ENOTFOUND',
      })
      vi.spyOn(dns, 'lookup').mockImplementation(((
        _host: string,
        _options: unknown,
        callback: (error: Error) => void,
      ) => process.nextTick(callback, failure)) as unknown as typeof dns.lookup)

      await expect(ping(open(`mongodb://${USER}:${PASSWORD}@${HOST}/`))).rejects.toThrow()

      expect(loggedLine()).toMatchObject({ failures: { 'MongoNetworkError:ENOTFOUND': 1 } })
    },
    TEST_TIMEOUT_MS,
  )

  it.each(['ENOTFOUND', 'ESERVFAIL', 'ETIMEOUT', 'EAI_AGAIN'])(
    'names a mongodb+srv lookup that fails with %s, before any server is known',
    async (code) => {
      vi.spyOn(dns.promises, 'resolve').mockRejectedValue(
        Object.assign(new Error(`querySrv ${code} _mongodb._tcp.${HOST}`), { code }),
      )

      await expect(
        ping(open(`mongodb+srv://${USER}:${PASSWORD}@cluster.${HOST}/`)),
      ).rejects.toThrow('querySrv')

      expect(loggedLine()).toEqual({
        step: 'connect',
        error: 'Error',
        topology: 'none',
        failures: { [`Error:${code}`]: 1 },
      })
    },
  )

  it(
    'names rejected credentials, once however many operations they fail',
    async () => {
      const server = await MongoMemoryServer.create({ auth: { enable: true } })
      cleanups.push(() => server.stop())
      const { port } = server.instanceInfo!

      const client = open(`mongodb://${USER}:${PASSWORD}@127.0.0.1:${port}/`)
      for (let i = 0; i < 3; i++) {
        await expect(ping(client)).rejects.toThrow('Authentication failed')
      }

      expect(loggedLine(port)).toEqual({
        step: 'login',
        error: 'MongoServerError',
        topology: 'Single',
        failures: { 'MongoServerError:authentication failed': 1 },
      })
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'names a server that never answers, and leaves no socket open to it',
    async () => {
      const sockets = new Set<Socket>()
      const { port } = await listen((socket) => {
        sockets.add(socket)
        socket.on('error', () => {})
        socket.on('close', () => sockets.delete(socket))
        socket.resume()
      })

      await expect(ping(createClient(`mongodb://127.0.0.1:${port}/`))).rejects.toThrow()

      expect(loggedLine(port)).toMatchObject({ step: 'connect', topology: 'Unknown' })
      await vi.waitFor(() => expect(sockets.size).toBe(0))
    },
    TEST_TIMEOUT_MS,
  )
})

it('drops idle sockets, and sets no limit on a slow query', () => {
  expect(open('mongodb://127.0.0.1:1/').options).toMatchObject({
    connectTimeoutMS: 5_000,
    maxIdleTimeMS: 5_000,
    socketTimeoutMS: 0,
  })
})

describe('reads from the primary', () => {
  it.each([
    'readPreference=nearest',
    'maxStalenessSeconds=120',
    'readPreference=secondary&maxStalenessSeconds=120',
    'readPreference=primary&maxStalenessSeconds=120',
    'readPreference=nearest&readPreferenceTags=dc:ny&readPreferenceTags=&maxStalenessSeconds=120',
  ])('although the address says %s', async (options) => {
    const { port } = new URL(process.env.MONGODB_URI!)
    const client = open(`mongodb://127.0.0.1:${port}/?${options}`)

    expect({ ...client.db('x').readPreference }).toEqual({ ...ReadPreference.primary, tags: [] })
    await expect(ping(client)).resolves.toMatchObject({ ok: 1 })
    expect(await client.db('x').collection('y').findOne()).toBeNull()
    expect(logger.error).not.toHaveBeenCalled()
  })
})

describe('connection pool on Vercel', () => {
  const REQUEST_CONTEXT = Symbol.for('@vercel/request-context')

  it('keeps the instance awake until idle connections close', async () => {
    vi.stubEnv('VERCEL_URL', 'app.example')
    vi.stubEnv('VERCEL_REGION', 'iad1')
    const waitUntil = vi.fn()
    vi.stubGlobal(REQUEST_CONTEXT as unknown as string, { get: () => ({ waitUntil }) })
    const warn = vi.spyOn(console, 'warn')

    await ping(open(process.env.MONGODB_URI!))

    expect(waitUntil).toHaveBeenCalledWith(expect.any(Promise))
    expect(warn).not.toHaveBeenCalled()
  })

  it('does nothing and prints nothing elsewhere', async () => {
    const waitUntil = vi.fn()
    vi.stubGlobal(REQUEST_CONTEXT as unknown as string, { get: () => ({ waitUntil }) })
    const warn = vi.spyOn(console, 'warn')

    await ping(open(process.env.MONGODB_URI!))

    expect(waitUntil).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
  })
})
