import { ConnectionsCard } from '@/components/settings/connections-card'
import { PersonaForm } from '@/components/settings/persona-form'
import { SignOutButton } from '@/components/settings/sign-out-button'
import type { PersonaProfile } from '@/lib/persona/schema'
import type { PlatformAccountSummary } from '@/lib/platform-accounts'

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
  readonly youtubeLinkError: string | undefined
}

export function Settings({
  accounts,
  profile,
  youtubeLinkError,
}: SettingsProps): React.JSX.Element {
  return (
    <div className="space-y-8 p-4 md:p-6">
      <h1 className="text-2xl font-semibold tracking-tight text-foreground">Settings</h1>
      <Section id="connections-heading" heading="Connections">
        <ConnectionsCard accounts={accounts} youtubeLinkError={youtubeLinkError} />
      </Section>
      <Section id="persona-heading" heading="Persona">
        <PersonaForm profile={profile} />
      </Section>
      <Section id="account-heading" heading="Account">
        <SignOutButton />
      </Section>
    </div>
  )
}
