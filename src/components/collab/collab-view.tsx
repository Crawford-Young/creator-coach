'use client'

import { Users } from 'lucide-react'
import type { Intros } from '@/components/collab/copy-intro'
import { CollabRow } from '@/components/collab/collab-row'
import { emptyText, ownHoursText, timeZoneText } from '@/components/collab/collab-text'
import type { FitSentences } from '@/components/raids/fit-sentence'
import { RaidAccessMessage } from '@/components/raids/raid-access-prompt'
import type { CollabFinder } from '@/lib/collab/finder'
import { NUMBER_FORMAT } from '@/lib/format'
import { EmptyState } from '@/lib/ui'

export interface CollabViewProps {
  readonly finder: CollabFinder
  /** Both by broadcaster id. */
  readonly sentences: Promise<FitSentences>
  readonly intros: Promise<Intros>
  /** ISO 8601. */
  readonly loadedAt: string
}

function LearningNote(): React.JSX.Element {
  return (
    <p className="text-sm text-foreground">
      Still learning who streams near you. Until there are two weeks of sightings, only channels you
      follow are listed.
    </p>
  )
}

export function CollabView({
  finder,
  sentences,
  intros,
  loadedAt,
}: CollabViewProps): React.JSX.Element {
  if (finder.status === 'reauth') return <RaidAccessMessage status="reauth" />
  if (finder.status === 'unavailable' || finder.picks.length === 0) {
    return (
      <>
        {finder.status === 'ready' && finder.isLearning && <LearningNote />}
        <EmptyState icon={<Users />} message={emptyText(finder)} />
      </>
    )
  }

  const { picks, poolSize, isLearning } = finder
  return (
    <>
      <div className="flex flex-col gap-1 text-sm break-words text-muted-foreground">
        {isLearning && <LearningNote />}
        <p>{ownHoursText(finder)}</p>
        <p>{timeZoneText(finder)}</p>
        <p>Nothing is sent for you. Copy intro puts a short message on your clipboard.</p>
        {poolSize > picks.length && (
          <p>{`Showing the best ${picks.length} of ${NUMBER_FORMAT.format(poolSize)} channels.`}</p>
        )}
      </div>
      <ul
        aria-label="Channels to collab with"
        className="divide-y divide-border border-t border-border"
      >
        {picks.map((pick) => (
          <CollabRow
            key={pick.broadcasterId}
            pick={pick}
            sentences={sentences}
            intros={intros}
            loadedAt={loadedAt}
          />
        ))}
      </ul>
    </>
  )
}
