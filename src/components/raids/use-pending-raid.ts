import { useEffect, useEffectEvent, useState } from 'react'

// Twitch's countdown is 90 seconds. The server treats a raid as pending for the
// same two minutes (src/lib/raids/finder.ts and commands.ts).
const PENDING_RAID_WINDOW_MS = 120_000

export interface QueuedRaid {
  readonly broadcasterId: string
  readonly name: string
  /** ISO 8601. */
  readonly startedAt: string
}

export interface PendingRaidState {
  readonly pending: QueuedRaid | null
  readonly queue: (raid: Omit<QueuedRaid, 'startedAt'>) => void
  readonly settle: () => void
}

/**
 * The raid Twitch has queued, from this page's own clicks or from the last page
 * load. A click wins, because a load can be older than it. For the same reason a
 * raid that was canceled or ran out stays gone when a load still lists it.
 */
export function usePendingRaid(loaded: QueuedRaid | null, onExpire: () => void): PendingRaidState {
  const [queued, setQueued] = useState<QueuedRaid | null>(null)
  const [settledId, setSettledId] = useState<string | null>(null)

  const pending = queued ?? (loaded?.broadcasterId === settledId ? null : loaded)
  const startedAt = pending?.startedAt

  function settle(): void {
    setQueued(null)
    setSettledId(pending?.broadcasterId ?? null)
  }

  const expire = useEffectEvent(() => {
    onExpire()
    settle()
  })

  useEffect(() => {
    if (startedAt === undefined) return undefined
    const remainingMs = Date.parse(startedAt) + PENDING_RAID_WINDOW_MS - Date.now()
    // The cap is for a device clock that runs behind the server's.
    const timer = setTimeout(expire, Math.min(remainingMs, PENDING_RAID_WINDOW_MS))
    return () => clearTimeout(timer)
  }, [startedAt])

  return {
    pending,
    queue: (raid) => {
      setSettledId(null)
      setQueued({ ...raid, startedAt: new Date().toISOString() })
    },
    settle,
  }
}
