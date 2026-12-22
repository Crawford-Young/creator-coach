import { beforeEach, describe, expect, it, vi } from 'vitest'
import { signOutToSignin } from '@/components/shell/sign-out'

const { signOut, toastError } = vi.hoisted(() => ({ signOut: vi.fn(), toastError: vi.fn() }))

vi.mock('next-auth/react', () => ({ signOut }))
vi.mock('sonner', () => ({ toast: { error: toastError } }))

const SIGNED_OUT = 'http://localhost:3000/signin'
const FAILED = 'Could not sign out. Try again.'

describe('signOutToSignin', () => {
  const assign = vi.spyOn(window.location, 'assign')

  beforeEach(() => {
    signOut.mockReset()
    toastError.mockReset()
    assign.mockReset()
  })

  it('leaves for the sign-in page once the session has ended', async () => {
    signOut.mockResolvedValueOnce({ url: SIGNED_OUT })

    await signOutToSignin()

    expect(signOut).toHaveBeenCalledWith({ redirect: false, redirectTo: '/signin' })
    expect(assign).toHaveBeenCalledWith(SIGNED_OUT)
    expect(toastError).not.toHaveBeenCalled()
  })

  // Leaving would look signed out while the session is still open.
  it.each([
    ['the request never arrives', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['the CSRF check fails', () => Promise.resolve({ url: `${SIGNED_OUT}?error=MissingCSRF` })],
    ['the server answers with an error', () => Promise.resolve({ message: 'Server error' })],
  ])('stays and says so when %s', async (_case, answer) => {
    signOut.mockImplementationOnce(answer)

    await signOutToSignin()

    expect(assign).not.toHaveBeenCalled()
    expect(toastError).toHaveBeenCalledWith(FAILED)
  })
})
