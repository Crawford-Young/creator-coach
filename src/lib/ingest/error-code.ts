import { ZodError } from 'zod'
import { CollectionNotWritableError } from '@/db/writable'
import { ReauthRequiredError } from '@/lib/connectors/token-refresh'
import {
  TwitchApiError,
  TwitchRateLimitError,
  TwitchValidationError,
} from '@/lib/connectors/twitch'
import { YoutubeApiError } from '@/lib/connectors/youtube'
import { YoutubeBackfillError } from '@/lib/connectors/youtube-analytics'

/**
 * Closed set of failure reasons the cron routes may expose. Raw error
 * messages can carry ids, URLs or provider detail and never reach the cron
 * JSON — only one of these codes does.
 */
export type IngestErrorCode =
  | 'reauth_required'
  | 'refresh_failed'
  | 'rate_limited'
  | 'api_error'
  | 'envelope_invalid'
  | 'database_not_ready'
  | 'internal_error'

export function classifyIngestError(error: unknown): IngestErrorCode {
  if (error instanceof ReauthRequiredError) return 'reauth_required'
  if (error instanceof TwitchValidationError) return 'refresh_failed'
  if (error instanceof TwitchRateLimitError) return 'rate_limited'
  if (error instanceof YoutubeApiError || error instanceof YoutubeBackfillError) {
    return error.status === undefined ? 'envelope_invalid' : 'api_error'
  }
  if (error instanceof TwitchApiError) return 'api_error'
  if (error instanceof ZodError) return 'envelope_invalid'
  if (error instanceof CollectionNotWritableError) return 'database_not_ready'
  return 'internal_error'
}
