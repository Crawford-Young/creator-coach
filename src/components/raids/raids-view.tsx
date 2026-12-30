'use client'

import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Radio, RefreshCw, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { EmptyState } from '@/lib/ui'
import { BlockableButton } from '@/components/raids/blockable-button'
import type { FitSentences } from '@/components/raids/fit-sentence'
import { channelName, RaidRow } from '@/components/raids/raid-row'
import { SAVED_DATA_TEXT, viewersText } from '@/components/raids/raid-text'
import { RaidSigninButton } from '@/components/raids/raid-signin-button'
import { RAIDS_FRAME, RaidsHeading } from '@/components/raids/raids-heading'
import { RaidsTabs } from '@/components/raids/raids-tabs'
import { usePendingRaid, type QueuedRaid } from '@/components/raids/use-pending-raid'
import {
  NOT_REFRESHED_MESSAGE,
  useReachableRefresh,
} from '@/components/raids/use-reachable-refresh'
import { NUMBER_FORMAT } from '@/lib/format'
import type { RaidCandidate, RaidFinder, ReadyRaidFinder } from '@/lib/raids/finder'
import { FIT_SENTENCE_ROWS, PENDING_RAID_WINDOW_MS } from '@/lib/raids/limits'
import {
  RAID_ERROR_MESSAGE,
  type RaidActionResult,
  type RaidErrorCode,
  type RaidStartResult,
} from '@/lib/raids/messages'

const ICON_SIZE = 16
const STATUS_ID = 'raids-status'
const UNREACHABLE_MESSAGE = 'Could not reach the server. Try again.'
// The request may have reached Twitch before it failed.
const UNSURE_START_MESSAGE =
  'Something went wrong. The raid may already be queued. Check your channel on Twitch before you try again.'
const STILL_UNSURE_TEXT =
  'The raid you tried before may still be queued, so check your channel on Twitch first.'
const UNKNOWN_RAID_TEXT =
  "A raid is pending on Twitch. This page can't tell which channel it is for."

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
  readonly ok: false
  /** Null when the action threw: no session, no database, no network. */
  readonly code: RaidErrorCode | null
}

interface HiddenChannel {
  readonly broadcasterId: string
  readonly name: string
}

interface Message {
  readonly needsSignIn?: boolean
  readonly isError: boolean
  readonly text: string
  /** The channel an Undo button beside this message puts back. */
  readonly undo?: HiddenChannel
  readonly isUndoing?: boolean
}

async function answerTo<Result>(action: Promise<Result>): Promise<Result | Failure> {
  try {
    return await action
  } catch {
    return { ok: false, code: null }
  }
}

function failureText({ code }: Failure): string {
  return code === null ? UNREACHABLE_MESSAGE : RAID_ERROR_MESSAGE[code]
}

function needsSignIn({ code }: Failure): boolean {
  return code === 'reauth' || code === 'signed_out'
}

// The lint rule for pure renders takes Date.now() in a click handler for one in a render.
function clockMs(): number {
  return Date.now()
}

/** Whether a raid asked for at `sinceMs` can still be counting down. */
function isInRaidWindow(sinceMs: number | null): boolean {
  return sinceMs !== null && clockMs() - sinceMs < PENDING_RAID_WINDOW_MS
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
  isCanceling: boolean,
  pending: QueuedRaid | null,
  hasUnknownRaid: boolean,
): string {
  if (asking) return `Asking Twitch to raid ${channelName(asking)}.`
  if (isCanceling) {
    const target = pending ? ` to ${pending.name}` : ''
    return `Asking Twitch to cancel the raid${target}.`
  }
  if (pending) return `Raid to ${pending.name} is queued. Twitch shows a 90-second countdown.`
  if (hasUnknownRaid) return UNKNOWN_RAID_TEXT
  if (finder.status === 'unavailable') {
    return finder.cause === 'saved_data'
      ? SAVED_DATA_TEXT
      : 'Twitch could not be read. Try a refresh.'
  }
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
  readonly startRaid: (input: ChannelInput) => Promise<RaidStartResult>
  readonly cancelRaid: () => Promise<RaidActionResult>
  readonly dontSuggest: (input: ChannelInput) => Promise<RaidActionResult>
  readonly suggestAgain: (input: ChannelInput) => Promise<RaidActionResult>
}

