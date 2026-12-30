import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { Settings } from '@/components/settings/settings'
import { requireDashboardCreator } from '@/lib/dashboard-auth'
import { getPersonaProfile } from '@/lib/persona/get'
import { listPlatformAccounts } from '@/lib/platform-accounts'
import { toSearchParams, type RawSearchParams } from '@/lib/search-params'

export const metadata: Metadata = { title: 'Settings' }

const LINK_ERROR_PARAM = 'googleLinkError'

interface SettingsPageProps {
  readonly searchParams: Promise<RawSearchParams>
}

export default async function SettingsPage({
  searchParams,
}: SettingsPageProps): Promise<React.JSX.Element> {
  const creator = await requireDashboardCreator()
  const [params, accounts, persona] = await Promise.all([
    searchParams,
    listPlatformAccounts(creator.id),
    getPersonaProfile(),
  ])
  if (!persona) redirect('/onboarding')

  return (
    <Settings
      accounts={accounts}
      profile={persona.profile}
      updatedAt={persona.updatedAt}
      userId={creator.userId}
      youtubeLinkError={toSearchParams(params).get(LINK_ERROR_PARAM) ?? undefined}
    />
  )
}
