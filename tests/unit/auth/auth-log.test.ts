// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { logAuthError, logStepFailure } from '@/lib/auth-log'
import { logger } from '@/lib/logger'

let errorLog: MockInstance<typeof logger.error>
beforeEach(() => {
  errorLog = vi.spyOn(logger, 'error')
})
afterEach(() => vi.restoreAllMocks())

/** An Auth.js error as the production bundle ships it: minified name, readable type. */
function authError(type: string, cause?: unknown): Error {
  return Object.assign(new Error('secret message', { cause }), { name: 'd3', type })
}

describe('logStepFailure', () => {
  it.each([
    ['a driver number', 11000, 'Error 11000'],
    ['a library code', 'ENOTFOUND', 'Error ENOTFOUND'],
    ['free text', 'user a@b.test', 'Error'],
    ['an object', { token: 'x' }, 'Error'],
  ])('writes %s as code only when it is safe', (_label, code, expected) => {
    logStepFailure('load-user', Object.assign(new Error('secret message'), { code }))

    expect(errorLog.mock.calls).toEqual([
      [{ step: 'load-user', errors: [expected] }, 'sign-in step failed'],
    ])
  })

  it('stops following causes that point back at themselves', () => {
    const error = new Error('loop')
    error.cause = error

    logStepFailure('load-user', error)

    expect(errorLog.mock.calls[0]?.[0]).toEqual({
      step: 'load-user',
      errors: ['Error', 'Error', 'Error', 'Error'],
    })
  })

  it('writes a line for a thrown value that is not an error', () => {
    logStepFailure('load-user', 'secret text')

    expect(errorLog.mock.calls[0]?.[0]).toEqual({ step: 'load-user', errors: [] })
  })
})

describe('logAuthError', () => {
  it.each([
    ['OAuthAccountNotLinked', 'link-account'],
    ['CallbackRouteError', 'oauth-callback'],
    ['MissingCSRF', 'start-sign-in'],
    ['MissingSecret', 'configuration'],
  ])('names the step of %s and the error behind it', (type, step) => {
    logAuthError(authError(type, { err: new TypeError('secret message'), provider: 'twitch' }))

    expect(errorLog.mock.calls.map(([fields]) => fields)).toEqual([
      { step, errors: [type, 'TypeError'] },
    ])
  })
})
