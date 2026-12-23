// @ts-check
// Names a database failure without the driver's text, and tells an outage from
// an answer. Plain .mjs for the same reason as index-specs.mjs: plain node
// (scripts/db-indexes.mjs, scripts/deploy-indexes.mjs) and the app both use it.

import { MongoNetworkError, MongoServerSelectionError } from 'mongodb'

/**
 * Every way the index step of a deploy can end, with the exit status that
 * tells scripts/deploy-indexes.mjs: a number cannot carry a driver's text. Any
 * other status is a crash, and counts as `other`.
 *
 * @typedef {keyof typeof INDEX_STEP_STATUS} IndexStepCode
 */
export const INDEX_STEP_STATUS = Object.freeze({
  ok: 0,
  other: 1,
  vercel_env_missing: 64, // found by the deploy step itself
  uri_missing: 65,
  uri_invalid: 66,
  host_not_found: 67,
  unreachable: 68,
  auth_failed: 69,
  not_permitted: 70,
  duplicates: 71,
  index_conflict: 72,
  plain_collection: 73,
  timed_out: 74, // connected, but not finished
})

const ATLAS_ERROR_CODE = 8000

/** AuthenticationFailed, and Atlas's own "bad auth" @type {readonly unknown[]} */
export const AUTH_FAILED_CODES = [18, ATLAS_ERROR_CODE]

/** The domain has no such name, or no mongodb+srv records. */
const NOT_FOUND_CODES = ['ENOTFOUND', 'ENODATA']

/** @type {readonly (readonly [IndexStepCode, readonly unknown[]])[]} */
const SERVER_VERDICTS = [
  ['auth_failed', AUTH_FAILED_CODES],
  ['not_permitted', [13]],
  ['duplicates', [11000]],
  ['index_conflict', [85, 86]],
]

/**
 * The codes of an outage. A closed list: a certificate this side rejects (a
 * wrong option) or a cluster name without SRV records is not one.
 */
export const NETWORK_CODES = [
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'EPIPE',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  // DNS, for a host and for the mongodb+srv lookup
  'ENOTFOUND',
  'EAI_AGAIN',
  'ESERVFAIL',
  'ETIMEOUT',
  // How Atlas turns away an address that is not on its access list
  'ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR',
]

/**
 * @param {unknown} error
 * @returns {unknown}
 */
const codeOf = (error) => /** @type {{ code?: unknown } | undefined} */ (error)?.code

/**
 * What lies behind an error: every server's own error for a failed selection,
 * the chain of causes for the rest.
 *
 * @param {Error} error
 * @returns {unknown[]}
 */
function causesOf(error) {
  const direct =
    error instanceof MongoServerSelectionError
      ? [...(error.reason?.servers.values() ?? [])].map((server) => server.error)
      : [error.cause]
  return direct.flatMap((cause) =>
    cause instanceof Error ? [cause, ...causesOf(cause)] : (cause ?? []),
  )
}

/**
 * Whether the driver may use every server that answered. It drops a server of
 * another replica set, or lists it as unknown without an error.
 *
 * @param {MongoServerSelectionError} error
 * @param {ReadonlySet<string>} answered
 * @returns {boolean}
 */
function acceptsAnswers({ reason }, answered) {
  return [...answered].every((address) => {
    const server = reason?.servers.get(address)
    return server !== undefined && (server.error !== null || server.type !== 'Unknown')
  })
}

/**
 * Whether the database could not be reached. Strict: anything a server said
 * (not authorised, duplicate keys, wrong options) is false, also when it is
 * only the cause of a network error. A replica set without a primary is true.
 *
 * @param {unknown} error
 * @param {ReadonlySet<string>} [answered] addresses of the servers that answered this client
 * @returns {boolean}
 */
export function isUnreachable(error, answered = new Set()) {
  if (!(error instanceof Error)) return false
  return [error, ...causesOf(error)].every((part) =>
    part instanceof MongoServerSelectionError
      ? acceptsAnswers(part, answered)
      : part instanceof MongoNetworkError || NETWORK_CODES.some((code) => code === codeOf(part)),
  )
}

/**
 * The IndexStepCode of an error, from error types and codes only.
 *
 * @param {unknown} error
 * @param {{ answered?: ReadonlySet<string>, loggedIn?: boolean }} [context] `answered` as in isUnreachable
 * @returns {IndexStepCode}
 */
export function classifyFailure(error, { answered, loggedIn = false } = {}) {
  if (!(error instanceof Error)) return 'other'
  const codes = [error, ...causesOf(error)].map(codeOf).filter((code) => code !== undefined)
  // Atlas has one code for a refused login and, later, a refused command.
  if (loggedIn && codes.includes(ATLAS_ERROR_CODE)) return 'not_permitted'
  const verdict = SERVER_VERDICTS.find(([, known]) => codes.some((code) => known.includes(code)))
  if (verdict) return verdict[0]
  if (codes.length > 0 && codes.every((code) => NOT_FOUND_CODES.some((known) => known === code))) {
    return 'host_not_found'
  }
  return isUnreachable(error, answered) ? 'unreachable' : 'other'
}

/**
 * What went wrong, without the driver's message: that can name the hosts, or
 * hold the stored values that break a unique index. The codes of the errors
 * behind it follow in brackets, or, when no server gave one, what the driver
 * took the servers for: that tells a silent server from a missing primary.
 *
 * @param {unknown} error
 * @returns {string}
 */
export function describeError(error) {
  if (!(error instanceof Error)) return 'unknown error'
  const { codeName } = /** @type {{ codeName?: unknown }} */ (error)
  const causes = new Set(causesOf(error).map(codeOf))
  causes.delete(undefined)
  if (causes.size === 0 && error instanceof MongoServerSelectionError && error.reason) {
    causes.add(error.reason.type)
    for (const { type } of error.reason.servers.values()) causes.add(type)
  }
  return [error.name, codeOf(error), codeName, causes.size > 0 && `(${[...causes].join(', ')})`]
    .filter((part) => part !== undefined && part !== false)
    .join(' ')
}
