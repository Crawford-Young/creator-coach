// @vitest-environment node
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer, type AddressInfo, type Socket } from 'node:net'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from 'mongodb'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { getClient } from '@/db'
import { UNREACHABLE_EXIT_CODE } from '@/db/failure.mjs'
import { SwitchableServer } from '../../helpers/switchable-server'

const SCRIPT = path.join(process.cwd(), 'scripts/db-indexes.mjs')
const DEPLOY_SCRIPT = path.join(process.cwd(), 'scripts/deploy-indexes.mjs')
const FAULTS = pathToFileURL(path.join(process.cwd(), 'tests/fixtures/driver-faults.mjs')).href
const UNREACHABLE_URI = 'mongodb://someone:hunter2@127.0.0.1:1/?serverSelectionTimeoutMS=200'
const OLD_READ_INDEX = 'creatorId_1_publishedAt_-1'
const NEW_READ_INDEX = 'creatorId_1_publishedAt_-1__id_-1'
const DROPPED = `contentItems.${OLD_READ_INDEX} dropped (superseded)`
const NOT_PRESENT = `contentItems.${OLD_READ_INDEX} not present, nothing to drop (superseded)`

// Longer than the pauses between attempts of the deploy step add up to.
const RETRY_TEST_TIMEOUT_MS = 40_000
const FAST_SELECTION = 'serverSelectionTimeoutMS=500'
const CREDENTIALS = 'someone:hunter2'
const SECRETS = /someone|hunter2|mongodb:|127\.0\.0\.1/
// What Atlas answers when the caller's address is not on the access list:
// a fatal TLS alert, internal_error (80).
const TLS_INTERNAL_ERROR_ALERT = Buffer.from([0x15, 0x03, 0x03, 0x00, 0x02, 0x02, 0x50])

let db: Db
const cleanups: (() => unknown)[] = []

interface ScriptResult {
  readonly code: number
  readonly output: string
}

/** Plain node, no TypeScript, as `just db-indexes` and the Vercel build run it. */
async function run(
  script: string,
  env: Record<string, string>,
  ...args: string[]
): Promise<ScriptResult> {
  // VERCEL_ENV cleared: the test process must not decide which branch runs.
  const childEnv = { ...process.env, VERCEL_ENV: '', MONGODB_DB: db.databaseName, ...env }
  return new Promise((resolve) => {
    execFile(process.execPath, [script, ...args], { env: childEnv }, (error, stdout, stderr) => {
      resolve({ code: Number(error?.code ?? 0), output: stdout + stderr })
    })
  })
}

async function runScript(): Promise<string> {
  const { code, output } = await run(SCRIPT, {})
  expect(code).toBe(0)
  return output
}

const deploy = (uri: string, ...args: string[]): Promise<ScriptResult> =>
  run(DEPLOY_SCRIPT, { VERCEL_ENV: 'production', MONGODB_URI: uri }, ...args)

/** A local server that is not MongoDB, and its connection string. */
async function fakeServer(onSocket: (socket: Socket) => void, options = ''): Promise<string> {
  const sockets = new Set<Socket>()
  const server = createServer((socket) => {
    sockets.add(socket)
    socket.on('error', () => {})
    onSocket(socket)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanups.push(() => {
    for (const socket of sockets) socket.destroy()
    server.close()
  })
  return `mongodb://${CREDENTIALS}@127.0.0.1:${(server.address() as AddressInfo).port}/?${options}`
}

const silentServer = (options?: string): Promise<string> =>
  fakeServer((socket) => socket.resume(), options)

const refusingServer = (): Promise<string> =>
  fakeServer(
    (socket) => socket.once('data', () => socket.end(TLS_INTERNAL_ERROR_ALERT)),
    `tls=true&${FAST_SELECTION}`,
  )

async function contentIndexNames(): Promise<string[]> {
  const indexes = await db.collection('contentItems').indexes()
  return indexes.map((index) => String(index.name)).sort()
}

beforeEach(() => {
  db = getClient().db(`db-indexes-${randomUUID().slice(0, 8)}`)
})

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
  await db.dropDatabase()
})

