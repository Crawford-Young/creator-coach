// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { askClaude, type ClaudeQuestion } from '@/lib/claude'
import { claudeMessage, stubClaude, type ClaudeStub } from '../fixtures/claude'

const QUESTION: ClaudeQuestion<{ readonly word: string }> = {
  task: 'weekly hours',
  apiKey: 'test-anthropic-key',
  system: 'Say a word.',
  data: { hint: 'a "quoted" hint' },
  schema: z.object({ word: z.string() }),
  maxTokens: 100,
  timeoutMs: 5_000,
}

let claude: ClaudeStub

beforeEach(() => {
  claude = stubClaude()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('askClaude', () => {
  it('sends the data as one JSON document and returns the checked output', async () => {
    claude.reply = () => claudeMessage({ word: 'hello' })

    expect(await askClaude(QUESTION)).toEqual({ word: 'hello' })

    expect(claude.sent).toHaveLength(1)
    expect(claude.sent[0]?.system).toBe('Say a word.')
    expect(JSON.parse(claude.sent[0]?.content ?? '')).toEqual({ hint: 'a "quoted" hint' })
    expect(claude.sent[0]?.body).toMatchObject({
      max_tokens: 100,
      output_config: { effort: 'low', format: { type: 'json_schema' } },
    })
  })

  it.each([
    [
      'an API error',
      () => Response.json({ error: { message: 'secret' } }, { status: 529 }),
      'api',
      529,
    ],
    ['the wrong shape', () => claudeMessage({ word: 7 }), 'invalid_output', null],
    ['no output', () => claudeMessage('', 'refusal'), 'invalid_output', null],
    ['a dead connection', () => Promise.reject(new TypeError('secret')), 'connection', null],
  ])('fails on %s without retrying or quoting it', async (_name, reply, kind, status) => {
    claude.reply = reply
    const failure = await askClaude(QUESTION).catch((error: unknown) => error)
    expect(failure).toMatchObject({ name: 'ClaudeError', kind, status })
    expect(String(failure)).toContain('weekly hours')
    expect(String(failure)).not.toContain('secret')
    expect(claude.sent).toHaveLength(1)
  })

  it('gives up after its time limit', async () => {
    const abort = new AbortController()
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(abort.signal)
    claude.reply = () => {
      abort.abort()
      return Promise.reject(new DOMException('aborted', 'AbortError'))
    }
    await expect(askClaude(QUESTION)).rejects.toMatchObject({ kind: 'timeout' })
    expect(timeout).toHaveBeenCalledWith(5_000)
  })

  it('names a failure that is not the SDK own as unexpected', async () => {
    const schema = z.object({ word: z.string() })
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(new AbortController().signal)
    claude.reply = () => claudeMessage({ word: 'x' })
    const data: Record<string, unknown> = {}
    data.self = data
    await expect(askClaude({ ...QUESTION, schema, data })).rejects.toMatchObject({
      kind: 'unexpected',
    })
  })
})
