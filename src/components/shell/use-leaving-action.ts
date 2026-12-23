'use client'

import { useEffect, useRef, useState } from 'react'

type LeavingStatus = 'idle' | 'pending' | 'failed'

interface LeavingAction {
  readonly status: LeavingStatus
  readonly start: () => Promise<void>
}

/**
 * State for a button whose action ends in the browser leaving the page. `leave`
 * resolves as the browser starts to go, so the status stays pending, and it
 * throws when the browser is going nowhere.
 */
export function useLeavingAction(
  leave: () => Promise<void>,
  onFailure?: () => void,
): LeavingAction {
  const [status, setStatus] = useState<LeavingStatus>('idle')
  // State only updates on the next render; a double click is faster than that.
  const started = useRef(false)

  useEffect(() => {
    // Back can restore this page as it was left: pending.
    function handlePageShow(event: PageTransitionEvent): void {
      if (!event.persisted) return
      started.current = false
      setStatus('idle')
    }
    window.addEventListener('pageshow', handlePageShow)
    return () => window.removeEventListener('pageshow', handlePageShow)
  }, [])

  async function start(): Promise<void> {
    if (started.current) return
    started.current = true
    setStatus('pending')
    try {
      await leave()
    } catch {
      started.current = false
      setStatus('failed')
      onFailure?.()
    }
  }

  return { status, start }
}
