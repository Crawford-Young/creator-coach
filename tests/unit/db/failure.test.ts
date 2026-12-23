// @vitest-environment node
import {
  MongoClient,
  MongoNetworkError,
  MongoNetworkTimeoutError,
  MongoServerError,
  MongoServerSelectionError,
  type TopologyDescription,
} from 'mongodb'
import { describe, expect, it } from 'vitest'
import { classifyFailure, describeError, INDEX_STEP_STATUS, isUnreachable } from '@/db/failure.mjs'
import { SwitchableServer } from '../../helpers/switchable-server'

const SECRET = 'db.example'
const ATLAS_ERROR = 8000

const withCode = (code: string): Error => Object.assign(new Error(SECRET), { code })
const verdict = (code: number): Error => new MongoServerError({ message: SECRET, code })
const network = (cause?: Error): Error => new MongoNetworkError(SECRET, { cause })

interface FakeServer {
  readonly type: string
  readonly error: Error | null
}

const DOWN: FakeServer = { type: 'Unknown', error: network(withCode('ECONNREFUSED')) }
const SILENT: FakeServer = { type: 'Unknown', error: null }
const SECONDARY: FakeServer = { type: 'RSSecondary', error: null }

function failedSelection(servers: Record<string, FakeServer>): Error {
  const topology = { servers: new Map(Object.entries(servers)) } as unknown as TopologyDescription
  return new MongoServerSelectionError(SECRET, topology)
}

// tests/unit/scripts/db-indexes.test.ts has failed selections from real servers.
describe('isUnreachable, when no server can be selected', () => {
  it.each([
    ['nobody answered', { a: DOWN, b: SILENT }, []],
    ['the reachable members are not the primary', { a: SECONDARY, b: DOWN }, ['a']],
    ['a server answered and was then lost', { a: DOWN }, ['a']],
  ])('is true when %s', (_, servers, answered) => {
    expect(isUnreachable(failedSelection(servers), new Set(answered))).toBe(true)
  })

  it.each([
    ['one of the servers refused the login', { a: { ...DOWN, error: verdict(18) }, b: DOWN }, []],
    ['a server that answered was dropped, wrong replica set', { b: DOWN }, ['a']],
    ['a server that answered was not accepted, direct connection', { a: SILENT }, ['a']],
  ])('is false when %s', (_, servers, answered) => {
    expect(isUnreachable(failedSelection(servers), new Set(answered))).toBe(false)
  })
})

describe('isUnreachable', () => {
  it('is true when the connection to a server that answered is lost', async () => {
    const relay = new SwitchableServer(Number(new URL(process.env.MONGODB_URI!).port))
    await relay.up()
    const client = new MongoClient(
      `mongodb://127.0.0.1:${relay.port}/?serverSelectionTimeoutMS=500`,
    )
    const answered = new Set<string>()
    client.on('serverHeartbeatSucceeded', ({ connectionId }) => answered.add(connectionId))
    try {
      await client.connect()
      await relay.down()
      const ping = (): Promise<unknown> =>
        client
          .db('x')
          .command({ ping: 1 })
          .catch((e: unknown) => e)
      await ping() // fails on the dead socket, before a server is selected
      const error = await ping()

      expect(answered.size).toBe(1)
      expect(error).toBeInstanceOf(MongoServerSelectionError)
      expect(isUnreachable(error, answered)).toBe(true)
    } finally {
      await client.close()
      await relay.down()
    }
  })

  it.each([
    ['a closed connection', network()],
    ['a socket timeout', new MongoNetworkTimeoutError(SECRET)],
    ['a dropped socket', network(withCode('ECONNRESET'))],
    ['a TLS refusal', network(withCode('ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR'))],
    ['a pool cleared by a network error', network(network(withCode('ETIMEDOUT')))],
    ['a failed mongodb+srv lookup', withCode('ENOTFOUND')],
  ])('is true for %s', (_, error) => {
    expect(isUnreachable(error)).toBe(true)
  })

  it.each([
    ['duplicate keys', verdict(11000)],
    ['a server that is not the primary', verdict(10107)],
    ['a server that is shutting down', verdict(91)],
    ['a pool cleared by a refused login', network(verdict(18))],
    ['a certificate this side rejects', network(withCode('DEPTH_ZERO_SELF_SIGNED_CERT'))],
    ['a host without mongodb+srv records', withCode('ENODATA')],
    ['any other error', new Error(SECRET)],
    ['a value that is not an error', 'ECONNREFUSED'],
  ])('is false for %s', (_, error) => {
    expect(isUnreachable(error)).toBe(false)
  })
})

describe('describeError', () => {
  it.each([
    [verdict(11000), 'MongoServerError 11000'],
    [network(withCode('ECONNRESET')), 'MongoNetworkError (ECONNRESET)'],
    [network(network(withCode('ETIMEDOUT'))), 'MongoNetworkError (ETIMEDOUT)'],
    [withCode('ENOTFOUND'), 'Error ENOTFOUND'],
    [failedSelection({ a: DOWN, b: DOWN, c: SILENT }), 'MongoServerSelectionError (ECONNREFUSED)'],
    [SECRET, 'unknown error'],
  ])('gives names and codes, never the message (%#)', (error, expected) => {
    expect(describeError(error)).toBe(expected)
  })
})

describe('classifyFailure', () => {
  const NOT_FOUND: FakeServer = { type: 'Unknown', error: network(withCode('ENOTFOUND')) }

  it.each([
    ['auth_failed', verdict(18)],
    ['auth_failed', verdict(ATLAS_ERROR)],
    ['auth_failed', failedSelection({ a: { ...DOWN, error: verdict(18) }, b: DOWN })],
    ['not_permitted', verdict(13)],
    ['duplicates', verdict(11000)],
    ['index_conflict', verdict(85)],
    ['index_conflict', verdict(86)],
    ['host_not_found', withCode('ENOTFOUND')],
    ['host_not_found', withCode('ENODATA')], // the name exists, without mongodb+srv records
    ['host_not_found', failedSelection({ a: NOT_FOUND, b: NOT_FOUND })],
    ['unreachable', failedSelection({ a: NOT_FOUND, b: DOWN })],
    ['unreachable', failedSelection({ a: SILENT })],
    ['unreachable', withCode('ESERVFAIL')],
    ['other', network(withCode('DEPTH_ZERO_SELF_SIGNED_CERT'))],
    ['other', verdict(67)],
    // Only the type and the code count: a message can quote anything.
    ['other', new Error('E11000 duplicate key, ENOTFOUND, bad auth')],
    ['other', 'ENOTFOUND'],
  ])('is %s (%#)', (expected, error) => {
    expect(classifyFailure(error)).toBe(expected)
  })

  it("reads Atlas's catch-all code as a refused right once logged in", () => {
    expect(classifyFailure(verdict(ATLAS_ERROR), { loggedIn: true })).toBe('not_permitted')
  })

  it('has one exit status per code', () => {
    const statuses = Object.values(INDEX_STEP_STATUS)
    expect(new Set(statuses).size).toBe(statuses.length)
  })
})
