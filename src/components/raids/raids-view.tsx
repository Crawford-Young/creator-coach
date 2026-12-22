'use client'

import { useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Radio, RefreshCw, TriangleAlert } from 'lucide-react'
import { EmptyState } from '@/lib/ui'
import { BlockableButton } from '@/components/raids/blockable-button'
import type { FitSentences } from '@/components/raids/fit-sentence'
import { channelName, RaidRow } from '@/components/raids/raid-row'
import { viewersText } from '@/components/raids/raid-text'
import { RAIDS_FRAME, RaidsHeading } from '@/components/raids/raids-heading'
import { usePendingRaid, type QueuedRaid } from '@/components/raids/use-pending-raid'
import { NUMBER_FORMAT } from '@/lib/format'
import type { RaidCandidate, RaidFinder, ReadyRaidFinder } from '@/lib/raids/finder'
import { RAID_ERROR_MESSAGE, type RaidActionResult, type RaidErrorCode } from '@/lib/raids/messages'

const ICON_SIZE = 16
const STATUS_ID = 'raids-status'
// How many rows getFitSentences writes for (src/lib/raids/sentences.ts).
const SENTENCE_ROWS = 5
const UNREACHABLE_MESSAGE = 'Could not reach the server. Try again.'

// Each of these says the account or the raid is not what this page shows.
const OUTDATED_PAGE_CODES: ReadonlySet<RaidErrorCode> = new Set([
  'no_twitch',
  'reauth',
  'missing_scopes',
  'offline',
  'already_raiding',
])

interface ChannelInput {
  readonly broadcasterId: string
}

interface Failure {
  readonly code: RaidErrorCode | null
  readonly text: string
}

interface Message {
  readonly isError: boolean
  readonly text: string
}

/** Null when the action worked. An action also throws: no session, no database, no network. */
async function failureOf(action: Promise<RaidActionResult>): Promise<Failure | null> {
  try {
    const result = await action
    return result.ok ? null : { code: result.code, text: RAID_ERROR_MESSAGE[result.code] }
  } catch {
    return { code: null, text: UNREACHABLE_MESSAGE }
  }
}

function loadedRaid(finder: RaidFinder): QueuedRaid | null {
  if (finder.status !== 'ready' || !finder.pendingRaid) return null
  const { toBroadcasterId, toLogin, startedAt } = finder.pendingRaid
  const target = finder.candidates.find((row) => row.broadcasterId === toBroadcasterId)
  return {
    broadcasterId: toBroadcasterId,
    name: target ? channelName(target) : toLogin,
    startedAt,
  }
}

function statusText(
  finder: RaidFinder,
  asking: RaidCandidate | null,
  pending: QueuedRaid | null,
): string {
  if (asking) return `Asking Twitch to raid ${channelName(asking)}.`
  if (pending) return `Raid to ${pending.name} is queued. Twitch shows a 90-second countdown.`
  if (finder.status === 'unavailable') return 'Twitch could not be read. Try a refresh.'
  if (finder.ownViewers === null) return 'Go live to raid.'
  return `You're live with ${viewersText(finder.ownViewers)}.`
}

function emptyText(finder: ReadyRaidFinder): string {
  if (finder.candidates.length > 0) return 'No channels left on this list.'
  const isFollowedOnly = finder.ownViewers === null || finder.isPartial
  return isFollowedOnly
    ? 'None of the channels you follow are live.'
    : 'No live channels match right now.'
}

export interface RaidsViewProps {
  readonly finder: RaidFinder
  readonly sentences: Promise<FitSentences>
  /** ISO 8601, the server's clock. */
  readonly loadedAt: string
  readonly startRaid: (input: ChannelInput) => Promise<RaidActionResult>
  readonly cancelRaid: () => Promise<RaidActionResult>
  readonly dontSuggest: (input: ChannelInput) => Promise<RaidActionResult>
}

/**
 * The `/raids` surface once the account can raid. An unread Twitch is a state
 * of this component, not a page of its own, so a raid queued here keeps its
 * Cancel button through a refresh that fails.
 */
