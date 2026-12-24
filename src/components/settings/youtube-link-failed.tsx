'use client'

import { useEffect } from 'react'
import { Alert, AlertDescription } from '@/lib/ui'

/** What each flag of the Google callback means; any other value gets the general message. */
const MESSAGES = new Map([
  [
    'different_channel',
    'That is a different YouTube channel from the one connected here. Choose the connected channel and try again.',
  ],
  [
    'channel_taken',
    'That YouTube channel is already connected to another Creator Coach account, so nothing changed. Sign in with that account to see its numbers, or connect a different channel.',
  ],
  ['our_side', 'Could not connect YouTube because of a problem on our side. Try again later.'],
])
const OTHER_MESSAGE =
  'Could not connect YouTube. Try again with the Google account that owns your channel, and allow everything Google asks for.'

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
      <AlertDescription>{MESSAGES.get(flag) ?? OTHER_MESSAGE}</AlertDescription>
    </Alert>
  )
}