/**
 * The `/raids` surface once the account can raid. A list that could not be built is a state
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
  suggestAgain,
}: RaidsViewProps): React.JSX.Element {
  const { isRefreshing, refresh } = useReachableRefresh()
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(new Set())
  const [message, setMessage] = useState<Message | null>(null)
  const [asking, setAsking] = useState<RaidCandidate | null>(null)
  const [isCanceling, setIsCanceling] = useState(false)
  const refreshButton = useRef<HTMLButtonElement>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)
  const dontSuggestButtons = useRef(new Map<string, HTMLButtonElement>())
  const undoButton = useRef<HTMLButtonElement>(null)
  const restoringIds = useRef(new Set<string>())

  // A ref, because a second click can land before the state renders.
  const isAsking = useRef(false)
  // When a start last ended without an answer: that raid may be counting down.
  const unsureSince = useRef<number | null>(null)

  const { pending, hasUnknownRaid, queue, markUnknown, settle } = usePendingRaid(
    loadedRaid(finder),
    loadedAt,
    leaveCancelButton,
  )
  const hasRaid = pending !== null || hasUnknownRaid
  const isReady = finder.status === 'ready'
  const candidates = isReady ? finder.candidates : []
  const visible = candidates.filter((candidate) => !hiddenIds.has(candidate.broadcasterId))
  const isBlocked = !isReady || finder.ownViewers === null || asking !== null || hasRaid
  const offeredUndo = message?.undo

  // The page as it is when an answer arrives, not as it was when it was asked for.
  const latest = useRef({ candidates, isRefreshing })
  useLayoutEffect(() => {
    latest.current = { candidates, isRefreshing }
  })
  const latestMessage = useRef<Message | null>(null)

  function say(next: Message | null): void {
    latestMessage.current = next
    setMessage(next)
  }

  /** Whether nothing newer was said. A Refresh leaves no message, so none to talk over. */
  function isLatest(progress: Message): boolean {
    return latestMessage.current === progress || latestMessage.current === null
  }

  // Whatever takes Undo away, focus must not fall back to the document.
  const undoRef = useCallback((button: HTMLButtonElement) => {
    undoButton.current = button
    return () => {
      if (document.activeElement === button) refreshButton.current?.focus()
    }
  }, [])

  // Focus would fall back to the document when the button goes away.
  function leaveCancelButton(): void {
    if (document.activeElement === cancelButton.current) refreshButton.current?.focus()
  }

  function showFailure(failure: Failure, text: string): void {
    const { code } = failure
    say({ isError: true, text, needsSignIn: needsSignIn(failure) })
    if (code && OUTDATED_PAGE_CODES.has(code)) refresh()
  }

  async function handleRaid(candidate: RaidCandidate): Promise<void> {
    if (isAsking.current) return
    isAsking.current = true
    const { broadcasterId } = candidate
    say(null)
    setAsking(candidate)
    const result = await answerTo(startRaid({ broadcasterId }))
    isAsking.current = false
    setAsking(null)
    const isStillUnsure = isInRaidWindow(unsureSince.current)
    if (result.ok) {
      unsureSince.current = null
      queue({ broadcasterId, name: channelName(candidate), startedAt: result.startedAt })
    } else if (result.code === null || result.code === 'failed') {
      unsureSince.current = clockMs()
      showFailure(result, UNSURE_START_MESSAGE)
      refresh()
    } else if (result.code === 'already_raiding') {
      unsureSince.current = null
      markUnknown()
      showFailure(result, failureText(result))
    } else {
      const text = failureText(result)
      showFailure(result, isStillUnsure ? `${text} ${STILL_UNSURE_TEXT}` : text)
    }
  }

  async function handleCancel(): Promise<void> {
    say(null)
    setIsCanceling(true)
    const result = await answerTo(cancelRaid())
    setIsCanceling(false)
    if (result.ok || result.code === 'no_pending_raid') {
      leaveCancelButton()
      settle()
      unsureSince.current = null
    }
    if (!result.ok) showFailure(result, failureText(result))
    else {
      const text = pending ? `Raid to ${pending.name} canceled.` : 'Raid canceled.'
      say({ isError: false, text })
    }
  }

  async function handleDontSuggest(candidate: RaidCandidate, index: number): Promise<void> {
    const { broadcasterId } = candidate
    const name = channelName(candidate)
    const neighbor = visible[index + 1] ?? visible[index - 1]
    const nextButton = neighbor && dontSuggestButtons.current.get(neighbor.broadcasterId)
    ;(nextButton ?? refreshButton.current)?.focus()
    setHiddenIds((ids) => new Set(ids).add(broadcasterId))
    const progress: Message = { isError: false, text: `Removing ${name} from your suggestions…` }
    say(progress)

    const result = await answerTo(dontSuggest({ broadcasterId }))
    const undo: HiddenChannel = { broadcasterId, name }
    if (result.ok) {
      const done = { isError: false, text: `${name} will not be suggested again.`, undo }
      // Anything said since is newer than this answer, so it stays.
      if (latestMessage.current === progress) say(done)
      return
    }
    unhide(broadcasterId)
    const text = `${name} is back on the list. ${failureText(result)}`
    if (isLatest(progress)) say({ isError: true, text, needsSignIn: needsSignIn(result) })
    else toast.error(text)
  }

  function unhide(broadcasterId: string): void {
    setHiddenIds((ids) => new Set([...ids].filter((id) => id !== broadcasterId)))
  }

  async function handleUndo(undo: HiddenChannel): Promise<void> {
    const { broadcasterId, name } = undo
    if (restoringIds.current.has(broadcasterId)) return
    restoringIds.current.add(broadcasterId)
    const text = `Putting ${name} back…`
    const progress: Message = { isError: false, text, undo, isUndoing: true }
    say(progress)

    const result = await answerTo(suggestAgain({ broadcasterId }))
    restoringIds.current.delete(broadcasterId)
    if (!result.ok) {
      const failed: Message = {
        isError: true,
        text: `${name} could not be put back. ${failureText(result)}`,
        needsSignIn: needsSignIn(result),
        undo,
      }
      if (isLatest(progress)) say(failed)
      else {
        toast.error(failed.text, {
          action: { label: 'Undo', onClick: () => handleUndo(undo) },
          // Nothing else on the page can bring the channel back, so it waits to be read.
          duration: Infinity,
          closeButton: true,
        })
      }
      return
    }

    const hadFocus = document.activeElement === undoButton.current
    const done = { isError: false, text: `${name} can be suggested again.` }
    // The row's button has to exist before it can take focus.
    flushSync(() => {
      unhide(broadcasterId)
      if (latestMessage.current === progress) say(done)
    })
    if (hadFocus) {
      const target = dontSuggestButtons.current.get(broadcasterId) ?? refreshButton.current
      target?.focus()
    }
    // A list built while the channel was hidden does not have it, and one on its way may not.
    const isListed = latest.current.candidates.some((row) => row.broadcasterId === broadcasterId)
    if (!isListed || latest.current.isRefreshing) refresh()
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
            say(null)
            // Anything said since is newer than this Refresh, so it stays.
            refresh(() => {
              if (!latestMessage.current) say({ isError: true, text: NOT_REFRESHED_MESSAGE })
            })
          }}
        >
          <RefreshCw size={ICON_SIZE} aria-hidden />
          {isRefreshing ? 'Refreshing' : 'Refresh'}
        </BlockableButton>
      </header>

      <RaidsTabs active="raid" />

      <div className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-2 text-sm text-foreground sm:min-h-8">
        <div
          role="status"
          aria-atomic="false"
          className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 break-words"
        >
          <p id={STATUS_ID} className="min-w-0">
            {statusText(finder, asking, isCanceling, pending, hasUnknownRaid)}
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
        {offeredUndo && (
          <BlockableButton
            ref={undoRef}
            variant="outline"
            isBlocked={message.isUndoing ?? false}
            aria-label={`Undo: suggest ${offeredUndo.name} again`}
            onClick={() => handleUndo(offeredUndo)}
          >
            Undo
          </BlockableButton>
        )}
        {message?.needsSignIn && <RaidSigninButton />}
        {hasRaid && (
          <BlockableButton
            ref={cancelButton}
            variant="outline"
            isBlocked={isCanceling}
            onClick={handleCancel}
          >
            {isCanceling ? 'Canceling' : 'Cancel raid'}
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
                  sentences={candidates.indexOf(candidate) < FIT_SENTENCE_ROWS ? sentences : null}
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
