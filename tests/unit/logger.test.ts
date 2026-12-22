import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const pinoSpy = vi.hoisted(() => vi.fn())

vi.mock('pino', () => ({ default: pinoSpy }))

const PRETTY_TRANSPORT = { target: 'pino-pretty', options: { colorize: true } }

async function optionsFor(nodeEnv: string): Promise<unknown> {
  vi.stubEnv('NODE_ENV', nodeEnv)
  await import('@/lib/logger')
  return pinoSpy.mock.lastCall?.[0]
}

describe('logger configuration', () => {
  beforeEach(() => {
    vi.resetModules()
    pinoSpy.mockClear()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('is silent with no transport under test', async () => {
    expect(await optionsFor('test')).toStrictEqual({ level: 'silent' })
  })

  it('logs info and above as plain JSON in production', async () => {
    expect(await optionsFor('production')).toStrictEqual({ level: 'info' })
  })

  it('logs debug and above through pino-pretty in development', async () => {
    expect(await optionsFor('development')).toStrictEqual({
      level: 'debug',
      transport: PRETTY_TRANSPORT,
    })
  })
})
