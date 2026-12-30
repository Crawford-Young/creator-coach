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

vi.mock('@/lib/report-error', () => ({ reportError: vi.fn() }))

import { GET } from '@/app/api/connections/google/callback/route'
import {
  ChannelLookupError,
  ChannelTakenError,
  DifferentChannelError,
  ConsentCancelledError,
  handleGoogleCallback,
  ScopeDeniedError,
  StateMismatchError,
  TokenExchangeError,
} from '@/lib/connections/google-link'
import { CollectionNotWritableError } from '@/db/writable'
import { reportError } from '@/lib/report-error'
import { requireCreator, UnauthorizedError } from '@/lib/tenant'

const CALLBACK_URL = 'http://localhost:3000/api/connections/google/callback?code=c&state=s'

async function redirectAfter(error: unknown): Promise<URL> {
  vi.mocked(handleGoogleCallback).mockRejectedValueOnce(error)
  const response = await GET(new NextRequest(CALLBACK_URL))
  return new URL(response.headers.get('location') ?? '')
}

describe('google callback failures', () => {
  beforeEach(() => {
    vi.mocked(handleGoogleCallback).mockReset()
    vi.mocked(reportError).mockReset()
  })

  it('names a different channel in the redirect', async () => {
    const target = await redirectAfter(new DifferentChannelError())
    expect(target.searchParams.get('googleLinkError')).toBe('different_channel')
  })

  it('names a channel that someone else connected in the redirect', async () => {
    const target = await redirectAfter(new ChannelTakenError())
    expect(target.searchParams.get('googleLinkError')).toBe('channel_taken')
  })

  it.each([
    ['a missing channel', new ChannelLookupError()],
    ['refused scopes', new ScopeDeniedError()],
    ['a stale or foreign state', new StateMismatchError()],
    ['a cancelled consent', new ConsentCancelledError()],
  ])('keeps the general value for %s, without an error report', async (_label, error) => {
    const target = await redirectAfter(error)
    expect(target.searchParams.get('googleLinkError')).toBe('1')
    expect(reportError).not.toHaveBeenCalled()
  })

  it.each([
    ['a missing database index', new CollectionNotWritableError('platformAccounts')],
    ['a refused token exchange', new TokenExchangeError()],
    ['anything unexpected', new Error('boom')],
  ])('says %s is on our side and reports it', async (_label, error) => {
    const target = await redirectAfter(error)
    expect(target.searchParams.get('googleLinkError')).toBe('our_side')
    expect(reportError).toHaveBeenCalledWith(error)
  })

  it('sends an expired session back to the dashboard without linking anything', async () => {
    vi.mocked(requireCreator).mockRejectedValueOnce(new UnauthorizedError())
    const response = await GET(new NextRequest(CALLBACK_URL))
    expect(response.headers.get('location')).toBe('http://localhost:3000/')
    expect(handleGoogleCallback).not.toHaveBeenCalled()
  })

  it('says it was our side, and reports it, when nobody could be looked up', async () => {
    const down = new Error('database down')
    vi.mocked(requireCreator).mockRejectedValueOnce(down)
    const response = await GET(new NextRequest(CALLBACK_URL))
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/settings?googleLinkError=our_side',
    )
    expect(reportError).toHaveBeenCalledExactlyOnceWith(down)
    expect(handleGoogleCallback).not.toHaveBeenCalled()
  })
})
