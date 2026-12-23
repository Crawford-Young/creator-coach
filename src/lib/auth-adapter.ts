import { isDeepStrictEqual } from 'node:util'
import { MongoServerError, ObjectId } from 'mongodb'
import type { Adapter, AdapterUser } from 'next-auth/adapters'
import { collections, getDb } from '@/db'
import { hasUniqueIndex } from '@/db/writable'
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

const DUPLICATE_KEY_CODE = 11000
const ACCOUNT_INDEX_KEY = { provider: 1, providerAccountId: 1 }
/** How long a refused sign-in waits for the database to confirm the index; no answer is a no. */
const INDEX_CHECK_LIMIT_MS = 2000
const MAX_LINK_ATTEMPTS = 3

type AccountKey = Parameters<NonNullable<Adapter['getUserByAccount']>>[0]
type AccountLink = Pick<
  Parameters<Required<Adapter>['linkAccount']>[0],
  'userId' | 'type' | 'provider' | 'providerAccountId'
>

/** A signed-in person tried to link an account that is someone else's. */
class AccountTakenError extends Error {
  /** The code Auth.js uses when it finds this out itself; the log shows it too. */
  readonly type = 'OAuthAccountNotLinked'
}

/**
 * Auth.js wraps whatever an adapter throws, and /signin would then say the
 * fault is ours. It passes the wrapper to its logger before it reads `type`
 * for the redirect, which is the only place to put the refusal's code back.
 */
export function showRefusal(error: Error): void {
  const { err } = (error.cause ?? {}) as { readonly err?: unknown }
  if (err instanceof AccountTakenError) Object.assign(error, { type: err.type })
}

/**
 * The user of the first account row whose user still exists. More than one row
 * is possible only while the unique index is missing; the base adapter reads
 * one, so a row left behind by a deleted user would hide the live one.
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

/**
 * Whether the database confirms the unique index in time. A listed index whose
 * build state it does not tell counts: it has just refused a link, so it is enforced.
 */
async function isAccountIndexConfirmed(): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined
  const limit = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), INDEX_CHECK_LIMIT_MS)
  })
  try {
    return await Promise.race([hasUniqueIndex('accounts').catch(() => false), limit])
  } finally {
    clearTimeout(timer)
  }
}

/** Links the account, or returns the unique index's refusal. */
async function tryLink(base: Required<Adapter>, link: AccountLink): Promise<Error | null> {
  try {
    await base.linkAccount(link)
    return null
  } catch (error) {
    const isTaken =
      error instanceof MongoServerError &&
      error.code === DUPLICATE_KEY_CODE &&
      isDeepStrictEqual(error.keyPattern, ACCOUNT_INDEX_KEY)
    if (isTaken) return error
    throw error
  }
}

/**
 * Links the account to `userId`, or changes nothing and returns the user who
 * has it already. The unique index decides, so of any number of calls at once
 * one links. A row whose user is gone moves to `userId`, but only while it
 * still names that user; whoever comes second starts over and finds the first.
 *
 * A database without that index takes every link, as it always did, and an
 * ordinary sign-in is never refused, so it asks nothing more. After a refusal
 * everything here relies on the index: unless the database confirms it, or
 * when three tries do not settle who has the account, the refusal stands.
 */
async function linkOrFindOwner(
  base: Required<Adapter>,
  link: AccountLink,
): Promise<AdapterUser | null> {
  const { userId, provider, providerAccountId } = link
  const accounts = getDb().collection<{ userId: ObjectId }>('accounts')
  let refusal = await tryLink(base, link)
  for (let attempt = 1; refusal; attempt += 1) {
    if (!(await isAccountIndexConfirmed())) throw refusal
    const row = await accounts.findOne({ provider, providerAccountId })
    if (row) {
      const owner = await base.getUser(row.userId.toHexString())
      if (owner) return owner.id === userId ? null : owner
      const { modifiedCount } = await accounts.updateOne(
        { _id: row._id, userId: row.userId },
        { $set: { userId: new ObjectId(userId) } },
      )
      if (modifiedCount === 1) return null
    }
    if (attempt === MAX_LINK_ATTEMPTS) throw refusal
    refusal = await tryLink(base, link)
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
 * log when it fails, leftovers of broken sign-ins do not lock anyone out, two
 * first sign-ins at once end as one user, and no token reaches the account row.
 * `users` and `accounts` belong to the adapter, hence no `collections()` entry.
 */
export function signInAdapter(base: Required<Adapter>): Adapter {
  /**
   * The users made here and not linked yet, by id. Auth.js links a new user in
   * the same request, right after making it, and an id is never used twice, so
   * requests cannot meet here.
   */
  const unlinked = new Map<string, AdapterUser>()

  return {
    ...base,
    getUserByAccount: (key) => logged('load-user', () => findUserByAccount(base, key)),
    getUserByEmail: (email) => logged('load-user', () => findUserByEmail(base, email)),
    createUser: (data) =>
      logged('create-user', async () => {
        const user = await base.createUser(data)
        unlinked.set(user.id, user)
        return user
      }),
    // Only the fields Auth.js reads back. An allow-list: the tokens live encrypted
    // in `platformAccounts`, and nothing reads a copy here.
    linkAccount: ({ userId, type, provider, providerAccountId }) =>
      logged('link-account', async () => {
        const newUser = unlinked.get(userId)
        unlinked.delete(userId)
        const owner = await linkOrFindOwner(base, { userId, type, provider, providerAccountId })
        if (!owner) return
        // Not made by this sign-in: someone already signed in, who must stay who they are.
        if (!newUser) throw new AccountTakenError()
        // Lost to another first sign-in with this account. Auth.js ignores what
        // this returns and goes on with the object createUser gave it, for the
        // session and for events.signIn, so that object becomes the owner.
        Object.assign(newUser, owner)
      }),
    createSession: (session) => logged('create-session', () => base.createSession(session)),
    getSessionAndUser: (token) => logged('load-session', () => base.getSessionAndUser(token)),
  }
}
