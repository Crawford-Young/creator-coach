import { afterEach, describe, expect, it, vi } from 'vitest'
import { isServerReachable } from '@/lib/reachable'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('isServerReachable', () => {
  it('asks our own server for a small static file, never the cache', async () => {
    const fetch = vi.fn(async () => new Response(null))
    vi.stubGlobal('fetch', fetch)

    await expect(isServerReachable()).resolves.toBe(true)

    expect(fetch).toHaveBeenCalledExactlyOnceWith('/icon.svg', {
      method: 'HEAD',
      cache: 'no-store',
      signal: expect.any(AbortSignal),
    })
  })

  it('counts any answer, whatever its status', async () => {
    vi.stubGlobal('fetch', async () => new Response(null, { status: 503 }))
    await expect(isServerReachable()).resolves.toBe(true)
  })

  it('is false when no answer comes', async () => {
    vi.stubGlobal('fetch', async () => Promise.reject(new TypeError('Failed to fetch')))
    await expect(isServerReachable()).resolves.toBe(false)
  })
})
