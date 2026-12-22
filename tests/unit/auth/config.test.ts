// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'

// next-auth imports next/server and next/headers at module load time — both are
// Next.js server internals not available in the Vitest node environment.
// We mock the top-level next-auth export so only the plain `authConfig` object
// (which has no Next.js dependencies) is exercised in this test.
vi.mock('next-auth', () => ({
  default: vi.fn(() => ({
    handlers: {},
    auth: vi.fn(),
    signIn: vi.fn(),
    signOut: vi.fn(),
  })),
}))

vi.mock('@/lib/provision', () => ({
  provisionCreator: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/lib/connections/twitch-sync', () => ({
  syncTwitchAccount: vi.fn().mockResolvedValue(undefined),
}))

import { authConfig } from '@/lib/auth'
import { provisionCreator } from '@/lib/provision'
import { syncTwitchAccount } from '@/lib/connections/twitch-sync'

describe('auth config', () => {
  it('registers the twitch provider', () => {
    const ids = authConfig.providers.map((p) => (typeof p === 'function' ? p().id : p.id))
    expect(ids).toContain('twitch')
  })
  it('uses an adapter', () => {
    expect(authConfig.adapter).toBeDefined()
  })
  it('requests only the scopes the app uses', () => {
    const twitch = authConfig.providers.find(
      (p) => (typeof p === 'function' ? p().id : p.id) === 'twitch',
    )
    const provider = typeof twitch === 'function' ? twitch() : twitch
    // @auth/core merges `options` over defaults at request-time via parseProviders().
    // At config-object level, our authorization override lives in provider.options.
    // We must read the scope from options to verify what we actually configured.
    const options = (provider as { options?: { authorization?: { params?: { scope?: string } } } })
      ?.options
    const scope = options?.authorization?.params?.scope ?? ''
    // The provider is OIDC: dropping the default `openid` scope makes Twitch
    // omit id_token and the callback dies "id_token property must be a string".
    expect(scope.split(' ').toSorted()).toEqual([
      'channel:manage:raids',
      'channel:read:subscriptions',
      'moderator:read:followers',
      'openid',
      'user:read:email',
      'user:read:follows',
    ])
    expect(scope).not.toContain('channel:manage:broadcast')
  })
  it('signIn event provisions the creator then syncs the twitch account with the event account', async () => {
    const callOrder: string[] = []
    vi.mocked(provisionCreator).mockImplementationOnce(async () => {
      callOrder.push('provision')
      return undefined as never
    })
    vi.mocked(syncTwitchAccount).mockImplementationOnce(async () => {
      callOrder.push('sync')
    })
    const account = { provider: 'twitch', providerAccountId: 'ext-1', type: 'oauth' } as never

    await authConfig.events?.signIn?.({ user: { id: 'u1', name: 'Streamer' }, account } as never)

    expect(provisionCreator).toHaveBeenCalledWith('u1', 'Streamer')
    expect(syncTwitchAccount).toHaveBeenCalledWith('u1', 'Streamer', account)
    expect(callOrder).toEqual(['provision', 'sync'])
  })
})
