import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * Whether anyone is signed in is not known. It carries no cause: Next prints
 * what a page throws, and driver errors hold server addresses.
 */
class SessionLookupError extends Error {
  constructor() {
    super('The session could not be looked up')
    this.name = 'SessionLookupError'
  }
}

/**
 * The lookup this code runs in. Each one has its own, so requests cannot meet
 * here. Not React's `cache`, which does nothing in Server Actions and Route Handlers.
 */
const currentLookup = new AsyncLocalStorage<{ hasFailed: boolean }>()

/** Runs an adapter call that a lookup depends on, and notes its failure for `lookUpSession`. */
export async function partOfLookup<T>(call: () => T | PromiseLike<T>): Promise<T> {
  try {
    return await call()
  } catch (error) {
    const lookup = currentLookup.getStore()
    if (lookup) lookup.hasFailed = true
    throw error
  }
}

/**
 * Auth.js swallows an adapter's failure and answers null, as it does when there
 * is no session. This throws for the first, so an outage never reads as signed out.
 */
export async function lookUpSession<T>(read: () => Promise<T>): Promise<T> {
  const lookup = { hasFailed: false }
  const session = await currentLookup.run(lookup, read)
  if (lookup.hasFailed) throw new SessionLookupError()
  return session
}
