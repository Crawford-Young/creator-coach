import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'jest-axe'
import { getProviders, signIn } from 'next-auth/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SigninButton } from '@/components/shell/signin-button'

vi.mock('next-auth/react', () => ({ getProviders: vi.fn(), signIn: vi.fn() }))

const mockGetProviders = vi.mocked(getProviders)
const mockSignIn = vi.mocked(signIn)

beforeEach(() => {
  mockGetProviders.mockReset().mockResolvedValue({} as never)
  mockSignIn.mockReset().mockResolvedValue(undefined as never)
})

const idleButton = (): HTMLElement => screen.getByRole('button', { name: 'Continue with Twitch' })
const pendingButton = (): Promise<HTMLElement> =>
  screen.findByRole('button', { name: 'Opening Twitch' })

describe('SigninButton', () => {
  it('starts a Twitch sign-in that returns to the dashboard', async () => {
    render(<SigninButton />)

    await userEvent.click(idleButton())

    expect(mockSignIn).toHaveBeenCalledWith('twitch', { redirectTo: '/' })
  })

  it('starts one sign-in on a double click', async () => {
    render(<SigninButton />)
    const button = idleButton()

    // Both clicks land before React renders the pending state.
    act(() => {
      button.click()
      button.click()
    })
    await pendingButton()

    expect(mockGetProviders).toHaveBeenCalledTimes(1)
    expect(mockSignIn).toHaveBeenCalledTimes(1)
  })

  it('keeps focus and says it is working while the browser leaves for Twitch', async () => {
    render(<SigninButton />)

    await userEvent.click(idleButton())

    const button = await pendingButton()
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).toHaveFocus()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it.each([
    ['our server does not answer', () => mockGetProviders.mockResolvedValue(null)],
    ['the request fails', () => mockSignIn.mockRejectedValue(new TypeError('fetch failed'))],
  ])('says so and can be pressed again when %s', async (_label, fail) => {
    fail()
    render(<SigninButton />)
    await userEvent.click(idleButton())
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not start the sign-in/i)

    mockGetProviders.mockResolvedValue({} as never)
    mockSignIn.mockReset().mockResolvedValue(undefined as never)
    await userEvent.click(idleButton())

    await pendingButton()
    expect(mockSignIn).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('is ready again when the browser restores the page with Back', async () => {
    render(<SigninButton />)
    await userEvent.click(idleButton())
    await pendingButton()

    fireEvent(window, Object.assign(new Event('pageshow'), { persisted: false }))
    await pendingButton()
    fireEvent(window, Object.assign(new Event('pageshow'), { persisted: true }))

    await userEvent.click(idleButton())
    expect(mockSignIn).toHaveBeenCalledTimes(2)
  })

  it.each(['dark', 'light'])('has no accessibility violations in %s', async (theme) => {
    document.documentElement.className = theme
    const { container } = render(<SigninButton />)
    await userEvent.click(idleButton())
    await pendingButton()
    expect((await axe(container)).violations).toEqual([])
  })
})
