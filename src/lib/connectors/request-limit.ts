const REQUEST_TIMEOUT_MS = 30_000

/**
 * The limit of one request to a provider, body included, where the caller has
 * no shorter one. Accounts sync one after another, so without it a single
 * unanswered request would hold up everyone after it.
 */
export function requestLimit(): AbortSignal {
  return AbortSignal.timeout(REQUEST_TIMEOUT_MS)
}
