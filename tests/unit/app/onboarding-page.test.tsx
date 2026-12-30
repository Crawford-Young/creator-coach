import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'jest-axe'
import { getCsrfToken, signOut } from 'next-auth/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import OnboardingPage from '@/app/onboarding/page'

vi.mock('next/navigation', () => ({ redirect: vi.fn(), useRouter: () => ({ replace: vi.fn() }) }))
vi.mock('next-auth/react', () => ({ getCsrfToken: vi.fn(), signOut: vi.fn() }))
vi.mock('@/lib/auth', () => ({
  auth: vi.fn(() => Promise.resolve({ user: { id: 'u1', name: 'Aria' } })),
}))
vi.mock('@/lib/persona/get', () => ({ getPersonaProfile: vi.fn(() => Promise.resolve(null)) }))
vi.mock('@/lib/actions/persona', () => ({ savePersonaProfile: vi.fn() }))

beforeEach(() => {
  vi.mocked(getCsrfToken).mockReset().mockResolvedValue('token')
  vi.mocked(signOut)
    .mockReset()
    .mockResolvedValue(undefined as never)
})

describe('/onboarding', () => {
  it('offers Sign out after the wizard', async () => {
    render(await OnboardingPage())
    const button = screen.getByRole('button', { name: 'Sign out' })
    const next = screen.getByRole('button', { name: 'Next' })
    expect(next.compareDocumentPosition(button)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)

    await userEvent.click(button)

    expect(signOut).toHaveBeenCalledWith({ redirectTo: '/signin' })
  })

  it.each(['dark', 'light'])('has no accessibility violations in %s', async (theme) => {
    document.documentElement.className = theme
    const { container } = render(await OnboardingPage())

    expect((await axe(container)).violations).toEqual([])
  })
})
