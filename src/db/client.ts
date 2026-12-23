import { attachDatabasePool } from '@vercel/functions/db-connections'
import {
  MongoClient,
  MongoServerSelectionError,
  ReadPreference,
  type TopologyDescription,
} from 'mongodb'
import { logger } from '@/lib/logger'
import { AUTH_FAILED_CODES, NETWORK_CODES } from './failure.mjs'

const SERVER_SELECTION_TIMEOUT_MS = 5_000
const CONNECT_TIMEOUT_MS = 5_000
// Shorter than a function is suspended for: a socket that died meanwhile is
// dropped at checkout instead of being written to.
const MAX_IDLE_TIME_MS = 5_000

// The driver's own log message
const SELECTION_FAILED = 'Server selection failed'
const AUTH_FAILED = 'authentication failed'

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

/**
 * Once connected, the driver recovers by itself and reports a failure only to
 * the operation it hit. This logs the first operation that found no server, or
 * whose credentials were rejected, and stays quiet until a login succeeds.
 *
 * A lost server is not logged by itself: an instance that was idle or suspended
 * loses its monitor's socket while the database is fine. The driver has no
 * event for a failed selection, only a log message. Credentials are read from
 * the topology instead: the driver logs in after it has selected a server.
 */
class LaterFailures {
  #connected = false
  #topology: TopologyDescription | undefined
  #reported: string | undefined

  watch(client: MongoClient): void {
    client.on('topologyDescriptionChanged', ({ previousDescription, newDescription }) => {
      this.#topology = newDescription
      const { error } = newDescription
      if (error && error !== previousDescription.error && failureCode(error) === AUTH_FAILED) {
        this.#report('login', error.name)
      }
    })
    client.on('connectionReady', () => (this.#reported = undefined))
    client.once('open', () => (this.#connected = true))
  }

  /** The driver's log destination. */
  write({ message }: { readonly message?: string }): void {
    if (this.#connected && message === SELECTION_FAILED) {
      this.#report('outage', MongoServerSelectionError.name)
    }
  }

  #report(step: 'login' | 'outage', error: string): void {
    if (!this.#topology || this.#reported === step) return
    this.#reported = step
    logUnreachable(step, error, describeServers(this.#topology), this.#topology.type)
  }
}

/**
 * No socketTimeoutMS: it would cut off any query slower than the limit, while
 * the driver's monitor already gives up on a silent server within its 10 s
 * heartbeat plus the connect timeout, and interrupts what is waiting on it.
 */
export function createClient(uri: string): MongoClient {
  const laterFailures = new LaterFailures()
  const client = new AppMongoClient(uri, {
    serverSelectionTimeoutMS: SERVER_SELECTION_TIMEOUT_MS,
    connectTimeoutMS: CONNECT_TIMEOUT_MS,
    maxIdleTimeMS: MAX_IDLE_TIME_MS,
    // Whatever the address says: a secondary can lag, and sign-in would take a
    // user made a moment ago for one that is gone (src/lib/auth-adapter.ts).
    // The object, not the string 'primary': that one keeps a maxStalenessSeconds
    // from the address, and the driver then throws.
    readPreference: ReadPreference.primary,
    readPreferenceTags: [],
    mongodbLogComponentSeverities: { serverSelection: 'debug' },
    mongodbLogPath: laterFailures,
  })
  laterFailures.watch(client)
  // On Vercel, keeps the instance awake until its idle connections have closed;
  // does nothing anywhere else.
  attachDatabasePool(client)
  return client
}
