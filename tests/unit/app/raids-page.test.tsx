import { Suspense, type ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import RaidsPage from '@/app/(app)/raids/page'
import { RaidsSkeleton } from '@/components/raids/raids-skeleton'
import { requireDashboardCreator } from '@/lib/dashboard-auth'
import { loadRaidFinder } from '@/lib/raids/finder'

vi.mock('@/lib/dashboard-auth', () => ({ requireDashboardCreator: vi.fn() }))
vi.mock('@/lib/raids/access', () => ({
  loadRaidAccess: async () => ({ status: 'ready', account: {} }),
}))
vi.mock('@/lib/raids/finder', () => ({ loadRaidFinder: vi.fn() }))
vi.mock('@/lib/raids/sentences', () => ({ getFitSentences: vi.fn() }))
vi.mock('@/lib/collab/finder', () => ({ loadCollabTab: vi.fn() }))
vi.mock('@/lib/actions/raids', () => ({}))

const openRaids = (): Promise<ReactElement> => RaidsPage({ searchParams: Promise.resolve({}) })

beforeEach(() => {
  vi.mocked(requireDashboardCreator).mockResolvedValue({ id: 'creator' } as never)
  vi.mocked(loadRaidFinder).mockReturnValue(new Promise(() => {}))
})

describe('/raids while Twitch is slow', () => {
  it('hands over the loading state without waiting for Twitch', async () => {
    const page = await openRaids()

    expect(page.type).toBe(Suspense)
    expect((page.props as { fallback: ReactElement }).fallback.type).toBe(RaidsSkeleton)
  })

  // Outside the boundary, so a signed-out visitor gets a real redirect, not a streamed one.
  it('checks who is asking before it shows anything', async () => {
    const redirect = new Error('NEXT_REDIRECT')
    vi.mocked(requireDashboardCreator).mockRejectedValue(redirect)

    await expect(openRaids()).rejects.toBe(redirect)
  })
})
