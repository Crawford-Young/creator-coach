import { logger } from '@/lib/logger'

/** Where a sign-in can fail. Closed: a log line never names anything else. */
export type AuthStep =
  | 'configuration'
  | 'start-sign-in'
  | 'oauth-callback'
  | 'load-user'
  | 'create-user'
  | 'link-account'
  | 'create-session'
  | 'load-session'
  | 'end-session'
  | 'provision-creator'
  | 'sync-twitch-account'

const MAX_CAUSES = 4
/** Shape of driver and library codes, such as `ENOTFOUND` or `OAUTH_RESPONSE_BODY_ERROR`. */
const SAFE_CODE = /^[A-Z][A-Z0-9_]*$/

/** Auth.js error types, by step. Any other type is a configuration fault. */
const STEP_BY_TYPE: ReadonlyMap<string, AuthStep> = new Map([
  ['MissingCSRF', 'start-sign-in'],
  ['OAuthSignInError', 'start-sign-in'],
  ['SignInError', 'start-sign-in'],
  ['CallbackRouteError', 'oauth-callback'],
  ['InvalidCheck', 'oauth-callback'],
  ['OAuthCallbackError', 'oauth-callback'],
  ['OAuthProfileParseError', 'oauth-callback'],
  ['OAuthAccountNotLinked', 'link-account'],
  ['SignOutError', 'end-session'],
  // The adapter calls src/lib/auth-adapter.ts does not name: renewing or ending a session.
  ['AdapterError', 'load-session'],
  ['SessionTokenError', 'load-session'],
])

interface ErrorDetails {
  readonly type?: unknown
  readonly code?: unknown
  readonly status?: unknown
  readonly cause?: unknown
}

/** An Auth.js error's `type`: its class names are minified in a production build. */
function authType(error: Error): string | null {
  const { type } = error as ErrorDetails
  return typeof type === 'string' ? type : null
}

/** The error and what caused it. Auth.js keeps the underlying error in `cause.err`. */
function chainOf(error: unknown): readonly Error[] {
  const chain: Error[] = []
  let current = error
  while (current instanceof Error && chain.length < MAX_CAUSES) {
    chain.push(current)
    const { cause } = current
    current = cause instanceof Error ? cause : (cause as { err?: unknown } | undefined)?.err
  }
  return chain
}

/**
 * The HTTP status of a request that was refused. The OAuth library puts it on
 * the error, or leaves the whole response as the cause when its body has no
 * `error` field. Twitch: 403 is a wrong client secret, 400 a bad code or address.
 */
function statusOf(error: Error): number | null {
  const { cause, status } = error as ErrorDetails
  if (cause instanceof Response) return cause.status
  return typeof status === 'number' ? status : null
}

function nameOf(error: Error): string {
  const { code } = error as ErrorDetails
  const isSafe = typeof code === 'number' || (typeof code === 'string' && SAFE_CODE.test(code))
  return [authType(error) ?? error.name, isSafe ? code : null, statusOf(error)]
    .filter((part) => part !== null)
    .join(' ')
}

/** Errors already written, so that Auth.js reporting one again adds no line. */
const written = new WeakSet<Error>()

/**
 * Writes one line for a failed sign-in step: the step and the errors' names and
 * codes, plus the HTTP status of a refused request. Never a message, which can
 * hold tokens, emails, ids or the database URI.
 */
export function logStepFailure(step: AuthStep, error: unknown): void {
  const chain = chainOf(error)
  for (const link of chain) written.add(link)
  logger.error({ step, errors: chain.map(nameOf) }, 'sign-in step failed')
}

/** Auth.js's `logger.error`, which by default prints whole errors to the console. */
export function logAuthError(error: Error): void {
  // Auth.js wraps a failed adapter call and reports it up to twice more;
  // src/lib/auth-adapter.ts has already named its step.
  if (chainOf(error).some((link) => written.has(link))) return
  const type = authType(error)
  // Untyped errors come from reaching Twitch to start a sign-in, or from a malformed request.
  logStepFailure(
    type === null ? 'start-sign-in' : (STEP_BY_TYPE.get(type) ?? 'configuration'),
    error,
  )
}
