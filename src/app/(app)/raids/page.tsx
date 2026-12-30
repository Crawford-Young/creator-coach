import type { Metadata } from 'next'
import { Suspense } from 'react'
import { cancelRaid, dontSuggestChannel, startRaid, suggestChannelAgain } from '@/lib/actions/raids'
import { loadCollabTab, type CollabTab } from '@/lib/collab/finder'
import { requireDashboardCreator } from '@/lib/dashboard-auth'
import { loadRaidAccess } from '@/lib/raids/access'
import type { PlatformAccountDoc } from '@/db'
import { loadRaidFinder } from '@/lib/raids/finder'
import { getFitSentences } from '@/lib/raids/sentences'
import { toSearchParams, type RawSearchParams } from '@/lib/search-params'
import { CollabFrame } from '@/components/collab/collab-frame'
import { CollabSkeleton } from '@/components/collab/collab-skeleton'
import { CollabView } from '@/components/collab/collab-view'
import { RaidAccessPrompt } from '@/components/raids/raid-access-prompt'
import { RaidsSkeleton } from '@/components/raids/raids-skeleton'
import { RaidsView } from '@/components/raids/raids-view'

export const metadata: Metadata = { title: 'Raids' }

interface CollabResultsProps {
  readonly tab: Promise<CollabTab>
  readonly loadedAt: string
}

async function CollabResults({ tab, loadedAt }: CollabResultsProps): Promise<React.JSX.Element> {
  return <CollabView {...await tab} loadedAt={loadedAt} />
}

interface RaidResultsProps {
  readonly account: PlatformAccountDoc
  readonly creatorId: string
  readonly now: Date
}

async function RaidResults({
  account,
  creatorId,
  now,
}: RaidResultsProps): Promise<React.JSX.Element> {
  const finder = await loadRaidFinder(account, now)
  if (finder.status === 'reauth') return <RaidAccessPrompt status="reauth" />
  const candidates = finder.status === 'ready' ? finder.candidates : []

  return (
    <RaidsView
      finder={finder}
      // Not awaited: the list must not wait for the model.
      sentences={getFitSentences(creatorId, candidates)}
      loadedAt={now.toISOString()}
      startRaid={startRaid}
      cancelRaid={cancelRaid}
      dontSuggest={dontSuggestChannel}
      suggestAgain={suggestChannelAgain}
    />
  )
}

interface RaidsPageProps {
  readonly searchParams: Promise<RawSearchParams>
}

// Fetch and compose only, like the other pages: src/app/** is outside coverage.
// `access.account` holds the platform tokens, so it stays on this side.
export default async function RaidsPage({
  searchParams,
}: RaidsPageProps): Promise<React.JSX.Element> {
  const creator = await requireDashboardCreator()
  const access = await loadRaidAccess(creator.id)
  if (access.status !== 'ready') return <RaidAccessPrompt status={access.status} />

  const now = new Date()
  if (toSearchParams(await searchParams).get('tab') === 'collab') {
    return (
      <CollabFrame>
        <Suspense fallback={<CollabSkeleton />}>
          <CollabResults tab={loadCollabTab(access.account, now)} loadedAt={now.toISOString()} />
        </Suspense>
      </CollabFrame>
    )
  }

  // A boundary in the page, not loading.tsx: that would also wrap the checks
  // above, turning a signed-out visitor's redirect into a streamed one.
  return (
    <Suspense fallback={<RaidsSkeleton />}>
      <RaidResults account={access.account} creatorId={creator.id} now={now} />
    </Suspense>
  )
}
