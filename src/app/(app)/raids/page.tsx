import { cancelRaid, dontSuggestChannel, startRaid } from '@/lib/actions/raids'
import { requireDashboardCreator } from '@/lib/dashboard-auth'
import { loadRaidAccess } from '@/lib/raids/access'
import { loadRaidFinder } from '@/lib/raids/finder'
import { getFitSentences } from '@/lib/raids/sentences'
import { RaidAccessPrompt } from '@/components/raids/raid-access-prompt'
import { RaidsView } from '@/components/raids/raids-view'

// Fetch and compose only, like the other pages: src/app/** is outside coverage.
// `access.account` holds the platform tokens, so it stays on this side.
export default async function RaidsPage(): Promise<React.JSX.Element> {
  const creator = await requireDashboardCreator()
  const access = await loadRaidAccess(creator.id)
  if (access.status !== 'ready') return <RaidAccessPrompt status={access.status} />

  const now = new Date()
  const finder = await loadRaidFinder(access.account, now)
  if (finder.status === 'reauth') return <RaidAccessPrompt status="reauth" />
  const candidates = finder.status === 'ready' ? finder.candidates : []

  return (
    <RaidsView
      finder={finder}
      // Not awaited: the list must not wait for the model.
      sentences={getFitSentences(creator.id, candidates)}
      loadedAt={now.toISOString()}
      startRaid={startRaid}
      cancelRaid={cancelRaid}
      dontSuggest={dontSuggestChannel}
    />
  )
}
