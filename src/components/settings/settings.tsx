import Link from 'next/link'
import { ConnectionsCard } from '@/components/settings/connections-card'
import { PersonaForm } from '@/components/settings/persona-form'
import { SignoutButton } from '@/components/shell/signout-button'
import { ThemeToggle } from '@/components/shell/theme-toggle'
import type { PersonaProfile } from '@/lib/persona/schema'
import type { PlatformAccountSummary } from '@/lib/platform-accounts'

const LINK_CLASS =
  'text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground'

interface SectionProps {
  readonly id: string
  readonly heading: string
  readonly children: React.ReactNode
}

function Section({ id, heading, children }: SectionProps): React.JSX.Element {
  return (
    <section aria-labelledby={id} className="space-y-4">
      <h2 id={id} className="text-lg font-semibold">
        {heading}
      </h2>
      {children}
    </section>
  )
}

export interface SettingsProps {
  readonly accounts: readonly PlatformAccountSummary[]
  readonly profile: PersonaProfile
  readonly updatedAt: Date
  readonly userId: string
  readonly youtubeLinkError: string | undefined
}

export function Settings({
  accounts,
  profile,
  updatedAt,
  userId,
  youtubeLinkError,
}: SettingsProps): React.JSX.Element {
  return (
    <div className="space-y-8 p-4 md:p-6">
      <h1 className="text-2xl font-semibold tracking-tight text-foreground">Settings</h1>
      <Section id="connections-heading" heading="Connections">
        <ConnectionsCard accounts={accounts} youtubeLinkError={youtubeLinkError} />
      </Section>
      <Section id="appearance-heading" heading="Appearance">
        <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-surface py-2 pr-2 pl-4">
          <p className="text-sm">Theme</p>
          <ThemeToggle />
        </div>
      </Section>
      <Section id="persona-heading" heading="Persona">
        <PersonaForm key={userId} profile={profile} updatedAt={updatedAt} userId={userId} />
      </Section>
      <Section id="account-heading" heading="Account">
        <SignoutButton variant="outline" />
      </Section>
      <nav aria-label="Legal" className="flex gap-4 border-t border-border pt-4">
        <Link href="/privacy" className={LINK_CLASS}>
          Privacy
        </Link>
        <Link href="/terms" className={LINK_CLASS}>
          Terms
        </Link>
      </nav>
    </div>
  )
}
