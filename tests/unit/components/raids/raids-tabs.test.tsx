import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import type { LinkProps } from 'next/link'
import { RaidsTabs } from '@/components/raids/raids-tabs'

const useLinkStatus = vi.hoisted(() => vi.fn())
const prefetches = vi.hoisted((): unknown[] => [])
vi.mock('next/link', async (importOriginal) => {
  const { default: Link } = await importOriginal<typeof import('next/link')>()
  return {
    useLinkStatus,
    default: (props: LinkProps) => {
      prefetches.push(props.prefetch)
      return <Link {...props} />
    },
  }
})

beforeEach(() => {
  prefetches.length = 0
  useLinkStatus.mockReset().mockReturnValue({ pending: false })
})

describe('RaidsTabs', () => {
  it.each([
    ['raid', 'Raid'],
    ['collab', 'Collab'],
  ] as const)('links both tabs and marks %s as the current one', (active, current) => {
    render(<RaidsTabs active={active} />)
    const nav = within(screen.getByRole('navigation', { name: 'Raids and collabs' }))
    expect(nav.getByRole('link', { name: 'Raid' })).toHaveAttribute('href', '/raids')
    expect(nav.getByRole('link', { name: 'Collab' })).toHaveAttribute('href', '/raids?tab=collab')
    expect(nav.getByRole('link', { current: 'page' })).toHaveTextContent(current)
  })

  it('never loads a tab before it is clicked', () => {
    render(<RaidsTabs active="raid" />)
    expect(prefetches).toEqual([false, false])
  })

  it('marks only the tab whose page is on its way, without changing its name', () => {
    useLinkStatus.mockReturnValueOnce({ pending: false }).mockReturnValueOnce({ pending: true })
    render(<RaidsTabs active="raid" />)
    const markIn = (name: string): Element | null =>
      screen.getByRole('link', { name }).querySelector('[data-pending]')
    expect(markIn('Collab')).toHaveAttribute('aria-hidden', 'true')
    expect(markIn('Raid')).toBeNull()
  })

  it('tells screen readers which page is loading, and only then', () => {
    const { rerender } = render(<RaidsTabs active="raid" />)
    const link = screen.getByRole('link', { name: 'Collab' })
    const region = link.querySelector('[aria-live="polite"]')
    expect(region).toBeEmptyDOMElement()

    useLinkStatus.mockReturnValueOnce({ pending: false }).mockReturnValueOnce({ pending: true })
    rerender(<RaidsTabs active="raid" />)
    // The same element, so the change is announced.
    expect(region).toHaveTextContent('Loading Collab')
    expect(link).toHaveAccessibleName('Collab')
  })

  it('draws the pending mark unlike the underline of the current tab, moving or not', () => {
    useLinkStatus.mockReturnValue({ pending: true })
    render(<RaidsTabs active="raid" />)
    const mark = screen.getByRole('link', { name: 'Collab' }).querySelector('[data-pending]')
    expect(mark).toHaveClass('border-dashed')
  })
})
