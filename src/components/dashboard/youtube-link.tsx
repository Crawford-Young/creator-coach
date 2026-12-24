import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/lib/ui'

const GOOGLE_LINK_PATH = '/api/connections/google/start'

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
      <CardHeader className="flex flex-col gap-2 space-y-0 p-4 pb-3">
        <CardTitle className="text-sm">Add your YouTube channel</CardTitle>
        <CardDescription>
          See your YouTube numbers here too: watch time first, then subscribers and views with the
          next daily update. Creator Coach can read your channel, videos and stats, but can&apos;t
          change them.
        </CardDescription>
      </CardHeader>
      <CardContent className="p-4 pt-0">
        <YouTubeLinkButton>Connect YouTube</YouTubeLinkButton>
      </CardContent>
    </Card>
  )
}
