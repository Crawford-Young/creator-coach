// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const REQUIRED = [
  'AUTH_SECRET',
  'AUTH_TWITCH_ID',
  'AUTH_TWITCH_SECRET',
  'AUTH_GOOGLE_ID',
  'AUTH_GOOGLE_SECRET',
  'TOKEN_ENC_KEY',
  'CRON_SECRET',
]

async function loadWith(uri: string): Promise<unknown> {
  vi.stubEnv('MONGODB_URI', uri)
  return (await import('@/env')).env.MONGODB_URI
}

beforeEach(() => {
  vi.resetModules()
  vi.stubEnv('SKIP_ENV_VALIDATION', '')
  for (const name of REQUIRED) vi.stubEnv(name, 'placeholder')
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

it.each([
  'mongodb://a.example:27017,b.example:27017/app?replicaSet=rs0',
  'mongodb+srv://user:p%40ss@cluster.example/',
])('accepts %s', async (uri) => {
  await expect(loadWith(uri)).resolves.toBe(uri)
})

it('refuses a password with an unescaped @, without printing it', async () => {
  const print = vi.spyOn(console, 'error').mockImplementation(() => {})

  await expect(loadWith('mongodb://user:hunter2@x@db.example/')).rejects.toThrow(
    'Invalid environment variables',
  )

  const printed = JSON.stringify(print.mock.calls)
  expect(printed).toContain('MONGODB_URI')
  expect(printed).not.toContain('hunter2')
})

it('refuses an address that createClient would throw on', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})

  await expect(loadWith('mongodb://db.example/?maxStalenessSeconds=120')).rejects.toThrow(
    'Invalid environment variables',
  )
})
