'use client'

import { Button } from '@/lib/ui'
import { FitSentence, type FitSentences } from '@/components/raids/fit-sentence'
import { RaidButton } from '@/components/raids/raid-button'
import { RaidChips } from '@/components/raids/raid-chips'
import { channelHref, sizeText, uptimeText, viewersText } from '@/components/raids/raid-text'
import type { RaidCandidate } from '@/lib/raids/finder'

/** Twitch leaves the display name empty for some accounts. */
export function channelName(candidate: RaidCandidate): string {
  return candidate.displayName || candidate.login
}

export interface RaidRowProps {
  readonly candidate: RaidCandidate
  /** Null for a row that gets no sentence. */
  readonly sentences: Promise<FitSentences> | null
  readonly loadedAt: string
  readonly isBlocked: boolean
  readonly reasonId: string
  readonly onRaid: () => void
  readonly onDontSuggest: () => void
  readonly dontSuggestRef: React.RefCallback<HTMLButtonElement>
}

export function RaidRow({
  candidate,
  sentences,
  loadedAt,
  isBlocked,
  reasonId,
  onRaid,
  onDontSuggest,
  dontSuggestRef,
}: RaidRowProps): React.JSX.Element {
  const name = channelName(candidate)
  const { categoryName, title, viewers, startedAt, sizeRatio } = candidate

  return (
    <li className="flex flex-col gap-3 py-4 lg:flex-row lg:gap-6">
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-x-3">
          <a
            href={channelHref(candidate.login)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 max-w-full items-center rounded font-medium text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring sm:min-h-0"
          >
            <span className="truncate">{name}</span>
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
          {categoryName !== '' && (
            <span className="min-w-0 truncate text-sm text-muted-foreground">{categoryName}</span>
          )}
        </div>
        {title !== '' && <p className="truncate text-sm text-muted-foreground">{title}</p>}
        {sentences && (
          <FitSentence sentences={sentences} streamId={candidate.streamId} loadedAt={loadedAt} />
        )}
        <RaidChips chips={candidate.chips} labels={candidate.labels} />
      </div>

      <div className="flex shrink-0 flex-wrap gap-x-4 gap-y-1 font-mono text-sm text-foreground tabular-nums lg:w-36 lg:flex-col lg:items-end">
        <span>{viewersText(viewers)}</span>
        <span>{uptimeText(startedAt, loadedAt)} live</span>
        {sizeRatio !== null && <span>{sizeText(sizeRatio)}</span>}
      </div>

      <div className="flex shrink-0 flex-wrap items-start gap-2">
        <RaidButton
          name={name}
          viewers={viewers}
          isBlocked={isBlocked}
          reasonId={reasonId}
          onConfirm={onRaid}
        />
        <Button
          ref={dontSuggestRef}
          type="button"
          variant="ghost"
          size="sm"
          className="h-auto min-h-11 whitespace-normal sm:min-h-8"
          aria-label={`Don't suggest ${name}`}
          onClick={onDontSuggest}
        >
          Don&apos;t suggest
        </Button>
      </div>
    </li>
  )
}
