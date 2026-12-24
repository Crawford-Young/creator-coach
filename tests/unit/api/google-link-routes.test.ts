// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { requireCreator, handleGoogleCallback, warn } = vi.hoisted(() => ({
  requireCreator: vi.fn(),
  handleGoogleCallback: vi.fn(),
  warn: vi.fn(),
}))

vi.mock('@/lib/tenant', () => ({
  requireCreator,
  UnauthorizedError: class UnauthorizedError extends Error {},
}))
vi.mock('@/lib/logger', () => ({ logger: { warn } }))
vi.mock('@/lib/report-error', () => ({ reportError: vi.fn() }))
vi.mock('@/lib/connections/google-link', async () => ({
  ...(await vi.importActual<typeof import('@/lib/connections/google-link')>(
    '@/lib/connections/google-link',
  )),
  handleGoogleCallback,
}))

import { GET as callback } from '@/app/api/connections/google/callback/route'
import { GET as start } from '@/app/api/connections/google/start/route'
import { ScopeDeniedError, StateMismatchError } from '@/lib/connections/google-link'
import { UnauthorizedError } from '@/lib/tenant'

const ORIGIN = 'http://localhost:3000'

function returnFromGoogle(query: string): Promise<Response> {
  return callback(new NextRequest(`${ORIGIN}/api/connections/google/callback?${query}`))
}

/** The cookie's attributes, `name=value` first. */
function stateCookie(response: Response): readonly string[] {
  return (response.headers.get('set-cookie') ?? '').split('; ')
}

beforeEach(() => {
  vi.clearAllMocks()
  requireCreator.mockResolvedValue({ id: 'creator-1' })
})

describe('Google link callback', () => {
  it('returns to settings once the channel is linked', async () => {
    const response = await returnFromGoogle('code=abc&state=xyz')
    expect(response.headers.get('location')).toBe(`${ORIGIN}/settings`)
  })

  it.each([
    [new StateMismatchError(), '1'],
    [new ScopeDeniedError(), '1'],
    [new Error('down'), 'our_side'],
  ])('returns to settings with a fixed flag after %s', async (error, flag) => {
    handleGoogleCallback.mockRejectedValueOnce(error)
    const response = await returnFromGoogle('error=access_denied&error_description=secret')
    expect(response.headers.get('location')).toBe(`${ORIGIN}/settings?googleLinkError=${flag}`)
    expect(warn).toHaveBeenCalledWith(
      { creatorId: 'creator-1', reason: error.name },
      'google callback link failed',
    )
  })

  it.each([
    ['success', undefined],
    ['failure', new StateMismatchError()],
  ])('clears the state cookie on the path it was set on, after %s', async (_outcome, error) => {
    if (error) handleGoogleCallback.mockRejectedValueOnce(error)
    const set = stateCookie(await start(new NextRequest(`${ORIGIN}/api/connections/google/start`)))
    const cleared = stateCookie(await returnFromGoogle('code=abc&state=xyz'))

    const path = set.find((part) => part.startsWith('Path='))
    expect(path).toBeDefined()
    expect(cleared).toContain(path)
    expect(cleared[0]).toBe('google_link_state=')
    expect(cleared).toContain('Expires=Thu, 01 Jan 1970 00:00:00 GMT')
  })

  it('links nothing for a signed-out visitor', async () => {
    requireCreator.mockRejectedValueOnce(new UnauthorizedError())
    const response = await returnFromGoogle('code=abc&state=xyz')
    expect(response.headers.get('location')).toBe(`${ORIGIN}/`)
    expect(handleGoogleCallback).not.toHaveBeenCalled()
  })
})
