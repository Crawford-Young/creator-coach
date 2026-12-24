'use client'

import { getProviders, signIn } from 'next-auth/react'
import { useLeavingAction } from '@/components/shell/use-leaving-action'
import { Button, Spinner } from '@/lib/ui'
import { cn } from '@/lib/utils'

interface SigninButtonProps {
  readonly className?: string
  /** Where Twitch sends the visitor back to. */
  readonly redirectTo?: string
}

// Resolves as the browser starts to leave for Twitch.
async function goToTwitch(redirectTo: string): Promise<void> {
  // Without this, signIn() leaves the page when our server does not answer.
  if (!(await getProviders())) throw new Error('Auth.js did not answer')
  await signIn('twitch', { redirectTo })
}

export function SigninButton({
  className,
  redirectTo = '/',
}: SigninButtonProps): React.JSX.Element {
  const { status, start } = useLeavingAction(() => goToTwitch(redirectTo))

  const isPending = status === 'pending'
  return (
    <>
      {/* aria-disabled, not disabled: a disabled button drops keyboard focus. */}
      <Button
        type="button"
        onClick={start}
        aria-disabled={isPending}
        className={cn('min-w-48 aria-disabled:cursor-progress', className)}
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
