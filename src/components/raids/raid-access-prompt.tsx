import { RaidSigninButton } from '@/components/raids/raid-signin-button'
import { RAIDS_FRAME, RaidsHeading } from '@/components/raids/raids-heading'
import type { RaidAccess } from '@/lib/raids/access'

type BlockedStatus = Exclude<RaidAccess['status'], 'ready'>

interface PromptCopy {
  readonly heading: string
  readonly body: string
}

const PROMPT: Readonly<Record<BlockedStatus, PromptCopy>> = {
  missing_scopes: {
    heading: 'Sign in again to turn on raids',
    body: 'Twitch will ask you to let Creator Coach see who you follow and start raids for you.',
  },
  no_twitch: {
    heading: 'Sign in with Twitch to turn on raids',
    body: 'No Twitch channel is connected yet. Raids start from your own channel.',
  },
  reauth: {
    heading: 'Your Twitch sign-in expired',
    body: 'Sign in again to see who is live and start raids.',
  },
}

export interface RaidAccessPromptProps {
  readonly status: BlockedStatus
}

/** The prompt alone, for a page that already has its heading. */
export function RaidAccessMessage({ status }: RaidAccessPromptProps): React.JSX.Element {
  const { heading, body } = PROMPT[status]
  return (
    <section className="flex max-w-prose flex-col items-start gap-3">
      <h2 className="text-lg font-semibold text-foreground">{heading}</h2>
      <p className="text-sm text-muted-foreground">{body}</p>
      <RaidSigninButton />
    </section>
  )
}

/** What `/raids` shows until the Twitch account can be used for raids. */
export function RaidAccessPrompt({ status }: RaidAccessPromptProps): React.JSX.Element {
  return (
    <div className={RAIDS_FRAME}>
      <RaidsHeading />
      <RaidAccessMessage status={status} />
    </div>
  )
}
