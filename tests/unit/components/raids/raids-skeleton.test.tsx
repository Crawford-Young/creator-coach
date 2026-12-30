import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { RaidsSkeleton } from '@/components/raids/raids-skeleton'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

describe('RaidsSkeleton', () => {
  it('shows the heading, the Raid tab and what is being waited for', () => {
    render(<RaidsSkeleton />)

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Raids & collabs')
    expect(screen.getByRole('link', { current: 'page' })).toHaveTextContent('Raid')
    expect(screen.getByRole('status')).toHaveTextContent('Asking Twitch…')
    expect(screen.getByRole('button', { name: 'Refresh' })).toHaveAttribute('aria-disabled', 'true')
  })
})
