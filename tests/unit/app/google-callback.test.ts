// @vitest-environment node
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/tenant', () => ({
  requireCreator: vi.fn().mockResolvedValue({ id: 'creator-1' }),
  UnauthorizedError: class extends Error {},
}))
vi.mock('@/lib/connections/google-link', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/connections/google-link')>()),
  handleGoogleCallback: vi.fn(),
}))

import { GET } from '@/app/api/connections/google/callback/route'
import {
  ChannelLookupError,
  DifferentChannelError,
  handleGoogleCallback,
  ScopeDeniedError,
} from '@/lib/connections/google-link'

async function redirectAfter(error: unknown): Promise<URL> {
  vi.mocked(handleGoogleCallback).mockRejectedValueOnce(error)
  const response = await GET(
    new NextRequest('http://localhost:3000/api/connections/google/callback?code=c&state=s'),
  )
  return new URL(response.headers.get('location') ?? '')
}

describe('google callback failures', () => {
  beforeEach(() => {
    vi.mocked(handleGoogleCallback).mockReset()
  })

  it('names a different channel in the redirect', async () => {
    const target = await redirectAfter(new DifferentChannelError())
    expect(target.searchParams.get('googleLinkError')).toBe('different_channel')
  })

  it.each([
    ['a missing channel', new ChannelLookupError()],
    ['refused scopes', new ScopeDeniedError()],
    ['anything unexpected', new Error('boom')],
  ])('keeps the general value for %s', async (_label, error) => {
    const target = await redirectAfter(error)
    expect(target.searchParams.get('googleLinkError')).toBe('1')
  })
})
