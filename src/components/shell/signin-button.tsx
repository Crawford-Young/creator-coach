'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { getProviders, signIn } from 'next-auth/react'
import { Button, type ButtonProps } from '@/lib/ui'
import { cn } from '@/lib/utils'

// The page cannot see the visitor press Stop, so the button frees itself.
const RETRY_AFTER_MS = 10_000

type SigninStatus = 'idle' | 'pending' | 'slow' | 'failed'

const PROBLEM: Partial<Readonly<Record<SigninStatus, string>>> = {
  slow: 'Twitch has not opened yet. Try again if nothing happens.',
  failed: 'Could not start the sign-in. Check your connection, then try again.',
}

interface SigninButtonProps {
  readonly label?: string
  readonly variant?: ButtonProps['variant']
  readonly className?: string
  /** Where Twitch sends the visitor back to. */
  readonly redirectTo?: string
}

export function SigninButton({
  label = 'Continue with Twitch',
  variant,
  className,
  redirectTo = '/',
}: SigninButtonProps): React.JSX.Element {
  const [status, setStatus] = useState<SigninStatus>('idle')
  // State only updates on the next render; a double click is faster than that.
  const started = useRef(false)
  // A slow attempt must not undo the one that replaced it.
  const latestAttempt = useRef(0)
  const isPending = status === 'pending'

  const finish = useCallback((outcome: SigninStatus): void => {
    started.current = false
    setStatus(outcome)
  }, [])

  useEffect(() => {
    // Back from Twitch can restore this page as it was left: pending.
    function handlePageShow(event: PageTransitionEvent): void {
      if (event.persisted) finish('idle')
    }
    window.addEventListener('pageshow', handlePageShow)
    return () => window.removeEventListener('pageshow', handlePageShow)
  }, [finish])

  useEffect(() => {
    if (!isPending) return
    const timer = setTimeout(() => finish('slow'), RETRY_AFTER_MS)
    return () => clearTimeout(timer)
  }, [isPending, finish])

  async function handleSignIn(): Promise<void> {
    if (started.current) return
    started.current = true
    setStatus('pending')
    const attempt = (latestAttempt.current += 1)
    try {
      // Without this, signIn() leaves the page when our server does not answer.
      const providers = await getProviders()
      if (attempt !== latestAttempt.current) return
      if (!providers) throw new Error('Auth.js did not answer')
      // Resolves as the browser starts to leave, so the button stays pending.
      await signIn('twitch', { redirectTo })
    } catch {
      if (attempt === latestAttempt.current) finish('failed')
    }
  }

  return (
    <>
      <Button
        type="button"
        variant={variant}
        onClick={handleSignIn}
        // Not `disabled`, which would drop keyboard focus and fade the label.
        aria-disabled={isPending}
        className={cn('aria-disabled:cursor-default pointer-coarse:min-h-11', className)}
      >
        {isPending ? 'Opening Twitch…' : label}
      </Button>
      {PROBLEM[status] !== undefined && (
        <p role="alert" className="basis-full text-sm text-destructive-text">
          {PROBLEM[status]}
        </p>
      )}
    </>
  )
}
