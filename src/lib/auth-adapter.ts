import type { Adapter } from 'next-auth/adapters'
import { logStepFailure, type AuthStep } from '@/lib/auth-log'

/** Runs one adapter call; a failure is logged under its step, then goes on to Auth.js. */
async function logged<T>(step: AuthStep, call: () => T | PromiseLike<T>): Promise<T> {
  try {
    return await call()
  } catch (error) {
    logStepFailure(step, error)
    throw error
  }
}

/** The adapter calls a sign-in makes, each named in the log when it fails. */
export function withStepLogs(base: Required<Adapter>): Adapter {
  return {
    ...base,
    getUserByAccount: (key) => logged('load-user', () => base.getUserByAccount(key)),
    getUserByEmail: (email) => logged('load-user', () => base.getUserByEmail(email)),
    createUser: (user) => logged('create-user', () => base.createUser(user)),
    linkAccount: (account) =>
      logged('link-account', async () => {
        await base.linkAccount(account)
      }),
    createSession: (session) => logged('create-session', () => base.createSession(session)),
    getSessionAndUser: (token) => logged('load-session', () => base.getSessionAndUser(token)),
  }
}
