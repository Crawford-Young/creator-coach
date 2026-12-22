import { PlatformLabel } from '@/components/dashboard/platform-label'
import { SigninButton } from '@/components/shell/signin-button'
import { YoutubeLinkFailed } from '@/components/settings/youtube-link-failed'
import { Badge, Button, Card } from '@/lib/ui'
import type { PlatformAccountSummary } from '@/lib/platform-accounts'

const GOOGLE_LINK_PATH = '/api/connections/google/start'

/** The platforms a creator can link today. */
const LINKABLE = ['twitch', 'youtube'] as const
type LinkablePlatform = (typeof LINKABLE)[number]

interface ConnectionActionProps {
  readonly platform: LinkablePlatform
  readonly account: PlatformAccountSummary | undefined
}

function ConnectionAction({ platform, account }: ConnectionActionProps): React.JSX.Element | null {
  const verb = account ? 'Reconnect' : 'Connect'
  if (platform === 'youtube') {
    return (
      <Button asChild variant="outline" className="pointer-coarse:min-h-11">
        {/* Not next/link: a prefetch of this route would start the Google flow. */}
        <a href={GOOGLE_LINK_PATH}>{verb} YouTube</a>
      </Button>
    )
  }
  // Every Twitch sign-in renews this link, so a healthy one needs no button.
  if (account?.status === 'active') return null
  return <SigninButton label={`${verb} Twitch`} variant="outline" redirectTo="/settings" />
}

interface ConnectionStatusProps {
  readonly account: PlatformAccountSummary | undefined
}

function ConnectionStatus({ account }: ConnectionStatusProps): React.JSX.Element {
  if (!account) return <p className="text-sm text-muted-foreground">Not connected</p>
  return (
    // Not a <p>: Badge renders a <div>, which a paragraph cannot hold.
    <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
      <span className="wrap-anywhere">{account.handle}</span>
      {account.status === 'reauth_required' && <Badge variant="warning">Access expired</Badge>}
    </div>
  )
}

export interface ConnectionsCardProps {
  readonly accounts: readonly PlatformAccountSummary[]
  /** Set when Google sent the creator back without a usable link. */
  readonly youtubeLinkError: string | undefined
}

export function ConnectionsCard({
  accounts,
  youtubeLinkError,
}: ConnectionsCardProps): React.JSX.Element {
  return (
    <div className="space-y-4">
      {youtubeLinkError !== undefined && <YoutubeLinkFailed flag={youtubeLinkError} />}
      <Card>
        <ul className="divide-y divide-border">
          {LINKABLE.map((platform) => {
            const account = accounts.find((candidate) => candidate.platform === platform)
            return (
              <li
                key={platform}
                className="flex min-h-17 flex-wrap items-center justify-between gap-4 p-4"
              >
                <div className="space-y-1">
                  <p className="text-sm font-medium">
                    <PlatformLabel platform={platform} />
                  </p>
                  <ConnectionStatus account={account} />
                </div>
                <ConnectionAction platform={platform} account={account} />
              </li>
            )
          })}
        </ul>
      </Card>
    </div>
  )
}
