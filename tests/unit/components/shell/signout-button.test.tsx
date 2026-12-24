import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'jest-axe'
import { getCsrfToken, signOut } from 'next-auth/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SignoutButton } from '@/components/shell/signout-button'
import { SidebarContext } from '@/lib/ui'

vi.mock('next-auth/react', () => ({ getCsrfToken: vi.fn(), signOut: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), dismiss: vi.fn() } }))

const mockGetCsrfToken = vi.mocked(getCsrfToken)
const mockSignOut = vi.mocked(signOut)
const FAILED = /could not sign out\. check your connection, then try again\./i
const TOAST_ID = 'toast-1'

beforeEach(() => {
  mockGetCsrfToken.mockReset().mockResolvedValue('token')
  mockSignOut.mockReset().mockResolvedValue(undefined as never)
  vi.mocked(toast.error).mockReset().mockReturnValue(TOAST_ID)
  vi.mocked(toast.dismiss).mockReset()
})

const idleButton = (): HTMLElement => screen.getByRole('button', { name: 'Sign out' })
const pendingButton = (): Promise<HTMLElement> =>
  screen.findByRole('button', { name: 'Signing out' })

const inSidebar = (collapsed: boolean): React.JSX.Element => (
  <SidebarContext.Provider value={{ collapsed }}>
    <SignoutButton />
  </SidebarContext.Provider>
)
const renderCollapsed = (): ReturnType<typeof render> => render(inSidebar(true))

describe.each([
  ['with a label', () => render(<SignoutButton />)],
  ['as an icon in a collapsed sidebar', renderCollapsed],
])('SignoutButton %s', (_label, renderButton) => {
  it('signs out and goes to /signin', async () => {
    renderButton()

    await userEvent.click(idleButton())

    expect(mockSignOut).toHaveBeenCalledWith({ redirectTo: '/signin' })
  })

  it('signs out once on a double click', async () => {
    renderButton()
    const button = idleButton()

    // Both clicks land before React renders the pending state.
    act(() => {
      button.click()
      button.click()
    })
    await pendingButton()

    expect(mockGetCsrfToken).toHaveBeenCalledTimes(1)
    expect(mockSignOut).toHaveBeenCalledTimes(1)
  })

  it('keeps focus and says it is working while the browser leaves', async () => {
    renderButton()

    await userEvent.click(idleButton())

    const button = await pendingButton()
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).toHaveFocus()
  })

  it('is ready again when the browser restores the page with Back', async () => {
    renderButton()
    await userEvent.click(idleButton())
    await pendingButton()

    fireEvent(window, Object.assign(new Event('pageshow'), { persisted: false }))
    await pendingButton()
    fireEvent(window, Object.assign(new Event('pageshow'), { persisted: true }))

    await userEvent.click(idleButton())
    expect(mockSignOut).toHaveBeenCalledTimes(2)
  })

  it('stops listening for Back when it leaves the page', () => {
    const added = vi.spyOn(window, 'addEventListener')
    const removed = vi.spyOn(window, 'removeEventListener')
    const pageshow = (spy: typeof added | typeof removed): unknown[] =>
      spy.mock.calls.filter(([type]) => type === 'pageshow').map(([, listener]) => listener)

    renderButton().unmount()

    expect(pageshow(added)).toHaveLength(1)
    expect(pageshow(removed)).toEqual(pageshow(added))
    added.mockRestore()
    removed.mockRestore()
  })

  it.each(['dark', 'light'])('has no accessibility violations in %s', async (theme) => {
    document.documentElement.className = theme
    const { container } = renderButton()
    await userEvent.click(idleButton())
    await pendingButton()
    expect((await axe(container)).violations).toEqual([])
  })
})

describe('SignoutButton when our server does not answer', () => {
  const failures = [
    ['gives no CSRF token', () => mockGetCsrfToken.mockResolvedValue('')],
    ['fails the request', () => mockSignOut.mockRejectedValue(new TypeError('fetch failed'))],
  ] as const

  it.each(failures)('says so under the button and can be pressed again: %s', async (_l, fail) => {
    fail()
    render(<SignoutButton />)
    await userEvent.click(idleButton())
    expect(await screen.findByRole('alert')).toHaveTextContent(FAILED)
    expect(toast.error).not.toHaveBeenCalled()

    mockGetCsrfToken.mockResolvedValue('token')
    mockSignOut.mockReset().mockResolvedValue(undefined as never)
    await userEvent.click(idleButton())

    await pendingButton()
    expect(mockSignOut).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('does not post a sign-out without a CSRF token', async () => {
    mockGetCsrfToken.mockResolvedValue('')
    render(<SignoutButton />)

    await userEvent.click(idleButton())

    await screen.findByRole('alert')
    expect(mockSignOut).not.toHaveBeenCalled()
  })

  it.each(failures)('says so in a toast when collapsed: %s', async (_l, fail) => {
    fail()
    renderCollapsed()

    await userEvent.click(idleButton())

    // At the top: at the bottom of a phone the toast would lie over the button.
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(FAILED), {
        position: 'top-center',
      }),
    )
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('takes the toast away when the button is pressed again', async () => {
    mockSignOut.mockRejectedValueOnce(new TypeError('fetch failed'))
    renderCollapsed()
    await userEvent.click(idleButton())
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))

    await userEvent.click(idleButton())

    await pendingButton()
    expect(toast.dismiss).toHaveBeenCalledWith(TOAST_ID)
  })

  describe.each([
    ['collapsed', true],
    ['expanded', false],
  ])('when the sidebar ends up %s', (_label, collapsed) => {
    async function expectFailureShown(): Promise<void> {
      if (collapsed) {
        await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
        expect(screen.queryByRole('alert')).toBeNull()
      } else {
        expect(await screen.findByRole('alert')).toHaveTextContent(FAILED)
      }
    }

    it('shows a failure that came after the toggle there, and only there', async () => {
      let fail = (): void => undefined
      mockSignOut.mockReturnValue(
        new Promise<never>((_resolve, reject) => {
          fail = () => reject(new TypeError('fetch failed'))
        }),
      )
      const { rerender } = render(inSidebar(!collapsed))
      await userEvent.click(idleButton())
      await pendingButton()

      rerender(inSidebar(collapsed))
      await act(async () => fail())

      await expectFailureShown()
      if (!collapsed) expect(toast.error).not.toHaveBeenCalled()
    })

    it('shows a failure that came before the toggle there, and only there', async () => {
      mockSignOut.mockRejectedValue(new TypeError('fetch failed'))
      const { rerender } = render(inSidebar(!collapsed))
      await userEvent.click(idleButton())
      await waitFor(() => expect(idleButton()).toHaveAttribute('aria-disabled', 'false'))

      rerender(inSidebar(collapsed))

      await expectFailureShown()
      if (!collapsed) expect(toast.dismiss).toHaveBeenCalledWith(TOAST_ID)
    })
  })
})
