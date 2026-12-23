import { CalendarClock } from 'lucide-react'
import { pickName, scheduleText, sightingsText } from '@/components/collab/collab-text'
import { CopyIntro, type Intros } from '@/components/collab/copy-intro'
import { FitSentence, type FitSentences } from '@/components/raids/fit-sentence'
import { ReasonBadge } from '@/components/raids/raid-chips'
import { channelHref, viewersText } from '@/components/raids/raid-text'
import type { CollabPick } from '@/lib/collab/finder'
import { plainIntro } from '@/lib/collab/intro'
import type { CollabChip } from '@/lib/collab/score'

const ICON_SIZE = 16
const FOLLOWED_CHIP: CollabChip = { tone: 'neutral', label: 'You follow them' }

export interface CollabRowProps {
  readonly pick: CollabPick
  readonly sentences: Promise<FitSentences>
  readonly intros: Promise<Intros>
  readonly loadedAt: string
}

export function CollabRow({
  pick,
  sentences,
  intros,
  loadedAt,
}: CollabRowProps): React.JSX.Element {
  const name = pickName(pick)
  const { broadcasterId, averageViewers, sharedCategories } = pick
  const chips = pick.isFollowed ? [...pick.chips, FOLLOWED_CHIP] : pick.chips

  return (
    <li className="flex flex-col gap-3 py-4 lg:flex-row lg:gap-6">
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-x-3">
          <a
            href={channelHref(pick.login)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 max-w-full min-w-11 items-center rounded font-medium text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring sm:min-h-0 sm:min-w-0"
          >
            <span className="truncate">{name}</span>
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
          {sharedCategories.length > 0 && (
            <span className="min-w-0 text-sm break-words text-muted-foreground">
              Both stream {sharedCategories.join(', ')}
            </span>
          )}
        </div>
        <p className="flex items-start gap-2 text-sm text-foreground">
          <CalendarClock
            size={ICON_SIZE}
            className="mt-0.5 shrink-0 text-muted-foreground"
            aria-hidden
          />
          <span className="min-w-0">{scheduleText(pick.schedule)}</span>
        </p>
        <FitSentence sentences={sentences} streamId={broadcasterId} loadedAt={loadedAt} />
        <div className="flex flex-wrap gap-1.5">
          {chips.map((chip) => (
            <ReasonBadge key={chip.label} chip={chip} />
          ))}
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap gap-x-4 gap-y-1 font-mono text-sm text-foreground tabular-nums lg:w-52 lg:flex-col lg:items-end">
        {averageViewers === null ? (
          <span>Not seen live yet</span>
        ) : (
          <>
            <span>{viewersText(Math.round(averageViewers))} on average</span>
            <span>{sightingsText(pick.sightings)}</span>
          </>
        )}
      </div>

      <CopyIntro
        name={name}
        broadcasterId={broadcasterId}
        intros={intros}
        plainText={plainIntro(name, sharedCategories)}
      />
    </li>
  )
}
