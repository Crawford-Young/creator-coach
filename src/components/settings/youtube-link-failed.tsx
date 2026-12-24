'use client'

import { useEffect } from 'react'
import { Alert, AlertDescription } from '@/lib/ui'

/** The one failure another try does not fix; every other flag gets the plain message. */
const DIFFERENT_CHANNEL = 'different_channel'

export interface YoutubeLinkFailedProps {
  readonly flag: string
}

/**
 * Google sent the creator back without a usable link. The flag leaves the URL
 * at once, so a reload or a later save does not report the same failure again.
 */
export function YoutubeLinkFailed({ flag }: YoutubeLinkFailedProps): React.JSX.Element {
  useEffect(() => {
    window.history.replaceState(null, '', window.location.pathname)
  }, [])

  return (
    <Alert variant="destructive">
      <AlertDescription>
        {flag === DIFFERENT_CHANNEL
          ? 'That is a different YouTube channel from the one connected here. Choose the connected channel and try again.'
          : 'Could not connect YouTube. Try again.'}
      </AlertDescription>
    </Alert>
  )
}