describe('scripts/db-indexes.mjs', () => {
  it('replaces the superseded read index, keeps every other one, and reruns as a no-op', async () => {
    await db.collection('contentItems').createIndex({ creatorId: 1, publishedAt: -1 })
    await db.collection('contentItems').createIndex({ title: 1 })
    const expected = ['_id_', NEW_READ_INDEX, 'platform_1_externalId_1', 'title_1'].sort()

    const first = await runScript()

    expect(await contentIndexNames()).toEqual(expected)
    expect(first).toContain(DROPPED)
    // Built before the old one goes, so /content is never without an index.
    expect(first.indexOf(`contentItems.${NEW_READ_INDEX} created`)).toBeGreaterThan(-1)
    expect(first.indexOf(`contentItems.${NEW_READ_INDEX} created`)).toBeLessThan(
      first.indexOf(DROPPED),
    )

    const second = await runScript()

    expect(await contentIndexNames()).toEqual(expected)
    expect(second).toContain(NOT_PRESENT)
    expect(second).not.toContain(DROPPED)
  })

  it('leaves every document as it was, and logs neither them nor the database address', async () => {
    const documents = {
      creators: [{ userId: 'private-user-id' }],
      contentItems: [{ platform: 'twitch', externalId: 'v1', title: 'private-title' }],
    }
    for (const [name, rows] of Object.entries(documents)) {
      await db.collection(name).insertMany(rows)
    }

    const output = await runScript()

    for (const [name, rows] of Object.entries(documents)) {
      expect(await db.collection(name).find().toArray()).toEqual(rows)
    }
    expect(output).not.toMatch(/private|mongodb:|127\.0\.0\.1/)
  })

  it.each(['metricSnapshots', 'channelSightings'])(
    'creates %s as a time-series collection, also when runs overlap',
    async (name) => {
      await Promise.all([runScript(), runScript(), runScript()])

      const [collection] = await db.listCollections({ name }).toArray()
      expect(collection).toHaveProperty('type', 'timeseries')
    },
  )

  it('runs on an empty database, where there is nothing to drop', async () => {
    const output = await runScript()

    expect(output).toContain(NOT_PRESENT)
    expect(await contentIndexNames()).toEqual(
      ['_id_', NEW_READ_INDEX, 'platform_1_externalId_1'].sort(),
    )
  })

  // An insert that ran before this script creates the collection plain, and
  // MongoDB cannot turn a plain collection into a time-series one.
  it('stops with an error, and changes nothing, when a time-series collection is plain', async () => {
    const sighting = {
      seenAt: new Date(),
      meta: { creatorId: 'c', broadcasterId: '1' },
      viewers: 3,
    }
    await db.collection('channelSightings').insertOne(sighting)
    await db.collection('contentItems').createIndex({ creatorId: 1, publishedAt: -1 })
    const indexesBefore = await contentIndexNames()

    const { code, output } = await run(SCRIPT, {})

    expect(code).toBe(1)
    expect(output).toMatch(
      /^Failed to update indexes while checking the time-series collections: channelSightings: not a time-series collection/,
    )
    expect(output).not.toContain('created')
    const names = (await db.listCollections().toArray()).map(({ name, type }) => `${name}:${type}`)
    expect(names.sort()).toEqual(['channelSightings:collection', 'contentItems:collection'])
    expect(await db.collection('channelSightings').countDocuments()).toBe(1)
    expect(await contentIndexNames()).toEqual(indexesBefore)
  })

  it('stops before any index when an insert makes a collection plain during the run', async () => {
    const { code, output } = await run(SCRIPT, {
      NODE_OPTIONS: `--import=${FAULTS}`,
      DRIVER_FAULT: 'insert-first',
    })

    expect(code).toBe(1)
    expect(output).toContain(
      'while checking the time-series collections again: metricSnapshots, channelSightings: not a time-series collection',
    )
    expect(output).not.toMatch(/ready|created/)
  })
})

