import { afterEach, describe, it, expect, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AppSidebar, NAV_ITEMS } from '@/components/shell/sidebar'

const pathname = vi.hoisted(() => ({ current: '/' }))

vi.mock('next/navigation', () => ({
  usePathname: () => pathname.current,
}))

const signOutToSignin = vi.hoisted(() => vi.fn())

vi.mock('@/components/shell/sign-out', () => ({ signOutToSignin }))

afterEach(() => {
  localStorage.clear()
  signOutToSignin.mockReset()
})

describe('AppSidebar', () => {
  it('renders Overview and Content nav links pointing at their routes', () => {
    pathname.current = '/'
    render(<AppSidebar />)

    expect(screen.getByRole('link', { name: /overview/i })).toHaveAttribute('href', '/')
    expect(screen.getByRole('link', { name: /content/i })).toHaveAttribute('href', '/content')
  })

  it('links to settings beside sign out, outside the section links', () => {
    pathname.current = '/settings'
    render(<AppSidebar />)

    const settings = screen.getByRole('link', { name: 'Settings' })
    expect(settings).toHaveAttribute('href', '/settings')
    expect(settings).toHaveAttribute('aria-current', 'page')
    expect(NAV_ITEMS.map((item) => item.href)).not.toContain('/settings')
  })

  it('marks Overview active when the pathname is /', () => {
    pathname.current = '/'
    render(<AppSidebar />)

    expect(screen.getByRole('link', { name: /overview/i })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: /content/i })).not.toHaveAttribute('aria-current')
  })

  it('marks Content active when the pathname is /content', () => {
    pathname.current = '/content'
    render(<AppSidebar />)

    expect(screen.getByRole('link', { name: /content/i })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: /overview/i })).not.toHaveAttribute('aria-current')
  })

  it('links to the raids page and marks it active there', () => {
    pathname.current = '/raids'
    render(<AppSidebar />)

    const link = screen.getByRole('link', { name: 'Raids & collabs' })
    expect(link).toHaveAttribute('href', '/raids')
    expect(link).toHaveAttribute('aria-current', 'page')
  })

  // P-11: an item drill-down lives under /content, so the section stays lit.
  it('keeps Content active on a nested /content/[id] page', () => {
    pathname.current = '/content/64b000000000000000000001'
    render(<AppSidebar />)

    expect(screen.getByRole('link', { name: /content/i })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: /overview/i })).not.toHaveAttribute('aria-current')
  })

  it('offers Sign out below the navigation', () => {
    pathname.current = '/'
    render(<AppSidebar />)

    const button = screen.getByRole('button', { name: 'Sign out' })
    expect(screen.getByRole('navigation')).not.toContainElement(button)
    expect(button).toHaveTextContent('Sign out')
  })

  it('keeps Sign out as a named icon when collapsed', async () => {
    pathname.current = '/'
    render(<AppSidebar />)

    await userEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))

    const button = screen.getByRole('button', { name: 'Sign out' })
    expect(button).toHaveTextContent(/^$/)
    localStorage.clear()
  })

  // A bare prefix test would light Content for an unrelated /contents route.
  it('matches whole path segments only', () => {
    pathname.current = '/contentious'
    render(<AppSidebar />)

    expect(screen.getByRole('link', { name: /content/i })).not.toHaveAttribute('aria-current')
  })

  it('names a collapsed item in a tooltip, and leaves an expanded one alone', async () => {
    pathname.current = '/'
    const user = userEvent.setup()
    render(<AppSidebar />)

    await user.hover(screen.getByRole('link', { name: /content/i }))
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    await user.hover(screen.getByRole('link', { name: /content/i }))
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Content')
  })

  // Focus stands in for the hover: both open the tooltip, focus without a delay.
  it('does not spring a tooltip open for an item visited before collapsing', async () => {
    pathname.current = '/'
    const user = userEvent.setup()
    render(<AppSidebar />)

    act(() => screen.getByRole('link', { name: /content/i }).focus())
    await user.click(screen.getByRole('button', { name: 'Collapse sidebar' }))

    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  // The mouse rests on an item while the keyboard works the toggle.
  it('forgets an open tooltip when the sidebar expands under it', async () => {
    pathname.current = '/'
    const user = userEvent.setup()
    render(<AppSidebar />)

    await user.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    act(() => screen.getByRole('link', { name: /content/i }).focus())
    expect(await screen.findByRole('tooltip')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }))
    act(() => screen.getByRole('link', { name: /content/i }).blur())
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('signs out', async () => {
    const user = userEvent.setup()
    render(<AppSidebar />)

    await user.click(screen.getByRole('button', { name: 'Sign out' }))

    expect(signOutToSignin).toHaveBeenCalledOnce()
  })
})
