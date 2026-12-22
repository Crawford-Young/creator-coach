import { useEffect, useEffectEvent, useState } from 'react'
import { PENDING_RAID_WINDOW_MS } from '@/lib/raids/limits'

export interface QueuedRaid {
  readonly broadcasterId: string
  readonly name: string
  /** ISO 8601, the server's clock. */
  readonly startedAt: string
}

export interface PendingRaidState {
  readonly pending: QueuedRaid | null
  /** Twitch has a raid, and this page can't tell which one. */
  readonly hasUnknownRaid: boolean
  readonly queue: (raid: QueuedRaid) => void
  readonly markUnknown: () => void
  readonly settle: () => void
}

function raidKey(raid: QueuedRaid): string {
  return `${raid.broadcasterId}@${raid.startedAt}`
}

/**
 * The raid Twitch has queued, from this page's own clicks or from the last page
 * load. A click wins, because a load can be older than it. For the same reason a
 * raid that was canceled or ran out stays gone when a load still lists it.
 */
export function usePendingRaid(
  loaded: QueuedRaid | null,
  loadedAt: string,
  onExpire: () => void,
): PendingRaidState {
  const [queued, setQueued] = useState<QueuedRaid | null>(null)
  const [settledKey, setSettledKey] = useState<string | null>(null)
  const [isUnknown, setIsUnknown] = useState(false)

  const pending = queued ?? (loaded && raidKey(loaded) !== settledKey ? loaded : null)
  const hasUnknownRaid = isUnknown && pending === null
  const startedAt = pending?.startedAt

  function settle(): void {
    setQueued(null)
    setIsUnknown(false)
    if (pending) setSettledKey(raidKey(pending))
  }

  const expire = useEffectEvent(() => {
    onExpire()
    settle()
  })

  useEffect(() => {
    if (startedAt === undefined) return undefined
    // Both times are the server's, so a wrong device clock can't hide Cancel.
    const ageMs = Math.max(0, Date.parse(loadedAt) - Date.parse(startedAt))
    const timer = setTimeout(expire, PENDING_RAID_WINDOW_MS - ageMs)
    return () => clearTimeout(timer)
  }, [startedAt, loadedAt])

  useEffect(() => {
    if (!hasUnknownRaid) return undefined
    const timer = setTimeout(expire, PENDING_RAID_WINDOW_MS)
    return () => clearTimeout(timer)
  }, [hasUnknownRaid])

  return {
    pending,
    hasUnknownRaid,
    queue: (raid) => {
      setIsUnknown(false)
      setQueued(raid)
    },
    markUnknown: () => setIsUnknown(true),
    settle,
  }
}