describe('scripts/db-indexes.mjs, when it fails', () => {
  it('names the step and the error, not the stored value that breaks a unique index', async () => {
    const userId = 'private-user-id'
    await db.collection('creators').insertMany([{ userId }, { userId }])

    const { code, output } = await run(SCRIPT, {})

    expect(code).toBe(1)
    expect(output).toContain('building indexes, before the first one: MongoServerError 11000')
    expect(output).not.toContain(userId)
    expect(await db.collection('creators').countDocuments()).toBe(2)
  })

  it.each([
    ['malformed', 'mongodb://someone:hunter2@127.0.0.1:notaport/'],
    ['not a MongoDB address', 'someone:hunter2@127.0.0.1'],
  ])('keeps the connection string out of its output when it is %s', async (_, uri) => {
    const { code, output } = await run(SCRIPT, { MONGODB_URI: uri })

    expect(code).toBe(1)
    expect(output).toContain('Failed to update indexes while connecting: Mongo')
    expect(output).not.toMatch(/someone|hunter2|127\.0\.0\.1|notaport/)
  })

  // The deploy step tells these from every other failure by their exit code.
  it.each([
    ['refuses the connection', async () => UNREACHABLE_URI, 'ECONNREFUSED'],
    ['refuses the TLS handshake', refusingServer, 'ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR'],
    ['never answers', () => silentServer(FAST_SELECTION), 'Unknown'],
  ])('exits with the unreachable code when the server %s', async (_, address, cause) => {
    const { code, output } = await run(SCRIPT, { MONGODB_URI: await address() })

    expect(code).toBe(UNREACHABLE_EXIT_CODE)
    expect(output).toContain(
      'Failed to update indexes while connecting: MongoServerSelectionError' + ` (${cause})`,
    )
    expect(output).not.toMatch(SECRETS)
  })

  it('gives up at its time limit, with the unreachable code', async () => {
    const { code, output } = await run(SCRIPT, { MONGODB_URI: await silentServer() }, '1000')

    expect(code).toBe(UNREACHABLE_EXIT_CODE)
    expect(output).toBe('Failed to update indexes while connecting: no answer within 1 s\n')
  })

  it('does not call a database that answers unreachable when an index build outlasts the limit', async () => {
    const { code, output } = await run(
      SCRIPT,
      { NODE_OPTIONS: `--import=${FAULTS}`, DRIVER_FAULT: 'hang' },
      '3000',
    )

    expect(code).toBe(1)
    expect(output).toContain(
      'while building indexes, before the first one: not finished within 3 s. The database answered',
    )
  })

  it.each([
    ['close', 'while closing the connection: Error', 1],
    ['drop', `while dropping contentItems.${OLD_READ_INDEX}: Error`, 1],
    ['throw', 'Failed to update indexes while', 1],
    ['reject', 'Failed to update indexes while', 1],
    ['warn', 'Warning: Warning', 0],
  ])('prints no driver text when the fault is "%s"', async (fault, expected, exitCode) => {
    await db.collection('contentItems').createIndex({ creatorId: 1, publishedAt: -1 })

    const { code, output } = await run(SCRIPT, {
      NODE_OPTIONS: `--import=${FAULTS}`,
      DRIVER_FAULT: fault,
    })

    expect(code).toBe(exitCode)
    expect(output).toContain(expected)
    expect(output).not.toMatch(/someone|hunter2|db\.example/)
  })

  it('switches off the driver logs, which name hosts and commands', async () => {
    const { code, output } = await run(SCRIPT, {
      MONGODB_LOG_ALL: 'debug',
      MONGODB_LOG_PATH: 'stderr',
    })

    expect(code).toBe(0)
    expect(output).not.toMatch(/127\.0\.0\.1|serverHost/)
  })
})

