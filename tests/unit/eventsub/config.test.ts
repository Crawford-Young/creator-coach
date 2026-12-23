// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deriveSigningKey } from '@/lib/eventsub/key'
import { TEST_AUTH_SECRET, TEST_SIGNING_KEY } from '../../fixtures/eventsub'

async function configWith(
  vars: Record<string, string>,
): Promise<{ readonly callback: string; readonly secret: string } | null> {
  vi.stubEnv('AUTH_SECRET', TEST_AUTH_SECRET)
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://coach.example')
  vi.stubEnv('NODE_ENV', 'production')
  vi.stubEnv('VERCEL_ENV', '')
  vi.stubEnv('K_SERVICE', '')
  for (const [name, value] of Object.entries(vars)) vi.stubEnv(name, value)
  vi.resetModules()
  return (await import('@/lib/eventsub/config')).getRaidSubscriptionConfig()
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('getRaidSubscriptionConfig', () => {
  it.each([
    ['Vercel production', { VERCEL_ENV: 'production' }],
    ['Cloud Run', { K_SERVICE: 'creator-coach' }],
  ])('builds the callback on %s', async (_label, vars) => {
    await expect(configWith(vars)).resolves.toEqual({
      callback: 'https://coach.example/api/eventsub/twitch',
      secret: TEST_SIGNING_KEY,
    })
  })

  it.each([
    ['anywhere else, even a production build with the public address', {}],
    ["next dev on production's variables", { NODE_ENV: 'development', VERCEL_ENV: 'production' }],
    ['a Vercel preview', { VERCEL_ENV: 'preview' }],
    ['vercel dev', { VERCEL_ENV: 'development' }],
    ['http', { VERCEL_ENV: 'production', NEXT_PUBLIC_APP_URL: 'http://coach.example' }],
    ['localhost', { VERCEL_ENV: 'production', NEXT_PUBLIC_APP_URL: 'https://localhost:3000' }],
    [
      'a localhost subdomain',
      { VERCEL_ENV: 'production', NEXT_PUBLIC_APP_URL: 'https://app.localhost' },
    ],
    ['127.0.0.1', { VERCEL_ENV: 'production', NEXT_PUBLIC_APP_URL: 'https://127.0.0.1' }],
    ['::1', { VERCEL_ENV: 'production', NEXT_PUBLIC_APP_URL: 'https://[::1]:3000' }],
  ])('is off for %s', async (_label, vars) => {
    await expect(configWith(vars)).resolves.toBeNull()
  })
})

describe('deriveSigningKey', () => {
  it('gives the pinned key, which is not the secret it came from', () => {
    expect(deriveSigningKey(TEST_AUTH_SECRET)).toBe(TEST_SIGNING_KEY)
  })

  it('changes with AUTH_SECRET', () => {
    expect(deriveSigningKey(`${TEST_AUTH_SECRET}2`)).not.toBe(TEST_SIGNING_KEY)
  })
})
