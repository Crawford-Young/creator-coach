import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'jest-axe'
import { getProviders, signIn } from 'next-auth/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SigninButton } from '@/components/shell/signin-button'

vi.mock('next-auth/react', () => ({ getProviders: vi.fn(), signIn: vi.fn() }))

type Settle = PromiseWithResolvers<never>

const mockGetProviders = vi.mocked(getProviders)
const mockSignIn = vi.mocked(signIn)

beforeEach(() => {
  mockGetProviders.mockReset().mockResolvedValue({} as never)
  mockSignIn.mockReset().mockResolvedValue(undefined as never)
})

afterEach(() => vi.useRealTimers())

const idleButton = (): HTMLElement => screen.getByRole('button', { name: 'Continue with Twitch' })
const pendingButton = (): Promise<HTMLElement> =>
  screen.findByRole('button', { name: 'Opening Twitch…' })

describe('SigninButton', () => {
  it('starts a Twitch sign-in that returns to the dashboard', async () => {
    render(<SigninButton />)

    await userEvent.click(idleButton())

    expect(mockSignIn).toHaveBeenCalledWith('twitch', { redirectTo: '/' })
  })

  it('takes its own label and place to return to', async () => {
    render(<SigninButton label="Reconnect Twitch" redirectTo="/settings" />)

    await userEvent.click(screen.getByRole('button', { name: 'Reconnect Twitch' }))

    expect(mockSignIn).toHaveBeenCalledWith('twitch', { redirectTo: '/settings' })
  })

  it('says so and can be pressed again when the page never leaves', async () => {
    vi.useFakeTimers()
    render(<SigninButton />)
    await act(async () => fireEvent.click(idleButton()))

    act(() => vi.advanceTimersByTime(10_000))
    expect(screen.getByRole('alert')).toHaveTextContent(/has not opened yet/i)
    await act(async () => fireEvent.click(idleButton()))

    expect(mockSignIn).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it.each([
    ['answers', (settle: Settle) => settle.resolve({} as never)],
    ['fails', (settle: Settle) => settle.reject(new TypeError('fetch failed'))],
  ])('leaves a second attempt alone when the first %s late', async (_label, settleFirst) => {
    vi.useFakeTimers()
    const first = Promise.withResolvers<never>()
    mockGetProviders.mockReturnValueOnce(first.promise)
    mockGetProviders.mockReturnValueOnce(new Promise<never>(() => undefined))
    render(<SigninButton />)
    fireEvent.click(idleButton())
    act(() => vi.advanceTimersByTime(10_000))
    fireEvent.click(idleButton())

    await act(async () => settleFirst(first))

    expect(screen.getByRole('button', { name: 'Opening Twitch…' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(mockSignIn).not.toHaveBeenCalled()
  })

  it('gives a second attempt its full wait after a quick failure', async () => {
    vi.useFakeTimers()
    mockGetProviders.mockResolvedValueOnce(null)
    render(<SigninButton />)
    await act(async () => fireEvent.click(idleButton()))
    act(() => vi.advanceTimersByTime(6_000))
    await act(async () => fireEvent.click(idleButton()))

    act(() => vi.advanceTimersByTime(6_000))

    expect(screen.getByRole('button', { name: 'Opening Twitch…' })).toBeInTheDocument()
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
