// @vitest-environment node
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type AddressInfo, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ObjectId, type Db, type Document } from 'mongodb'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { getClient } from '@/db'
import { NON_UNIQUE_INDEXES, UNIQUE_INDEXES } from '@/db/index-specs.mjs'
import { INDEX_STEP_STATUS } from '@/db/failure.mjs'
import { SwitchableServer } from '../../helpers/switchable-server'

const SCRIPT = path.join(process.cwd(), 'scripts/db-indexes.mjs')
const DEPLOY_SCRIPT = path.join(process.cwd(), 'scripts/deploy-indexes.mjs')
const FAULTS = pathToFileURL(path.join(process.cwd(), 'tests/fixtures/driver-faults.mjs')).href
const UNREACHABLE_URI = 'mongodb://someone:hunter2@127.0.0.1:1/?serverSelectionTimeoutMS=200'
const OLD_READ_INDEX = 'creatorId_1_publishedAt_-1'
const plainWarning = (name: string): string =>
  `Warning: ${name} is a plain collection, not a time-series one`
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
/** Where the scripts run, so the deploy step's file never lands in this repo. */
let cwd: string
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
    execFile(
      process.execPath,
      [script, ...args],
      { cwd, env: childEnv },
      (error, stdout, stderr) => {
        resolve({ code: Number(error?.code ?? 0), output: stdout + stderr })
      },
    )
  })
}

async function runScript(): Promise<string> {
  const { code, output } = await run(SCRIPT, {})
  expect(code).toBe(0)
  return output
}

const publishedFile = (): string => path.join(cwd, 'public/index-step.json')
/** What the site would serve, or null for a 404. */
const readPublished = (): string | null =>
  existsSync(publishedFile()) ? readFileSync(publishedFile(), 'utf8') : null

interface DeployResult extends ScriptResult {
  readonly published: string | null
}

async function deployWith(env: Record<string, string>, ...args: string[]): Promise<DeployResult> {
  const result = await run(DEPLOY_SCRIPT, env, ...args)
  return { ...result, published: readPublished() }
}

const deploy = (uri: string, ...args: string[]): Promise<DeployResult> =>
  deployWith({ VERCEL_ENV: 'production', MONGODB_URI: uri }, ...args)

/** The build goes on, and the site serves this code and nothing else. */
function expectPublished({ code, published, output }: DeployResult, name: string): void {
  expect(code).toBe(0)
  expect(published).toBe(`{"code":"${name}"}`)
  expect(output).toContain(`Warning: production indexes not updated (${name}).`)
  expect(output).not.toMatch(SECRETS)
}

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
  cwd = mkdtempSync(path.join(tmpdir(), 'db-indexes-'))
})

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
  await db.dropDatabase()
  rmSync(cwd, { recursive: true })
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
  it('accepts one plain collection with its rows, and creates the other as time-series', async () => {
    const sighting = {
      seenAt: new Date(),
      meta: { creatorId: 'c', broadcasterId: '1' },
      viewers: 3,
    }
    await db.collection('channelSightings').insertOne(sighting)

    const output = await runScript()

    expect(output).toContain(plainWarning('channelSightings'))
    expect(output).toContain('metricSnapshots time-series collection ready')
    expect(output).toContain('channelSightings.meta.creatorId_1_seenAt_-1 created')
    const names = (await db.listCollections().toArray()).map(({ name, type }) => `${name}:${type}`)
    expect(names).toEqual(
      expect.arrayContaining(['channelSightings:collection', 'metricSnapshots:timeseries']),
    )
    expect(await db.collection('channelSightings').find().toArray()).toEqual([sighting])
  })

  it('goes on when an insert makes the collections plain during the run', async () => {
    const { code, output } = await run(SCRIPT, {
      NODE_OPTIONS: `--import=${FAULTS}`,
      DRIVER_FAULT: 'insert-first',
    })

    expect(code).toBe(0)
    for (const name of ['metricSnapshots', 'channelSightings']) {
      expect(output).toContain(plainWarning(name))
      expect(await db.collection(name).countDocuments()).toBe(1)
    }
    expect(output).not.toContain('ready')
  })
})

