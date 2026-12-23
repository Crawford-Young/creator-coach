// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'

const SECRET = 'placeholder-eventsub-secret'

async function configWith(
  vars: Record<string, string>,
): Promise<{ readonly callback: string; readonly secret: string } | null> {
  vi.stubEnv('EVENTSUB_SECRET', SECRET)
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://coach.example')
  vi.stubEnv('VERCEL_ENV', '')
  for (const [name, value] of Object.entries(vars)) vi.stubEnv(name, value)
  vi.resetModules()
  return (await import('@/lib/eventsub/config')).getRaidSubscriptionConfig()
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('getRaidSubscriptionConfig', () => {
  it.each(['', 'production'])('builds the callback when VERCEL_ENV is "%s"', async (vercelEnv) => {
    await expect(configWith({ VERCEL_ENV: vercelEnv })).resolves.toEqual({
      callback: 'https://coach.example/api/eventsub/twitch',
      secret: SECRET,
    })
  })

  it.each([
    ['no secret', { EVENTSUB_SECRET: '' }],
    ['a Vercel preview', { VERCEL_ENV: 'preview' }],
    ['vercel dev', { VERCEL_ENV: 'development' }],
    ['http', { NEXT_PUBLIC_APP_URL: 'http://coach.example' }],
    ['localhost', { NEXT_PUBLIC_APP_URL: 'https://localhost:3000' }],
    ['a localhost subdomain', { NEXT_PUBLIC_APP_URL: 'https://app.localhost' }],
    ['127.0.0.1', { NEXT_PUBLIC_APP_URL: 'https://127.0.0.1' }],
    ['::1', { NEXT_PUBLIC_APP_URL: 'https://[::1]:3000' }],
  ])('is off for %s', async (_label, vars) => {
    await expect(configWith(vars)).resolves.toBeNull()
  })

  it.each(['too-short', 'x'.repeat(101), 'not-ascii-é-secret'])(
    'env validation refuses the secret "%s"',
    async (secret) => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      // CI turns validation off for the whole unit run.
      const vars = { SKIP_ENV_VALIDATION: '', EVENTSUB_SECRET: secret }
      await expect(configWith(vars)).rejects.toThrow('Invalid environment variables')
      expect(logged).toHaveBeenCalledWith(expect.anything(), [
        expect.objectContaining({ path: ['EVENTSUB_SECRET'] }),
      ])
    },
  )
})
