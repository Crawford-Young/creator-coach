import { signOut } from 'next-auth/react'
import { toast } from 'sonner'

const SIGNED_OUT_PATH = '/signin'

export async function signOutToSignin(): Promise<void> {
  try {
    const { url } = await signOut({ redirect: false, redirectTo: SIGNED_OUT_PATH })
    // A refused sign-out resolves too, with an error page or no address at all.
    const { pathname, search } = new URL(url, window.location.origin)
    if (`${pathname}${search}` !== SIGNED_OUT_PATH) throw new Error('Sign-out was refused')
    window.location.assign(url)
  } catch {
    toast.error('Could not sign out. Try again.')
  }
}
