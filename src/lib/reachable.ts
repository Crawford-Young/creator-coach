// Small, static and open to anyone, signed in or not.
const PROBE_PATH = '/icon.svg'
const PROBE_TIMEOUT_MS = 5000

/**
 * Whether our server answers right now. `navigator.onLine` can't say: it is
 * true on a network with no way out. Ask before `router.refresh()`, which
 * loads the whole page again when it gets no answer, and that leaves the
 * browser's own error page in place of the app.
 */
export async function isServerReachable(): Promise<boolean> {
  try {
    await fetch(PROBE_PATH, {
      method: 'HEAD',
      cache: 'no-store',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    })
    return true
  } catch {
    return false
  }
}
