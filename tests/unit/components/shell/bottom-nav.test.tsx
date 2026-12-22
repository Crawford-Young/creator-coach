import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { BottomNav } from '@/components/shell/bottom-nav'

const pathname = vi.hoisted(() => ({ current: '/' }))

vi.mock('next/navigation', () => ({
  usePathname: () => pathname.current,
}))

vi.mock('@/components/shell/sidebar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/shell/sidebar')>()
  return {
    ...actual,
    NAV_ITEMS: [
      ...actual.NAV_ITEMS,
      { href: '/long', label: 'A section with a long name', shortLabel: 'Long', icon: null },
    ],
  }
})

describe('BottomNav', () => {
  it('shows the short label of a section that has one', () => {
    render(<BottomNav />)

    expect(screen.getByRole('link', { name: 'Long' })).toHaveAttribute('href', '/long')
  })

  it('links to every section from a landmark of its own', () => {
    pathname.current = '/'
    render(<BottomNav />)

    const nav = screen.getByRole('navigation', { name: 'Bottom navigation' })
    expect(within(nav).getByRole('link', { name: 'Overview' })).toHaveAttribute('href', '/')
    expect(within(nav).getByRole('link', { name: 'Content' })).toHaveAttribute('href', '/content')
    expect(within(nav).getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings')
  })

  it('marks the section that owns the current page', () => {
    pathname.current = '/content/64b000000000000000000001'
    render(<BottomNav />)

    expect(screen.getByRole('link', { name: 'Content' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Overview' })).not.toHaveAttribute('aria-current')
  })
})