describe('scripts/db-indexes.mjs, when it fails', () => {
  const link = (providerAccountId: string, userId: ObjectId): Document => ({
    provider: 'twitch',
    providerAccountId,
    userId,
  })

  it('names the index and the error, not the stored value, and still builds the others', async () => {
    const userId = 'private-user-id'
    await db.collection('creators').insertMany([{ userId }, { userId }])

    const { code, output } = await run(SCRIPT, {})

    expect(code).toBe(INDEX_STEP_STATUS.duplicates)
    expect(output).toContain('creators.userId_1 failed: MongoServerError 11000')
    expect(output).toContain(
      'Failed to update indexes while building indexes: MongoServerError 11000',
    )
    expect(await contentIndexNames()).toContain(NEW_READ_INDEX)
    // The replacements are not all there, so nothing superseded is dropped.
    expect(output).not.toContain('superseded')
    expect(output).not.toContain(userId)
    expect(await db.collection('creators').countDocuments()).toBe(2)
  })

  // Two people's worth of data may hang off such rows: which one stays is a person's call.
  describe.each([
    [
      'a Twitch account linked twice',
      'accounts.provider_1_providerAccountId_1',
      'accounts.userId_1_provider_1',
      () => [link('private-id-1', new ObjectId()), link('private-id-1', new ObjectId())],
    ],
    [
      'a person with two Twitch accounts',
      'accounts.userId_1_provider_1',
      'accounts.provider_1_providerAccountId_1',
      () => {
        const userId = new ObjectId()
        return [link('private-id-1', userId), link('private-id-2', userId)]
      },
    ],
  ])('on %s', (_case, refused, built, storedRows) => {
    it.each([
      ['just db-indexes', SCRIPT, INDEX_STEP_STATUS.duplicates, null],
      ['a production deploy', DEPLOY_SCRIPT, 0, '{"code":"duplicates"}'],
    ])('leaves it as it is: %s', async (_, script, status, published) => {
      const rows = storedRows()
      await db.collection('accounts').insertMany(rows)

      const { code, output } = await run(script, { VERCEL_ENV: 'production' })

      expect(code).toBe(status)
      expect(readPublished()).toBe(published)
      expect(output).toContain(`${refused} failed: MongoServerError 11000 DuplicateKey`)
      expect(output).toContain(`${built} created`)
      expect(output).not.toContain('private-id')
      for (const { userId } of rows) expect(output).not.toContain(String(userId))
      expect(await db.collection('accounts').find().toArray()).toEqual(rows)
    })
  })

  it.each([
    ['malformed', 'mongodb://someone:hunter2@127.0.0.1:notaport/'],
    ['not a MongoDB address', 'someone:hunter2@127.0.0.1'],
  ])('keeps the connection string out of its output when it is %s', async (_, uri) => {
    const { code, output } = await run(SCRIPT, { MONGODB_URI: uri })

    expect(code).toBe(INDEX_STEP_STATUS.uri_invalid)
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

    expect(code).toBe(INDEX_STEP_STATUS.unreachable)
    expect(output).toContain(
      'Failed to update indexes while connecting: MongoServerSelectionError' + ` (${cause})`,
    )
    expect(output).not.toMatch(SECRETS)
  })

  it('gives up at its time limit, with the unreachable code', async () => {
    const { code, output } = await run(SCRIPT, { MONGODB_URI: await silentServer() }, '1000')

    expect(code).toBe(INDEX_STEP_STATUS.unreachable)
    expect(output).toBe('Failed to update indexes while connecting: no answer within 1 s\n')
  })

  it('does not call a database that answers unreachable when an index build outlasts the limit', async () => {
    const { code, output } = await run(
      SCRIPT,
      { NODE_OPTIONS: `--import=${FAULTS}`, DRIVER_FAULT: 'hang' },
      '3000',
    )

    expect(code).toBe(INDEX_STEP_STATUS.timed_out)
    expect(output).toContain(
      'while building indexes: not finished within 3 s. The database answered',
    )
  })

  it.each([
    ['metricSnapshots', 'metricSnapshots.meta.creatorId_1_meta.scope_1'],
    ['channelSightings', 'channelSightings.meta.creatorId_1_seenAt_-1 failed'],
  ])('fails at a %s that is a view', async (name, failedIndex) => {
    await db.createCollection(name, { viewOn: 'creators', pipeline: [] })

    const { code, output } = await run(SCRIPT, {})

    expect(code).toBe(INDEX_STEP_STATUS.other)
    expect(output).toContain(failedIndex)
    expect(output).not.toMatch(/plain collection/)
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
  it('accepts a plain metricSnapshots that holds rows, and changes no document', async () => {
    const meta = { creatorId: 'c', platform: 'twitch', scope: 'channel' }
    const row = { capturedAt: new Date(0), meta, metrics: { followers: 1 } }
    await db.collection('metricSnapshots').insertMany([{ ...row }, { ...row }, { odd: 'shape' }])
    await db.collection('creators').insertOne({ userId: 'someone' })
    const state = async (): Promise<unknown> => ({
      kinds: (await db.listCollections().toArray())
        .map(({ name, type }) => `${name} ${type}`)
        .sort(),
      snapshots: await db.collection('metricSnapshots').find().sort({ _id: 1 }).toArray(),
      creators: await db.collection('creators').find().toArray(),
    })
    const before = await state()

    const first = await deployWith({ VERCEL_ENV: 'production' })
    const after = await state()
    const second = await deployWith({ VERCEL_ENV: 'production' })

    expect(after).toMatchObject({ ...(before as object), kinds: expect.any(Array) })
    expect(after).toHaveProperty('kinds', expect.arrayContaining(['metricSnapshots collection']))
    expect(await state()).toEqual(after)
    for (const { code, output, published } of [first, second]) {
      expect(code).toBe(0)
      expect(published).toBe('{"code":"ok"}')
      expect(output.split(plainWarning('metricSnapshots'))).toHaveLength(2)
    }
    expect(second.output).toBe(first.output)
    for (const { collection, key } of [...UNIQUE_INDEXES, ...NON_UNIQUE_INDEXES]) {
      const keys = (await db.collection(collection).indexes()).map((index) => index.key)
      expect(keys.map((built) => JSON.stringify(built))).toContain(JSON.stringify(key))
    }
  })

  it('updates the indexes on a production deploy, and replaces an older result', async () => {
    mkdirSync(path.dirname(publishedFile()))
    writeFileSync(publishedFile(), '{"code":"duplicates"}')

    const { code, output, published } = await deployWith({ VERCEL_ENV: 'production' })

    expect(code).toBe(0)
    expect(output).toContain(NOT_PRESENT)
    expect(output).not.toContain('Warning')
    expect(published).toBe('{"code":"ok"}')
    expect(await contentIndexNames()).toContain(NEW_READ_INDEX)
  })

  it('runs in the Vercel build, which goes on whatever becomes of it', () => {
    const config: unknown = JSON.parse(readFileSync('vercel.json', 'utf8'))

    expect(config).toHaveProperty(
      'buildCommand',
      'node scripts/deploy-indexes.mjs || true; pnpm build',
    )
  })

  it(
    'tries an unreachable database three times',
    async () => {
      const result = await deploy(UNREACHABLE_URI)

      expectPublished(result, 'unreachable')
      expect(result.output.match(/^Attempt \d of 3 /gm)).toEqual([
        'Attempt 1 of 3 ',
        'Attempt 2 of 3 ',
      ])
      expect(result.output.match(/^Failed .*$/gm)).toEqual(
        Array(3).fill(
          'Failed to update indexes while connecting: MongoServerSelectionError (ECONNREFUSED)',
        ),
      )
    },
    RETRY_TEST_TIMEOUT_MS,
  )

  it(
    'tries a host name that is not found three times',
    async () => {
      const result = await deployWith({
        VERCEL_ENV: 'production',
        NODE_OPTIONS: `--import=${FAULTS}`,
        DRIVER_FAULT: 'notfound',
      })

      expectPublished(result, 'host_not_found')
      expect(result.output.match(/^Attempt \d of 3 /gm)).toHaveLength(2)
    },
    RETRY_TEST_TIMEOUT_MS,
  )

  it('stops trying at its time limit', async () => {
    const result = await deploy(await silentServer(), '1500')

    expectPublished(result, 'unreachable')
    expect(result.output).toContain('while connecting: no answer within')
    expect(result.output).not.toContain('Attempt')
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

      const { code, output, published } = await pending

      expect(code).toBe(0)
      expect(published).toBe('{"code":"ok"}')
      expect(output).toContain('Attempt 1 of 3 ')
      expect(output).not.toContain('Warning')
      expect(await contentIndexNames()).toContain(NEW_READ_INDEX)
    },
    RETRY_TEST_TIMEOUT_MS,
  )

  describe('publishes the reason at once on every other failure:', () => {
    async function expectReason(uri: string, name: string): Promise<void> {
      const result = await deploy(uri)

      expectPublished(result, name)
      expect(result.output).not.toContain('Attempt')
    }

    it.each([
      ['an index build that outlasts the limit', 'hang', 'timed_out'],
      ['a script that is killed', 'kill', 'other'],
      ['a script that crashes', 'crash', 'other'],
    ])('%s', async (_, fault, name) => {
      const result = await deployWith(
        { VERCEL_ENV: 'production', NODE_OPTIONS: `--import=${FAULTS}`, DRIVER_FAULT: fault },
        '3000',
      )

      expectPublished(result, name)
      expect(result.output).not.toContain('Attempt')
    })

    it('no database address', () => expectReason('', 'uri_missing'))

    it('a malformed database address', () =>
      expectReason('mongodb://someone:hunter2@127.0.0.1:notaport/', 'uri_invalid'))

    it('duplicate keys on a unique index', async () => {
      await db.collection('creators').insertMany([{ userId: 'same' }, { userId: 'same' }])

      await expectReason(process.env.MONGODB_URI!, 'duplicates')
    })

    it('an index with the same key and other options', async () => {
      await db.collection('creators').createIndex({ userId: 1 })

      await expectReason(process.env.MONGODB_URI!, 'index_conflict')
    })

    it.each([
      ['an unknown value', 'tls=maybe', 'uri_invalid'],
      ['the wrong server type', 'loadBalanced=true', 'other'],
      // The server answers, but the driver may not use it: not an outage.
      ['a wrong replica set', `replicaSet=other&${FAST_SELECTION}`, 'other'],
    ])('an option with %s', async (_, options, name) => {
      await expectReason(`${process.env.MONGODB_URI}?${options}`, name)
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

      await expectReason(`mongodb://someone:wrong@${address}`, 'auth_failed')
      await expectReason(`mongodb://${CREDENTIALS}@${address}`, 'not_permitted')
    })
  })

  it.each(['preview', 'development'])(
    'leaves the database alone and publishes nothing when VERCEL_ENV is "%s"',
    async (vercelEnv) => {
      mkdirSync(path.dirname(publishedFile()))
      writeFileSync(publishedFile(), '{"code":"ok"}')

      const { code, output, published } = await deployWith({ VERCEL_ENV: vercelEnv })

      expect(code).toBe(0)
      expect(output).toBe('Not a production deploy: database indexes left alone\n')
      expect(published).toBeNull()
      expect(await db.listCollections().toArray()).toEqual([])
    },
  )

  it.each(['', 'staging'])(
    'leaves the database alone and says why when VERCEL_ENV is "%s"',
    async (vercelEnv) => {
      const result = await deployWith({ VERCEL_ENV: vercelEnv })

      expectPublished(result, 'vercel_env_missing')
      expect(result.output).toContain('Enable access to System Environment Variables')
      expect(await db.listCollections().toArray()).toEqual([])
    },
  )
})
