import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CollabFrame } from '@/components/collab/collab-frame'

const refresh = vi.hoisted(() => vi.fn())
const isServerReachable = vi.hoisted(() => vi.fn<() => Promise<boolean>>())
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
vi.mock('@/lib/reachable', () => ({ isServerReachable }))

const NOT_REFRESHED =
  'Could not reach the server, so this page was not refreshed. Check your connection, then try again.'

beforeEach(() => {
  refresh.mockReset()
  isServerReachable.mockReset().mockResolvedValue(true)
})

describe('CollabFrame refresh', () => {
  it('refreshes when the server answers', async () => {
    render(<CollabFrame>list</CollabFrame>)

    await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))

    await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
    expect(screen.queryByText(NOT_REFRESHED)).toBeNull()
  })

  it('stays on the page and says so when the server cannot be reached', async () => {
    isServerReachable.mockResolvedValue(false)
    render(<CollabFrame>list</CollabFrame>)

    await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))

    expect(refresh).not.toHaveBeenCalled()
    expect(await screen.findByText(NOT_REFRESHED)).toHaveAttribute('aria-live', 'polite')
    expect(screen.getByText('list')).toBeInTheDocument()

    isServerReachable.mockResolvedValue(true)
    await userEvent.click(await screen.findByRole('button', { name: 'Refresh' }))
    expect(screen.queryByText(NOT_REFRESHED)).toBeNull()
  })
})
