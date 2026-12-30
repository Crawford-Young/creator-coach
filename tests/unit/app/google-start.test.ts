// @vitest-environment node
import { NextRequest } from 'next/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/tenant', () => ({
  requireCreator: vi.fn().mockResolvedValue({ id: 'creator-1' }),
  UnauthorizedError: class extends Error {},
}))

vi.mock('@/lib/report-error', () => ({ reportError: vi.fn() }))

import { GET } from '@/app/api/connections/google/start/route'
import { GOOGLE_STATE_COOKIE } from '@/lib/connections/google-link'
import { reportError } from '@/lib/report-error'
import { requireCreator, UnauthorizedError } from '@/lib/tenant'

const request = new NextRequest('http://localhost:3000/api/connections/google/start')

describe('google start', () => {
  it('sends a signed-in creator to Google with the state it stores', async () => {
    const response = await GET(request)
    const target = new URL(response.headers.get('location') ?? '')
    expect(target.host).toBe('accounts.google.com')
    expect(response.cookies.get(GOOGLE_STATE_COOKIE)?.value).toBe(target.searchParams.get('state'))
  })

  it('sends an expired session back to the dashboard, which asks for a sign-in', async () => {
    vi.mocked(requireCreator).mockRejectedValueOnce(new UnauthorizedError())
    const response = await GET(request)
    expect(response.headers.get('location')).toBe('http://localhost:3000/')
    expect(response.cookies.get(GOOGLE_STATE_COOKIE)).toBeUndefined()
  })

  it('reports any other failure and says on settings that it was ours', async () => {
    const down = new Error('database down')
    vi.mocked(requireCreator).mockRejectedValueOnce(down)
    const response = await GET(request)
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/settings?googleLinkError=our_side',
    )
    expect(response.cookies.get(GOOGLE_STATE_COOKIE)).toBeUndefined()
    expect(reportError).toHaveBeenCalledExactlyOnceWith(down)
  })
})
