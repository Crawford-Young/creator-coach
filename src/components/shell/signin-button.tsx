'use client'

import { useEffect, useRef, useState } from 'react'
import { getProviders, signIn } from 'next-auth/react'
import { Button, Spinner } from '@/lib/ui'

const SIGNIN_REDIRECT = '/'

type SigninStatus = 'idle' | 'pending' | 'failed'

export function SigninButton(): React.JSX.Element {
  const [status, setStatus] = useState<SigninStatus>('idle')
  // State only updates on the next render; a double click is faster than that.
  const started = useRef(false)

  useEffect(() => {
    // Back from Twitch can restore this page as it was left: pending.
    function handlePageShow(event: PageTransitionEvent): void {
      if (!event.persisted) return
      started.current = false
      setStatus('idle')
    }
    window.addEventListener('pageshow', handlePageShow)
    return () => window.removeEventListener('pageshow', handlePageShow)
  }, [])

  async function handleSignIn(): Promise<void> {
    if (started.current) return
    started.current = true
    setStatus('pending')
    try {
      // Without this, signIn() leaves the page when our server does not answer.
      if (!(await getProviders())) throw new Error('Auth.js did not answer')
      // Resolves as the browser starts to leave, so the button stays pending.
      await signIn('twitch', { redirectTo: SIGNIN_REDIRECT })
    } catch {
      started.current = false
      setStatus('failed')
    }
  }

  const isPending = status === 'pending'
  return (
    <>
      {/* aria-disabled, not disabled: a disabled button drops keyboard focus. */}
      <Button
        type="button"
        onClick={handleSignIn}
        aria-disabled={isPending}
        className="min-w-48 aria-disabled:cursor-progress"
      >
        {isPending && <Spinner size="sm" aria-hidden="true" />}
        {isPending ? 'Opening Twitch' : 'Continue with Twitch'}
      </Button>
      {status === 'failed' && (
        <p role="alert" className="mt-3 basis-full text-sm text-destructive-text">
          Could not start the sign-in. Check your connection, then try again.
        </p>
      )}
    </>
  )
}
