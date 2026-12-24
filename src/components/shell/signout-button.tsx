'use client'

import { useContext, useEffect } from 'react'
import { LogOut } from 'lucide-react'
import { getCsrfToken, signOut } from 'next-auth/react'
import { toast } from 'sonner'
import { useLeavingAction } from '@/components/shell/use-leaving-action'
import { Button, SidebarContext, Spinner } from '@/lib/ui'

const SIGNOUT_REDIRECT = '/signin'
const FAILED = 'Could not sign out. Check your connection, then try again.'
const ICON_SIZE = 16

// Resolves as the browser starts to leave for /signin.
async function endSession(): Promise<void> {
  // Without this, signOut() posts an empty token when our server does not give one.
  if (!(await getCsrfToken())) throw new Error('Auth.js did not answer')
  await signOut({ redirectTo: SIGNOUT_REDIRECT })
}

interface SignoutButtonProps {
  readonly variant?: 'default' | 'ghost' | 'outline'
  readonly className?: string
}

/**
 * Signs out. In a collapsed sidebar it is an icon, and a failure is a toast; the
 * failure moves along when the sidebar is toggled.
 */
export function SignoutButton({ variant, className }: SignoutButtonProps): React.JSX.Element {
  const { collapsed } = useContext(SidebarContext)
  const { status, start } = useLeavingAction(endSession)

  const isPending = status === 'pending'
  const hasFailed = status === 'failed'

  useEffect(() => {
    if (!hasFailed || !collapsed) return
    // At the top: at the bottom of a phone it would lie over the button.
    const id = toast.error(FAILED, { position: 'top-center' })
    return () => void toast.dismiss(id)
  }, [hasFailed, collapsed])

  const label = isPending ? 'Signing out' : 'Sign out'
  const icon = isPending ? (
    <Spinner size="sm" aria-hidden="true" />
  ) : (
    <LogOut size={ICON_SIZE} aria-hidden="true" />
  )
  return (
    <>
      {/* aria-disabled, not disabled: a disabled button drops keyboard focus. */}
      <Button
        type="button"
        variant={variant}
        size={collapsed ? 'sm' : 'default'}
        onClick={start}
        aria-disabled={isPending}
        aria-label={collapsed ? label : undefined}
        className={`aria-disabled:cursor-progress ${className ?? ''}`}
      >
        {icon}
        {!collapsed && label}
      </Button>
      {hasFailed && !collapsed && (
        <p role="alert" className="mt-3 basis-full text-sm text-destructive-text">
          {FAILED}
        </p>
      )}
    </>
  )
}
