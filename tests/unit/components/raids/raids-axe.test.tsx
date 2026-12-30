import { describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'jest-axe'
import AppLayout from '@/app/(app)/layout'
import { RaidAccessPrompt } from '@/components/raids/raid-access-prompt'
import { RaidsSkeleton } from '@/components/raids/raids-skeleton'
import { RaidsView, type RaidsViewProps } from '@/components/raids/raids-view'
import type { RaidFinder } from '@/lib/raids/finder'
import { LOADED_AT, offlineFinder, readyFinder } from '../../../fixtures/raids'

vi.mock('next/navigation', () => ({
  usePathname: () => '/raids',
  useRouter: () => ({ refresh: vi.fn() }),
}))
vi.mock('next-auth/react', () => ({ signIn: vi.fn() }))

async function violationIds(container: HTMLElement): Promise<string[]> {
  const results = await axe(container)
  return results.violations.map((violation) => violation.id)
}

async function renderInShell(
  finder: RaidFinder,
  actions: Partial<Pick<RaidsViewProps, 'cancelRaid' | 'dontSuggest'>> = {},
): Promise<HTMLElement> {
  const { container } = await act(async () =>
    render(
      <AppLayout>
        <RaidsView
          finder={finder}
          sentences={Promise.resolve({ '9501': 'Your crowd likes roguelikes.' })}
          loadedAt={LOADED_AT}
          startRaid={async () => ({ ok: true, startedAt: LOADED_AT })}
          cancelRaid={async () => ({ ok: true })}
          dontSuggest={async () => ({ ok: true })}
          suggestAgain={async () => ({ ok: true })}
          {...actions}
        />
      </AppLayout>,
    ),
  )
  return container
}

describe('Raids surface accessibility', () => {
  it.each<[string, RaidFinder]>([
    ['a live list', readyFinder({ poolSize: 240, isPartial: true })],
    ['the offline list', offlineFinder()],
    ['an empty list', readyFinder({ candidates: [] })],
    ['a failed Twitch read', { status: 'unavailable' }],
    [
      'a pending raid',
      readyFinder({
        pendingRaid: {
          toBroadcasterId: '501',
          toLogin: 'nova_plays',
          startedAt: new Date().toISOString(),
        },
      }),
    ],
  ])('raises no violations for %s', async (_case, finder) => {
    expect(await violationIds(await renderInShell(finder))).toEqual([])
  })

  it('raises no violations once a refresh could not reach the server', async () => {
    vi.stubGlobal('fetch', async () => Promise.reject(new TypeError('Failed to fetch')))
    const container = await renderInShell(readyFinder())
    await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))

    expect(await screen.findByText(/was not refreshed/)).toBeInTheDocument()
    expect(await violationIds(container)).toEqual([])
    vi.unstubAllGlobals()
  })

  it('raises no violations while the list loads', async () => {
    const { container } = render(
      <AppLayout>
        <RaidsSkeleton />
      </AppLayout>,
    )

    expect(await violationIds(container)).toEqual([])
  })

  it('raises no violations while a cancel is on its way', async () => {
    const container = await renderInShell(
      readyFinder({
        pendingRaid: {
          toBroadcasterId: '501',
          toLogin: 'nova_plays',
          startedAt: new Date().toISOString(),
        },
      }),
      { cancelRaid: () => new Promise(() => {}) },
    )
    await userEvent.click(screen.getByRole('button', { name: 'Cancel raid' }))

    expect(screen.getByRole('button', { name: 'Canceling' })).toBeInTheDocument()
    expect(await violationIds(container)).toEqual([])
  })

  it('raises no violations while a channel is being removed', async () => {
    const container = await renderInShell(readyFinder(), {
      dontSuggest: () => new Promise(() => {}),
    })
    await userEvent.click(screen.getByRole('button', { name: "Don't suggest Nova" }))

    expect(screen.getByText('Removing Nova from your suggestions…')).toBeInTheDocument()
    expect(await violationIds(container)).toEqual([])
  })

  it('raises no violations while Undo shows', async () => {
    const container = await renderInShell(readyFinder())
    await userEvent.click(screen.getByRole('button', { name: "Don't suggest Nova" }))

    expect(screen.getByRole('button', { name: 'Undo: suggest Nova again' })).toBeInTheDocument()
    expect(await violationIds(container)).toEqual([])
  })

  it('raises no violations once the session has ended', async () => {
    const container = await renderInShell(readyFinder(), {
      dontSuggest: async () => ({ ok: false, code: 'signed_out' }),
    })
    await userEvent.click(screen.getByRole('button', { name: "Don't suggest Nova" }))

    expect(screen.getByRole('button', { name: 'Continue with Twitch' })).toBeInTheDocument()
    expect(await violationIds(container)).toEqual([])
  })

  it('raises no violations with the confirm dialog open', async () => {
    await renderInShell(readyFinder())
    await userEvent.click(screen.getByRole('button', { name: 'Raid Nova' }))

    // The dialog alone: Radix hides the page behind it with aria-hidden and a focus
    // trap, which axe reads as focusable content inside a hidden tree.
    expect(await violationIds(await screen.findByRole('alertdialog'))).toEqual([])
  })

  it.each(['no_twitch', 'reauth', 'missing_scopes'] as const)(
    'raises no violations for the %s prompt',
    async (status) => {
      const { container } = render(
        <AppLayout>
          <RaidAccessPrompt status={status} />
        </AppLayout>,
      )

      expect(await violationIds(container)).toEqual([])
    },
  )
})
