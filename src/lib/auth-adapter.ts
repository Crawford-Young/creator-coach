import type { ObjectId } from 'mongodb'
import type { Adapter, AdapterUser } from 'next-auth/adapters'
import { collections, getDb } from '@/db'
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

/**
 * How long a user without an account may be a sign-in still between making the
 * user and linking it: Vercel's default limit for one request.
 */
const UNLINKED_USER_GRACE_MS = 5 * 60 * 1000

type AccountKey = Parameters<NonNullable<Adapter['getUserByAccount']>>[0]

/**
 * The user of the first account row whose user still exists. The base adapter
 * reads one row only, so a row left behind by a deleted user hid the live one.
 */
async function findUserByAccount(
  base: Required<Adapter>,
  { provider, providerAccountId }: AccountKey,
): Promise<AdapterUser | null> {
  const rows = getDb()
    .collection<{ userId: ObjectId }>('accounts')
    .find({ provider, providerAccountId })
    .sort({ _id: 1 })
  for await (const { userId } of rows) {
    const user = await base.getUser(userId.toHexString())
    if (user) return user
  }
  return null
}

/** What a sign-in that broke off before linking left: no account, no creator, not recent. */
async function isLeftover(userId: ObjectId): Promise<boolean> {
  if (Date.now() - userId.getTimestamp().getTime() < UNLINKED_USER_GRACE_MS) return false
  if (await getDb().collection('accounts').findOne({ userId })) return false
  return !(await collections().creators.findOne({ userId: userId.toHexString() }))
}

/**
 * The first user with this email that is not a leftover. Auth.js refuses a new
 * Twitch account whose email already has a user, so a leftover locked its owner
 * out for good. It is passed over, never deleted, linked or signed in to.
 */
async function findUserByEmail(
  base: Required<Adapter>,
  email: string,
): Promise<AdapterUser | null> {
  const users = getDb().collection('users').find({ email }).sort({ _id: 1 })
  for await (const { _id } of users) {
    if (!(await isLeftover(_id))) return base.getUser(_id.toHexString())
  }
  return null
}

/**
 * The MongoDB adapter as sign-in uses it: every call it makes is named in the
 * log when it fails, leftovers of broken sign-ins do not lock anyone out, and no
 * token reaches the account row.
 * `users` and `accounts` belong to the adapter, hence no `collections()` entry.
 */
export function signInAdapter(base: Required<Adapter>): Adapter {
  return {
    ...base,
    getUserByAccount: (key) => logged('load-user', () => findUserByAccount(base, key)),
    getUserByEmail: (email) => logged('load-user', () => findUserByEmail(base, email)),
    createUser: (user) => logged('create-user', () => base.createUser(user)),
    // Only the fields Auth.js reads back. An allow-list: the tokens live encrypted
    // in `platformAccounts`, and nothing reads a copy here.
    linkAccount: ({ userId, type, provider, providerAccountId }) =>
      logged('link-account', async () => {
        await base.linkAccount({ userId, type, provider, providerAccountId })
      }),
    createSession: (session) => logged('create-session', () => base.createSession(session)),
    getSessionAndUser: (token) => logged('load-session', () => base.getSessionAndUser(token)),
  }
}
