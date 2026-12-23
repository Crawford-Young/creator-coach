import { vi } from 'vitest'

export interface SentClaudeRequest {
  readonly system: string
  readonly content: string
  readonly body: Readonly<Record<string, unknown>>
}

export interface ClaudeStub {
  readonly sent: SentClaudeRequest[]
  reply: (init: RequestInit) => Response | Promise<Response>
}

/** A Claude reply holding one structured output, or none for an empty string. */
export function claudeMessage(output: unknown, stopReason = 'end_turn'): Response {
  const text = typeof output === 'string' ? output : JSON.stringify(output)
  return Response.json({
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'stub',
    content: text === '' ? [] : [{ type: 'text', text }],
    stop_reason: stopReason,
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 },
  })
}

/** Stubs the Messages API. Any other request rejects: nothing here can reach the network. */
export function stubClaude(): ClaudeStub {
  const stub: ClaudeStub = { sent: [], reply: () => claudeMessage({}) }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
      const url = new URL(input instanceof Request ? input.url : input)
      // Path only: ANTHROPIC_BASE_URL can point the SDK at any host.
      if (!url.pathname.endsWith('/v1/messages')) throw new Error(`unexpected fetch: ${url.href}`)
      const body = JSON.parse(String(init.body))
      stub.sent.push({ system: body.system, content: body.messages[0].content, body })
      return stub.reply(init)
    }),
  )
  return stub
}
