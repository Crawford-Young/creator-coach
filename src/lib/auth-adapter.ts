import { MongoServerError, ObjectId } from 'mongodb'
import type { Adapter, AdapterSession, AdapterUser } from 'next-auth/adapters'
import { collections, getDb, type Platform } from '@/db'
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

type AccountKey = Parameters<NonNullable<Adapter['getUserByAccount']>>[0]
type AccountLink = Pick<
  Parameters<Required<Adapter>['linkAccount']>[0],
  'userId' | 'type' | 'provider' | 'providerAccountId'
>

/** Each person signs in with one account per provider, and this is not theirs. */
class AccountTakenError extends Error {
  /** Auth.js lets this code through to /signin and never uses it for Twitch; the log shows it too. */
  readonly type = 'AccountNotLinked'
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
 * The user who signs in with this account: the one whose oldest link for the
 * provider names it. A row of a deleted user is passed over. When only later
 * links name the account, it is refused, so that Auth.js does not take it for a
 * new one. Links decide, not `platformAccounts`, whose channel may differ.
 */
async function findUserByAccount(
  base: Required<Adapter>,
  { provider, providerAccountId }: AccountKey,
): Promise<AdapterUser | null> {
  const accounts = getDb().collection<{ userId: ObjectId; providerAccountId: string }>('accounts')
  let isLaterLink = false
  for await (const { userId } of accounts.find({ provider, providerAccountId }).sort({ _id: 1 })) {
    const user = await base.getUser(userId.toHexString())
    if (!user) continue
    const oldest = await accounts.findOne({ userId, provider }, { sort: { _id: 1 } })
    if (oldest?.providerAccountId === providerAccountId) return user
    isLaterLink = true
  }
  if (isLaterLink) throw new AccountTakenError()
  return null
}

/** Refuses the link when the user has another account already, or a channel linked with one. */
async function assertOnlyAccount({
  userId,
  provider,
  providerAccountId,
}: AccountLink): Promise<void> {
  const other = { $ne: providerAccountId }
  const link = await getDb()
    .collection('accounts')
    .findOne({ userId: new ObjectId(userId), provider, providerAccountId: other })
  if (link) throw new AccountTakenError()

  const { creators, platformAccounts } = collections()
  const creator = await creators.findOne({ userId })
  if (!creator) return
  const channel = await platformAccounts.findOne({
    creatorId: creator._id.toHexString(),
    platform: provider as Platform,
    externalId: other,
  })
  if (channel) throw new AccountTakenError()
}

/**
 * Links a user's one account. The row takes the user's id, so of two links
 * stored at once the database keeps one; the other must be for the same account.
 */
async function linkOnlyAccount(base: Required<Adapter>, link: AccountLink): Promise<void> {
  const { userId, provider, providerAccountId } = link
  await assertOnlyAccount(link)
  try {
    await base.linkAccount({ ...link, id: userId })
  } catch (error) {
    const isStored =
      error instanceof MongoServerError &&
      error.code === DUPLICATE_KEY_CODE &&
      '_id' in error.keyPattern
    if (!isStored) throw error
    const row = { _id: new ObjectId(userId), provider, providerAccountId }
    if (!(await getDb().collection('accounts').findOne(row))) throw new AccountTakenError()
  }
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
 * log when it fails, leftovers of broken sign-ins do not lock anyone out, each
 * person has one account, and no token reaches the account row.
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
      logged('link-account', () =>
        linkOnlyAccount(base, { userId, type, provider, providerAccountId }),
      ),
    createSession: (session) => logged('create-session', () => base.createSession(session)),
    getSessionAndUser: (token) => logged('load-session', () => base.getSessionAndUser(token)),
    // The type also allows a promise of nothing; this adapter answers with the session or null.
    deleteSession: (token) =>
      logged('end-session', () => base.deleteSession(token) as Promise<AdapterSession | null>),
  }
}
