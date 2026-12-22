'use client'

import { signIn } from 'next-auth/react'
import { Button } from '@/lib/ui'

/** Signing in again is what grants new scopes and revives a dead token (the Auth.js signIn event). */
export function RaidSigninButton(): React.JSX.Element {
  async function handleSignIn(): Promise<void> {
    await signIn('twitch', { redirectTo: '/raids' })
  }

  return (
    <Button type="button" className="min-h-11 sm:min-h-0" onClick={handleSignIn}>
      Continue with Twitch
    </Button>
  )
}
