'use client'

import { signOutToSignin } from '@/components/shell/sign-out'
import { Button } from '@/lib/ui'

export function SignOutButton(): React.JSX.Element {
  return (
    <Button
      type="button"
      variant="outline"
      onClick={signOutToSignin}
      className="pointer-coarse:min-h-11"
    >
      Sign out
    </Button>
  )
}
