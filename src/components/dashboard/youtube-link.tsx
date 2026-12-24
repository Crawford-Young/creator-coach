import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/lib/ui'

const GOOGLE_LINK_PATH = '/api/connections/google/start'

/** Set on the redirect back to the dashboard when the Google callback could not link. */
export const GOOGLE_LINK_ERROR_PARAM = 'googleLinkError'

const LINK_ERRORS = new Map([
  [
    'different_channel',
    'That Google account has a different YouTube channel from the one connected here, so nothing changed. Try again with the Google account that owns the connected channel.',
  ],
  [
    'channel_taken',
    'That YouTube channel is already connected to another Creator Coach account, so nothing changed. Sign in with that account to see its numbers, or connect a different channel.',
  ],
  [
    'our_side',
    "YouTube didn't connect because of a problem on our side. Try again in a few minutes.",
  ],
])
const OTHER_LINK_ERROR =
  "YouTube didn't connect. Try again with the Google account that owns your channel, and allow everything Google asks for."

interface YouTubeLinkButtonProps {
  readonly children: string
}

/** Starts the Google consent flow, for a first connection and a renewed one alike. */
export function YouTubeLinkButton({ children }: YouTubeLinkButtonProps): React.JSX.Element {
  return (
    <Button asChild variant="outline">
      {/* A plain anchor, not next/link: this href is a route handler that
          starts the Google OAuth flow and sets a state cookie, so a Link
          prefetch would fire the flow on hover. */}
      <a href={GOOGLE_LINK_PATH}>{children}</a>
    </Button>
  )
}

/** Offered in the platform list while the creator has no YouTube channel connected. */
export function ConnectYouTubeCard(): React.JSX.Element {
  return (
    <Card>
      <CardHeader className="flex flex-col gap-2">
        <CardTitle>Add your YouTube channel</CardTitle>
        <CardDescription>
          See your YouTube numbers here too: watch time first, then subscribers and views with the
          next daily update. Creator Coach can read your channel, videos and stats, but can&apos;t
          change them.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <YouTubeLinkButton>Connect YouTube</YouTubeLinkButton>
      </CardContent>
    </Card>
  )
}

export interface YouTubeLinkErrorProps {
  /** The request's `googleLinkError` value; null when the last attempt did not fail. */
  readonly code: string | null
}

/** Says why the last connection attempt changed nothing, and what to do next. */
export function YouTubeLinkError({ code }: YouTubeLinkErrorProps): React.JSX.Element | null {
  if (code === null) return null
  return (
    <Alert variant="warning">
      <AlertDescription>{LINK_ERRORS.get(code) ?? OTHER_LINK_ERROR}</AlertDescription>
    </Alert>
  )
}