describe('scripts/deploy-indexes.mjs', () => {
  it('updates the indexes on a production deploy', async () => {
    const { code, output } = await run(DEPLOY_SCRIPT, { VERCEL_ENV: 'production' })

    expect(code).toBe(0)
    expect(output).toContain(NOT_PRESENT)
    expect(await contentIndexNames()).toContain(NEW_READ_INDEX)
  })

  it('runs in the Vercel build, before next build', () => {
    const config: unknown = JSON.parse(readFileSync('vercel.json', 'utf8'))

    expect(config).toHaveProperty('buildCommand', 'node scripts/deploy-indexes.mjs && pnpm build')
  })

  it(
    'lets the deploy go on with one warning when the database stays unreachable',
    async () => {
      const { code, output } = await deploy(UNREACHABLE_URI)

      expect(code).toBe(0)
      expect(output.match(/^Attempt \d of 3: /gm)).toEqual(['Attempt 1 of 3: ', 'Attempt 2 of 3: '])
      expect(output.match(/^Warning: .*$/gm)).toEqual([
        'Warning: production indexes not updated, the database is unreachable (attempt 3 of 3). ' +
          'Failed to update indexes while connecting: MongoServerSelectionError (ECONNREFUSED). ' +
          'The deploy goes on. The next daily sync (/api/cron/daily-ingest) creates missing ' +
          'indexes; the next deploy or `just db-indexes` also drops superseded ones.',
      ])
      expect(output).not.toMatch(SECRETS)
    },
    RETRY_TEST_TIMEOUT_MS,
  )

  it('stops trying at its time limit', async () => {
    const { code, output } = await deploy(await silentServer(), '1500')

    expect(code).toBe(0)
    expect(output).toMatch(
      /^Warning: .* \(attempt 1 of 3\)\. .* while connecting: no answer within/,
    )
    expect(output).not.toMatch(SECRETS)
  })

  it(
    'updates the indexes when the database comes back for a later attempt',
    async () => {
      const relay = await new SwitchableServer(
        Number(new URL(process.env.MONGODB_URI!).port),
      ).reserve()
      cleanups.push(() => relay.down())
      const pending = deploy(`mongodb://127.0.0.1:${relay.port}/?${FAST_SELECTION}`)
      // Past the first attempt, inside the pause after it.
      await new Promise((resolve) => setTimeout(resolve, 3_000))
      await relay.up()

      const { code, output } = await pending

      expect(code).toBe(0)
      expect(output).toContain('Attempt 1 of 3: ')
      expect(output).not.toContain('Warning')
      expect(await contentIndexNames()).toContain(NEW_READ_INDEX)
    },
    RETRY_TEST_TIMEOUT_MS,
  )

  describe('fails the build at once on every other failure:', () => {
    async function expectFailedBuild(uri: string, reason: string): Promise<void> {
      const { code, output } = await deploy(uri)

      expect(code).toBe(1)
      expect(output).toContain(reason)
      expect(output).not.toMatch(/Attempt|Warning/)
      expect(output).not.toMatch(SECRETS)
    }

    it.each([
      ['an index build that outlasts the limit', 'hang', 'not finished within 3 s'],
      ['a script that is killed', 'kill', 'the script was stopped by SIGKILL'],
    ])('%s', async (_, fault, reason) => {
      const { code, output } = await run(
        DEPLOY_SCRIPT,
        { VERCEL_ENV: 'production', NODE_OPTIONS: `--import=${FAULTS}`, DRIVER_FAULT: fault },
        '3000',
      )

      expect(code).toBe(1)
      expect(output).toContain(reason)
      expect(output).not.toMatch(/Attempt|Warning/)
    })

    it('no database address', () => expectFailedBuild('', 'MONGODB_URI is not set'))

    it('a plain metricSnapshots', async () => {
      await db.createCollection('metricSnapshots')

      await expectFailedBuild(
        process.env.MONGODB_URI!,
        'metricSnapshots: not a time-series collection',
      )
    })

    it('duplicate keys on a unique index', async () => {
      await db.collection('creators').insertMany([{ userId: 'same' }, { userId: 'same' }])

      await expectFailedBuild(process.env.MONGODB_URI!, 'MongoServerError 11000')
    })

    it.each([
      ['an unknown value', 'tls=maybe', 'MongoParseError'],
      ['the wrong server type', 'loadBalanced=true', 'MongoCompatibilityError'],
      // The server answers, but the driver may not use it: not an outage.
      [
        'a wrong replica set',
        `replicaSet=other&${FAST_SELECTION}`,
        'MongoServerSelectionError (ReplicaSetNoPrimary)',
      ],
    ])('an option with %s', async (_, options, reason) => {
      await expectFailedBuild(`${process.env.MONGODB_URI}?${options}`, `connecting: ${reason}`)
    })

    it('a login or a right the server refuses', async () => {
      const server = await MongoMemoryServer.create({
        auth: {
          enable: true,
          extraUsers: [
            {
              createUser: 'someone',
              pwd: 'hunter2',
              roles: [{ role: 'read', db: db.databaseName }],
              database: 'admin',
            },
          ],
        },
      })
      cleanups.push(() => server.stop())
      const address = `127.0.0.1:${server.instanceInfo!.port}/?authSource=admin`

      await expectFailedBuild(`mongodb://someone:wrong@${address}`, 'MongoServerError 18')
      await expectFailedBuild(`mongodb://${CREDENTIALS}@${address}`, 'MongoServerError 13')
    })
  })

  it.each(['preview', 'development'])(
    'leaves the database alone when VERCEL_ENV is "%s"',
    async (vercelEnv) => {
      const { code, output } = await run(DEPLOY_SCRIPT, { VERCEL_ENV: vercelEnv })

      expect(code).toBe(0)
      expect(output).toBe('Not a production deploy: database indexes left alone\n')
      expect(await db.listCollections().toArray()).toEqual([])
    },
  )

  it.each(['', 'staging'])(
    'fails the build rather than skip when VERCEL_ENV is "%s"',
    async (vercelEnv) => {
      const { code, output } = await run(DEPLOY_SCRIPT, { VERCEL_ENV: vercelEnv })

      expect(code).toBe(1)
      expect(output).toContain('Enable access to System Environment Variables')
      expect(await db.listCollections().toArray()).toEqual([])
    },
  )
})
