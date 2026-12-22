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
  // The adapter calls src/lib/auth-adapter.ts does not name: renewing or ending a session.
  ['AdapterError', 'load-session'],
  ['SessionTokenError', 'load-session'],
])

interface ErrorDetails {
  readonly type?: unknown
  readonly code?: unknown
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

function nameOf(error: Error): string {
  const { code } = error as ErrorDetails
  const isSafe = typeof code === 'number' || (typeof code === 'string' && SAFE_CODE.test(code))
  return `${authType(error) ?? error.name}${isSafe ? ` ${code}` : ''}`
}

/** Errors already written, so that Auth.js reporting one again adds no line. */
const written = new WeakSet<Error>()

/**
 * Writes one line for a failed sign-in step: the step and the errors' names and
 * codes. Never a message, which can hold tokens, emails, ids or the database URI.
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
  // Auth.js throws only typed errors, except when reaching Twitch to start a sign-in.
  logStepFailure(
    type === null ? 'start-sign-in' : (STEP_BY_TYPE.get(type) ?? 'configuration'),
    error,
  )
}
