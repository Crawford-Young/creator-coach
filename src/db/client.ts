import { attachDatabasePool } from '@vercel/functions/db-connections'
import { MongoClient, MongoServerSelectionError, type TopologyDescription } from 'mongodb'
import { logger } from '@/lib/logger'

const SERVER_SELECTION_TIMEOUT_MS = 5_000
const CONNECT_TIMEOUT_MS = 5_000
// Shorter than a function is suspended for: a socket that died meanwhile is
// dropped at checkout instead of being written to.
const MAX_IDLE_TIME_MS = 5_000

const NETWORK_CODES = [
  'ENOTFOUND',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'ECONNRESET',
  // How Atlas turns away an address that is not on its access list
  'ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR',
]
const AUTH_FAILED = 'authentication failed'
// AuthenticationFailed, and Atlas's own "bad auth"
const AUTH_FAILED_CODES: readonly unknown[] = [18, 8000]

function failureCode(error: Error): string {
  const codes = [error, error.cause].map((e) => (e as { code?: unknown } | undefined)?.code)
  if (codes.some((code) => AUTH_FAILED_CODES.includes(code))) return AUTH_FAILED
  return NETWORK_CODES.find((code) => codes.includes(code)) ?? 'other'
}

// Error messages, server addresses and the URI never reach the log: only class
// names, driver enums and the codes above do.
function logUnreachable(
  step: 'connect' | 'login' | 'outage',
  error: string,
  failures: string[],
  topology = 'none',
): void {
  const counts: Record<string, number> = {}
  for (const failure of failures) counts[failure] = (counts[failure] ?? 0) + 1
  logger.error({ step, error, topology, failures: counts }, 'Database unreachable')
}

const describeError = (error: Error): string => `${error.name}:${failureCode(error)}`

// A server without an error is one that has not answered (Unknown) or one that
// cannot take the operation (RSSecondary).
const describeServers = (topology: TopologyDescription): string[] =>
  [...topology.servers.values()].map(({ error, type }) => (error ? describeError(error) : type))

class AppMongoClient extends MongoClient {
  #logged: unknown

  // The driver connects through this method on the first operation too, and
  // rejects every caller waiting on one attempt with the same error.
  override async connect(): Promise<this> {
    try {
      return await super.connect()
    } catch (error) {
      if (error instanceof Error && error !== this.#logged) {
        this.#logged = error
        const topology = error instanceof MongoServerSelectionError ? error.reason : undefined
        logUnreachable(
          'connect',
          error.name,
          topology ? describeServers(topology) : [describeError(error)],
          topology?.type,
        )
      }
      throw error
    }
  }
}

// Once connected, the driver recovers by itself and reports a failure only to
// the operation it hit. This logs a loss that outlasts the selection timeout,
// once, whatever number of operations fail on it. It also logs rejected
// credentials: the driver logs in after it has selected a server, so those
// never show as a failed selection.
function logLaterFailures(client: MongoClient): void {
  let latest: TopologyDescription
  let outage: NodeJS.Timeout | undefined
  const end = (): void => {
    clearTimeout(outage)
    outage = undefined
  }
  client.on('topologyDescriptionChanged', ({ previousDescription, newDescription }) => {
    latest = newDescription
    const { error } = latest
    if (error && error !== previousDescription.error && failureCode(error) === AUTH_FAILED) {
      logUnreachable('login', error.name, describeServers(latest), latest.type)
    }
    if ([...latest.servers.values()].some((server) => server.isWritable)) return end()
    outage ??= setTimeout(
      () =>
        logUnreachable(
          'outage',
          MongoServerSelectionError.name,
          describeServers(latest),
          latest.type,
        ),
      SERVER_SELECTION_TIMEOUT_MS,
    ).unref()
  })
  client.on('topologyClosed', end)
}

/**
 * No socketTimeoutMS: it would cut off any query slower than the limit, while
 * the driver's monitor already gives up on a silent server within its 10 s
 * heartbeat plus the connect timeout, and interrupts what is waiting on it.
 */
export function createClient(uri: string): MongoClient {
  const client = new AppMongoClient(uri, {
    serverSelectionTimeoutMS: SERVER_SELECTION_TIMEOUT_MS,
    connectTimeoutMS: CONNECT_TIMEOUT_MS,
    maxIdleTimeMS: MAX_IDLE_TIME_MS,
  })
  client.once('open', () => logLaterFailures(client))
  // On Vercel, keeps the instance awake until its idle connections have closed;
  // does nothing anywhere else.
  attachDatabasePool(client)
  return client
}
