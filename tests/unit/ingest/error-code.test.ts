// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { z, ZodError } from 'zod'
import { CollectionNotWritableError } from '@/db/writable'
import { classifyIngestError } from '@/lib/ingest/error-code'
import { ReauthRequiredError, TokenRefreshError } from '@/lib/connectors/token-refresh'
import {
  TwitchApiError,
  TwitchRateLimitError,
  TwitchValidationError,
} from '@/lib/connectors/twitch'
import { YoutubeApiError } from '@/lib/connectors/youtube'
import { YoutubeBackfillError } from '@/lib/connectors/youtube-analytics'

const HTTP_SERVER_ERROR = 500

function realZodError(): ZodError {
  const result = z.object({ id: z.string() }).safeParse({})
  if (result.success) throw new Error('expected parse failure')
  return result.error
}

describe('classifyIngestError', () => {
  it('maps ReauthRequiredError to reauth_required', () => {
    expect(classifyIngestError(new ReauthRequiredError('c1', 'twitch'))).toBe('reauth_required')
  })

  it('maps TwitchValidationError to refresh_failed', () => {
    expect(classifyIngestError(new TwitchValidationError('c1'))).toBe('refresh_failed')
  })

  it('maps TwitchRateLimitError to rate_limited', () => {
    expect(classifyIngestError(new TwitchRateLimitError())).toBe('rate_limited')
  })

  it('maps TwitchApiError to api_error', () => {
    expect(classifyIngestError(new TwitchApiError(HTTP_SERVER_ERROR))).toBe('api_error')
  })

  it('maps YoutubeApiError carrying a status to api_error', () => {
    expect(classifyIngestError(new YoutubeApiError('bad', HTTP_SERVER_ERROR))).toBe('api_error')
  })

  it('maps YoutubeApiError without a status to envelope_invalid', () => {
    expect(classifyIngestError(new YoutubeApiError('bad envelope'))).toBe('envelope_invalid')
  })

  it('maps YoutubeBackfillError carrying a status to api_error', () => {
    expect(classifyIngestError(new YoutubeBackfillError('quota', HTTP_SERVER_ERROR))).toBe(
      'api_error',
    )
  })

  it('maps YoutubeBackfillError without a status to envelope_invalid', () => {
    expect(classifyIngestError(new YoutubeBackfillError('bad envelope'))).toBe('envelope_invalid')
  })

  it.each([
    [429, 'rate_limited'],
    [HTTP_SERVER_ERROR, 'api_error'],
  ])('maps a token refresh answered with %i to %s', (status, code) => {
    expect(classifyIngestError(new TokenRefreshError('youtube', status))).toBe(code)
  })

  it('maps ZodError to envelope_invalid', () => {
    expect(classifyIngestError(realZodError())).toBe('envelope_invalid')
  })

  it('maps a request that ran out of time to api_error', async () => {
    const signal = AbortSignal.timeout(0)
    await new Promise((resolve) => signal.addEventListener('abort', resolve))
    expect(classifyIngestError(signal.reason)).toBe('api_error')
  })

  it('maps any other abort to internal_error', () => {
    expect(classifyIngestError(AbortSignal.abort().reason)).toBe('internal_error')
  })

  it('maps a missing index or collection to database_not_ready', () => {
    expect(classifyIngestError(new CollectionNotWritableError('contentItems'))).toBe(
      'database_not_ready',
    )
  })

  it('maps a plain Error to internal_error', () => {
    expect(classifyIngestError(new Error('secret detail'))).toBe('internal_error')
  })

  it('maps a non-Error throw to internal_error', () => {
    expect(classifyIngestError('a string')).toBe('internal_error')
  })
})
