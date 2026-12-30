import { isDeepStrictEqual } from 'node:util'
import { MongoServerError, ObjectId } from 'mongodb'
import type { Adapter, AdapterSession, AdapterUser } from 'next-auth/adapters'
import { collections, getDb, type Platform } from '@/db'
import { hasUniqueIndex } from '@/db/writable'
import { logStepFailure, type AuthStep } from '@/lib/auth-log'
import { partOfLookup } from '@/lib/session-lookup'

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
/** The unique indexes in src/db/index-specs.mjs; either may be missing. */
const ACCOUNT_INDEX_KEY = { provider: 1, providerAccountId: 1 }
const USER_INDEX_KEY = { userId: 1, provider: 1 }
/** How long a refused sign-in waits for the database to confirm that index; no answer is a no. */
const INDEX_CHECK_LIMIT_MS = 2000
const MAX_LINK_ATTEMPTS = 3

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

/** Runs a write, or returns the refusal of a row that is there already. */
async function refusalOf(write: () => PromiseLike<unknown>): Promise<MongoServerError | null> {
  try {
    await write()
    return null
  } catch (error) {
    if (error instanceof MongoServerError && error.code === DUPLICATE_KEY_CODE) return error
    throw error
  }
}

/**
 * Links a user's one account, or changes nothing and returns the user who has
 * that account already. The row takes the user's id, so of two links stored at
 * once for a user the database keeps one; the other must be for the same account.
 * A row that moved (below) has another id, which the index by user makes up for.
 *
 * Of two users linking one account at once, the unique index keeps one. A row
 * whose user is gone moves to `userId`, but only while it still names that
 * user; whoever comes second starts over and finds the first.
 *
 * A database without that index takes every link, as it did before the index
 * existed, and an ordinary sign-in is never refused, so it asks nothing more.
 * After a refusal, finding the owner relies on the index: unless the database
 * confirms it, or when three tries do not settle who has the account, the
 * refusal stands.
 */
async function linkOnlyAccount(
  base: Required<Adapter>,
  link: AccountLink,
): Promise<AdapterUser | null> {
  const { userId, provider, providerAccountId } = link
  const account = { provider, providerAccountId }
  const own = { userId: new ObjectId(userId) }
  const accounts = getDb().collection<{ userId: ObjectId }>('accounts')
  const store = () => refusalOf(async () => base.linkAccount({ ...link, id: userId }))
  await assertOnlyAccount(link)
  let refusal = await store()
  for (let attempt = 1; refusal; attempt += 1) {
    const { keyPattern } = refusal
    if ('_id' in keyPattern || isDeepStrictEqual(keyPattern, USER_INDEX_KEY)) {
      if (await accounts.findOne({ ...own, ...account })) return null
      throw new AccountTakenError()
    }
    const isAccountStored = isDeepStrictEqual(keyPattern, ACCOUNT_INDEX_KEY)
    if (!isAccountStored || !(await isAccountIndexConfirmed())) throw refusal
    // Read before the owner: read after, it could be a row someone has just taken over.
    const row = await accounts.findOne(account)
    const owner = await findUserByAccount(base, account)
    if (owner) return owner.id === userId ? null : owner
    if (row) {
      const { _id, userId: gone } = row
      let isMoved = false
      const taken = await refusalOf(async () => {
        const { modifiedCount } = await accounts.updateOne({ _id, userId: gone }, { $set: own })
        isMoved = modifiedCount === 1
      })
      if (taken) throw new AccountTakenError()
      if (isMoved) return null
    }
    if (attempt === MAX_LINK_ATTEMPTS) throw refusal
    refusal = await store()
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
 * log when it fails, leftovers of broken sign-ins do not lock anyone out, each
 * person has one account, two first sign-ins at once end as one user, and no
 * token reaches the account row.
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
        const owner = await linkOnlyAccount(base, { userId, type, provider, providerAccountId })
        if (!owner) return
        // Not made by this sign-in: someone already signed in, who must stay who they are.
        if (!newUser) throw new AccountTakenError()
        // Lost to another first sign-in with this account. Auth.js ignores what
        // this returns and goes on with the object createUser gave it, for the
        // session and for events.signIn, so that object becomes the owner.
        Object.assign(newUser, owner)
      }),
    createSession: (session) => logged('create-session', () => base.createSession(session)),
    getSessionAndUser: (token) =>
      partOfLookup(() => logged('load-session', () => base.getSessionAndUser(token))),
    // Auth.js logs this one. deleteSession is not part of a lookup: there, it only
    // removes a session that has expired.
    updateSession: (session) => partOfLookup(() => base.updateSession(session)),
    // The type also allows a promise of nothing; this adapter answers with the session or null.
    deleteSession: (token) =>
      logged('end-session', () => base.deleteSession(token) as Promise<AdapterSession | null>),
  }
}
