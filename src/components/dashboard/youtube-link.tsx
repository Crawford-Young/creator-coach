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
const DIFFERENT_CHANNEL = 'different_channel'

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
          Watch time shows up first; subscribers and views follow with the next daily update.
          Creator Coach can read your channel, videos and stats, but can&apos;t change them.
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
      <AlertDescription>
        {code === DIFFERENT_CHANNEL
          ? 'That Google account has a different YouTube channel from the one connected here, so nothing changed. Try again with the Google account that owns the connected channel.'
          : "YouTube didn't connect. Try again with the Google account that owns your channel, and allow everything Google asks for."}
      </AlertDescription>
    </Alert>
  )
}
