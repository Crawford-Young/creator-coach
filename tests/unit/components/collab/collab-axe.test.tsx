import { describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'jest-axe'
import AppLayout from '@/app/(app)/layout'
import { CollabFrame } from '@/components/collab/collab-frame'
import { CollabSkeleton } from '@/components/collab/collab-skeleton'
import { CollabView } from '@/components/collab/collab-view'
import type { CollabFinder } from '@/lib/collab/finder'
import { LOADED_AT, readyCollab } from '../../../fixtures/collab'

vi.mock('next/navigation', () => ({
  usePathname: () => '/raids',
  useRouter: () => ({ refresh: vi.fn() }),
}))

async function renderInShell(children: React.ReactNode): Promise<HTMLElement> {
  const { container } = await act(async () =>
    render(
      <AppLayout>
        <CollabFrame>{children}</CollabFrame>
      </AppLayout>,
    ),
  )
  return container
}

function view(finder: CollabFinder): React.JSX.Element {
  return (
    <CollabView
      finder={finder}
      sentences={Promise.resolve({ '501': 'Your crowd likes roguelikes.' })}
      intros={Promise.resolve({})}
      loadedAt={LOADED_AT}
    />
  )
}

async function violationIds(container: HTMLElement): Promise<string[]> {
  const results = await axe(container)
  return results.violations.map((violation) => violation.id)
}

describe('Collab surface accessibility', () => {
  it.each<[string, React.JSX.Element]>([
    ['ranked picks', view(readyCollab({ poolSize: 40 }))],
    ['the learning list', view(readyCollab({ isLearning: true }))],
    ['an empty list', view(readyCollab({ picks: [] }))],
    ['a failed Twitch read', view({ status: 'unavailable' })],
    ['a refused sign-in', view({ status: 'reauth' })],
    ['unread profile hours', view(readyCollab({ ownHours: { status: 'profile_unreadable' } }))],
    ['the loading state', <CollabSkeleton key="skeleton" />],
  ])('raises no violations for %s', async (_case, children) => {
    expect(await violationIds(await renderInShell(children))).toEqual([])
  })

  it('raises no violations once a refresh could not reach the server', async () => {
    vi.stubGlobal('fetch', async () => Promise.reject(new TypeError('Failed to fetch')))
    const container = await renderInShell(view(readyCollab()))
    await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))

    expect(await screen.findByText(/was not refreshed/)).toBeInTheDocument()
    expect(await violationIds(container)).toEqual([])
    vi.unstubAllGlobals()
  })

  it('raises no violations with a copied intro on screen', async () => {
    const user = userEvent.setup()
    const container = await renderInShell(view(readyCollab()))
    await user.click(screen.getByRole('button', { name: 'Copy intro for Nova' }))
    expect(await violationIds(container)).toEqual([])
  })
})
