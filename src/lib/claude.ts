import Anthropic, { AnthropicError, APIConnectionError, APIError } from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import type { z } from 'zod'

// The fastest current model: every question is short. verified: 2026-12
const MODEL = 'claude-haiku-5-5'

export type ClaudeFailure = 'timeout' | 'connection' | 'api' | 'invalid_output' | 'unexpected'

/**
 * What a failure is reported as. The SDK's own errors are never passed on: they
 * can carry response headers and text quoted from the model or the prompt.
 */
export class ClaudeError extends Error {
  readonly kind: ClaudeFailure
  readonly status: number | null

  constructor(task: string, kind: ClaudeFailure, status: number | null = null) {
    super(`Claude ${task} failed: ${kind}${status === null ? '' : ` (${status})`}`)
    this.name = 'ClaudeError'
    this.kind = kind
    this.status = status
  }
}

export interface ClaudeQuestion<T> {
  /** Names the call in an error report. */
  readonly task: string
  readonly apiKey: string
  readonly system: string
  /** Untrusted text goes here only, never into `system`: it is sent as one JSON document. */
  readonly data: unknown
  readonly schema: z.ZodType<T>
  readonly maxTokens: number
  readonly timeoutMs: number
}

function classifyFailure(task: string, error: unknown, signal: AbortSignal): ClaudeError {
  // Checked first: an abort surfaces as a different error at each stage of the call.
  if (signal.aborted) return new ClaudeError(task, 'timeout')
  if (error instanceof APIConnectionError) return new ClaudeError(task, 'connection')
  if (error instanceof APIError) return new ClaudeError(task, 'api', error.status ?? null)
  if (error instanceof AnthropicError) return new ClaudeError(task, 'invalid_output')
  return new ClaudeError(task, 'unexpected')
}

/** One call, no retry. Rejects only with `ClaudeError`. */
export async function askClaude<T>(question: ClaudeQuestion<T>): Promise<T> {
  // A signal rather than the SDK's `timeout`, which stops counting once headers arrive.
  const signal = AbortSignal.timeout(question.timeoutMs)
  try {
    const client = new Anthropic({ apiKey: question.apiKey, maxRetries: 0, logLevel: 'off' })
    const message = await client.messages.parse(
      {
        model: MODEL,
        max_tokens: question.maxTokens,
        system: question.system,
        messages: [{ role: 'user', content: JSON.stringify(question.data) }],
        output_config: { effort: 'low', format: zodOutputFormat(question.schema) },
      },
      { signal },
    )
    if (!message.parsed_output) throw new AnthropicError('no output')
    return message.parsed_output
  } catch (error) {
    throw classifyFailure(question.task, error, signal)
  }
}