export function RaidsView({
  finder,
  sentences,
  loadedAt,
  startRaid,
  cancelRaid,
  dontSuggest,
}: RaidsViewProps): React.JSX.Element {
  const router = useRouter()
  const [isRefreshing, startRefresh] = useTransition()
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(new Set())
  const [message, setMessage] = useState<Message | null>(null)
  const [asking, setAsking] = useState<RaidCandidate | null>(null)
  const [isCanceling, setIsCanceling] = useState(false)
  const refreshButton = useRef<HTMLButtonElement>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)
  const dontSuggestButtons = useRef(new Map<string, HTMLButtonElement>())

  const { pending, queue, settle } = usePendingRaid(loadedRaid(finder), leaveCancelButton)
  const isReady = finder.status === 'ready'
  const candidates = isReady ? finder.candidates : []
  const visible = candidates.filter((candidate) => !hiddenIds.has(candidate.broadcasterId))
  const isBlocked = !isReady || finder.ownViewers === null || asking !== null || pending !== null

  // Focus would fall back to the document when the button goes away.
  function leaveCancelButton(): void {
    if (document.activeElement === cancelButton.current) refreshButton.current?.focus()
  }

  function refresh(): void {
    startRefresh(() => router.refresh())
  }

  function showFailure({ code, text }: Failure): void {
    setMessage({ isError: true, text })
    if (code && OUTDATED_PAGE_CODES.has(code)) refresh()
  }

  async function handleRaid(candidate: RaidCandidate): Promise<void> {
    const { broadcasterId } = candidate
    setMessage(null)
    setAsking(candidate)
    const failure = await failureOf(startRaid({ broadcasterId }))
    setAsking(null)
    if (failure) showFailure(failure)
    else queue({ broadcasterId, name: channelName(candidate) })
  }

  async function handleCancel({ name }: QueuedRaid): Promise<void> {
    setMessage(null)
    setIsCanceling(true)
    const failure = await failureOf(cancelRaid())
    setIsCanceling(false)
    if (!failure || failure.code === 'no_pending_raid') {
      leaveCancelButton()
      settle()
    }
    if (failure) showFailure(failure)
    else setMessage({ isError: false, text: `Raid to ${name} canceled.` })
  }

  async function handleDontSuggest(candidate: RaidCandidate, index: number): Promise<void> {
    const { broadcasterId } = candidate
    const name = channelName(candidate)
    const neighbor = visible[index + 1] ?? visible[index - 1]
    const nextButton = neighbor && dontSuggestButtons.current.get(neighbor.broadcasterId)
    ;(nextButton ?? refreshButton.current)?.focus()
    setHiddenIds((ids) => new Set(ids).add(broadcasterId))
    setMessage({ isError: false, text: `${name} will not be suggested again.` })

    const failure = await failureOf(dontSuggest({ broadcasterId }))
    if (!failure) return
    setHiddenIds((ids) => new Set([...ids].filter((id) => id !== broadcasterId)))
    showFailure({ ...failure, text: `${name} is back on the list. ${failure.text}` })
  }

  return (
    <div className={RAIDS_FRAME}>
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <RaidsHeading />
        <BlockableButton
          ref={refreshButton}
          variant="outline"
          isBlocked={isRefreshing}
          onClick={() => {
            setMessage(null)
            refresh()
          }}
        >
          <RefreshCw size={ICON_SIZE} aria-hidden />
          {isRefreshing ? 'Refreshing' : 'Refresh'}
        </BlockableButton>
      </header>

      <div className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-2 text-sm text-foreground sm:min-h-8">
        <div
          role="status"
          aria-atomic="false"
          className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 break-words"
        >
          <p id={STATUS_ID} className="min-w-0">
            {statusText(finder, asking, pending)}
          </p>
          {message && (
            <p className="flex min-w-0 items-start gap-2">
              {message.isError && (
                <TriangleAlert
                  size={ICON_SIZE}
                  className="mt-0.5 shrink-0 text-warning"
                  aria-hidden
                />
              )}
              <span className="min-w-0">{message.text}</span>
            </p>
          )}
        </div>
        {pending && (
          <BlockableButton
            ref={cancelButton}
            variant="outline"
            isBlocked={isCanceling}
            onClick={() => handleCancel(pending)}
          >
            Cancel raid
          </BlockableButton>
        )}
      </div>

      {isReady && (
        <>
          {finder.isPartial && (
            <p className="text-sm text-muted-foreground">
              Your category could not be read. Only channels you follow are listed.
            </p>
          )}
          {finder.ownViewers === null && visible.length > 0 && (
            <p className="text-sm text-muted-foreground">These channels you follow are live now.</p>
          )}
          {finder.poolSize > candidates.length && visible.length > 0 && (
            <p className="text-sm text-muted-foreground">
              {`Showing ${visible.length} of ${NUMBER_FORMAT.format(
                finder.poolSize - (candidates.length - visible.length),
              )} live channels.`}
            </p>
          )}
          {visible.length > 0 ? (
            <ul
              aria-label="Live channels"
              aria-busy={isRefreshing}
              className="divide-y divide-border border-t border-border"
            >
              {visible.map((candidate, index) => (
                <RaidRow
                  key={candidate.broadcasterId}
                  candidate={candidate}
                  sentences={candidates.indexOf(candidate) < SENTENCE_ROWS ? sentences : null}
                  loadedAt={loadedAt}
                  isBlocked={isBlocked}
                  reasonId={STATUS_ID}
                  onRaid={() => handleRaid(candidate)}
                  onDontSuggest={() => handleDontSuggest(candidate, index)}
                  dontSuggestRef={(button) => {
                    if (button) dontSuggestButtons.current.set(candidate.broadcasterId, button)
                    else dontSuggestButtons.current.delete(candidate.broadcasterId)
                  }}
                />
              ))}
            </ul>
          ) : (
            <EmptyState icon={<Radio />} message={emptyText(finder)} />
          )}
        </>
      )}
    </div>
  )
}
