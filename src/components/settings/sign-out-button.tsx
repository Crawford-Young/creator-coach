'use client'

import { signOutToSignin } from '@/components/shell/sign-out'
import { Button } from '@/lib/ui'

export function SignOutButton(): React.JSX.Element {
  return (
    <Button type="button" variant="outline" onClick={signOutToSignin}>
      Sign out
    </Button>
  )
}
