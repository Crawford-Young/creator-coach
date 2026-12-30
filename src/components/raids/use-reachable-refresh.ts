import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { isServerReachable } from '@/lib/reachable'

export const NOT_REFRESHED_MESSAGE =
  'Could not reach the server, so this page was not refreshed. Check your connection, then try again.'

interface ReachableRefresh {
  readonly isRefreshing: boolean
  /** Leaves the page as it is, and calls `onUnreachable`, when the server does not answer. */
  readonly refresh: (onUnreachable?: () => void) => void
}

export function useReachableRefresh(): ReachableRefresh {
  const router = useRouter()
  const [isRefreshing, startRefresh] = useTransition()

  function refresh(onUnreachable?: () => void): void {
    startRefresh(async () => {
      if (!(await isServerReachable())) return onUnreachable?.()
      // An update after an await needs a transition of its own.
      startRefresh(() => router.refresh())
    })
  }

  return { isRefreshing, refresh }
}
