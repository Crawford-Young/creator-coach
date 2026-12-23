import { useSyncExternalStore } from 'react'

const onClient = (): boolean => true
const onServer = (): boolean => false

/** For `useSyncExternalStore` where the value never changes once the page is in the browser. */
export function subscribeToNothing(): () => void {
  return () => undefined
}

/**
 * False on the server and while hydrating, true from then on. A form that keeps
 * its answers in state stays disabled until this is true: hydration would wipe
 * anything typed earlier, and an early submit would put it in the URL.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(subscribeToNothing, onClient, onServer)
}
