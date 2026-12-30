import { ObjectId } from 'mongodb'
import { collections, type PlatformAccountDoc } from '@/db'
import { ReauthRequiredError } from '@/lib/connectors/token-refresh'
import {
  cancelPendingRaid,
  createHelixSession,
  getOwnStream,
  getStreamsByUserIds,
  queueRaid,
  TwitchApiError,
  TwitchRateLimitError,
  TwitchValidateEndpointError,
  TwitchValidationError,
} from '@/lib/connectors/twitch'
import { loadRaidAccess } from '@/lib/raids/access'
import { PENDING_RAID_WINDOW_MS } from '@/lib/raids/limits'
import {
  cancelErrorForStatus,
  startErrorForStatus,
  type RaidActionFailure,
  type RaidActionResult,
  type RaidErrorCode,
  type RaidStartResult,
} from '@/lib/raids/messages'
import { reportError } from '@/lib/report-error'

// These take a creator id, so they must never be exported from a 'use server'
// module: src/lib/actions/raids.ts supplies the id from the session.

const SECOND_MS = 1000
const CLAIM_LEASE_MS = 15 * SECOND_MS
// Below the lease, so no raid request goes out after another click can claim.
const COMMAND_TIMEOUT_MS = 10 * SECOND_MS
const HTTP_UNAUTHORIZED = 401

const OK: RaidActionResult = { ok: true }

function failure(code: RaidErrorCode): RaidActionFailure {
  return { ok: false, code }
}

function pendingRaidCutoff(): Date {
  return new Date(Date.now() - PENDING_RAID_WINDOW_MS)
}

/**
 * The code for a failed call, reporting what a creator can't cause. Only the
 * raid endpoints pass a `codeForStatus`: the same status from a read or from
 * the token check says nothing about the raid.
 */
function codeForError(
  error: unknown,
  codeForStatus: (status: number) => RaidErrorCode = () => 'failed',
): RaidErrorCode {
  // Already reported where the refresh failed.
  if (error instanceof ReauthRequiredError) return 'reauth'
  if (error instanceof TwitchRateLimitError) return 'read_limited'
  if (error instanceof TwitchApiError) {
    let code: RaidErrorCode = 'failed'
    if (error.status === HTTP_UNAUTHORIZED) code = 'reauth'
    else if (!(error instanceof TwitchValidateEndpointError)) code = codeForStatus(error.status)
    // A 401 here outlived a forced refresh, so it is worth seeing.
    if (code === 'failed' || code === 'reauth') reportError(error)
    return code
  }
  reportError(error)
  return error instanceof TwitchValidationError ? 'reauth' : 'failed'
}

/** For writes that follow Twitch's answer: losing one must not turn that answer into an error. */
async function reportFailure(write: Promise<unknown>): Promise<void> {
  try {
    await write
  } catch (error) {
    reportError(error)
  }
}

/** Takes the account's raid claim, or returns null while another request holds it. */
async function claimRaid(account: PlatformAccountDoc): Promise<Date | null> {
  const claimedAt = new Date()
  const { modifiedCount } = await collections().platformAccounts.updateOne(
    {
      _id: account._id,
      $or: [
        { raidClaimedAt: { $exists: false } },
        { raidClaimedAt: { $lte: new Date(claimedAt.getTime() - CLAIM_LEASE_MS) } },
      ],
    },
    { $set: { raidClaimedAt: claimedAt } },
  )
  return modifiedCount === 1 ? claimedAt : null
}

/** Matching on `claimedAt` leaves a claim that lapsed and was taken over. */
async function releaseRaid(account: PlatformAccountDoc, claimedAt: Date): Promise<void> {
  await reportFailure(
    collections().platformAccounts.updateOne(
      { _id: account._id, raidClaimedAt: claimedAt },
      { $unset: { raidClaimedAt: '' } },
    ),
  )
}

async function pendingRaidStart(creatorId: string, toBroadcasterId: string): Promise<Date | null> {
  const row = await collections().raidLog.findOne({
    creatorId,
    toBroadcasterId,
    startedAt: { $gte: pendingRaidCutoff() },
    canceledAt: { $exists: false },
  })
  return row && row.startedAt
}

async function raidLiveTarget(
  account: PlatformAccountDoc,
  toBroadcasterId: string,
): Promise<RaidStartResult> {
  const { creatorId } = account
  const session = createHelixSession(account, { timeoutMs: COMMAND_TIMEOUT_MS })
  const live = await Promise.all([
    getOwnStream(account, session),
    getStreamsByUserIds(account, [toBroadcasterId], session),
  ]).catch(codeForError)
  // Only reads so far, so this failure can't have reached the raid endpoint.
  if (typeof live === 'string') return failure(live === 'failed' ? 'not_sent' : live)
  const [own, [target]] = live
  if (!own) return failure('offline')
  if (!target) return failure('target_offline')

  try {
    await queueRaid(account, toBroadcasterId, session)
  } catch (error) {
    const code = codeForError(error, startErrorForStatus)
    // The raid Twitch already has is this one: a repeat click, not a conflict.
    const queuedAt =
      code === 'already_raiding' ? await pendingRaidStart(creatorId, toBroadcasterId) : null
    return queuedAt ? { ok: true, startedAt: queuedAt.toISOString() } : failure(code)
  }

  const startedAt = new Date()

  await reportFailure(
    collections().raidLog.insertOne({
      _id: new ObjectId(),
      creatorId,
      toBroadcasterId,
      toLogin: target.login,
      viewersAtStart: own.viewerCount,
      startedAt,
    }),
  )
  return { ok: true, startedAt: startedAt.toISOString() }
}

export async function startRaidFor(
  creatorId: string,
  toBroadcasterId: string,
): Promise<RaidStartResult> {
  const access = await loadRaidAccess(creatorId)
  if (access.status !== 'ready') return failure(access.status)
  const { account } = access
  if (account.externalId === toBroadcasterId) return failure('self')

  const claimedAt = await claimRaid(account)
  if (!claimedAt) return failure('in_progress')
  try {
    return await raidLiveTarget(account, toBroadcasterId)
  } catch (error) {
    return failure(codeForError(error))
  } finally {
    await releaseRaid(account, claimedAt)
  }
}

async function wasJustCanceled(creatorId: string): Promise<boolean> {
  const latest = await collections().raidLog.findOne({ creatorId }, { sort: { startedAt: -1 } })
  return latest?.canceledAt !== undefined && latest.canceledAt >= pendingRaidCutoff()
}

export async function cancelRaidFor(creatorId: string): Promise<RaidActionResult> {
  const access = await loadRaidAccess(creatorId)
  if (access.status !== 'ready') return failure(access.status)

  const { account } = access
  try {
    await cancelPendingRaid(account, createHelixSession(account, { timeoutMs: COMMAND_TIMEOUT_MS }))
  } catch (error) {
    const code = codeForError(error, cancelErrorForStatus)
    // A second click on Cancel finds nothing left to cancel.
    if (code === 'no_pending_raid' && (await wasJustCanceled(creatorId))) return OK
    return failure(code)
  }

  await reportFailure(
    collections().raidLog.findOneAndUpdate(
      { creatorId, startedAt: { $gte: pendingRaidCutoff() }, canceledAt: { $exists: false } },
      { $set: { canceledAt: new Date() } },
      { sort: { startedAt: -1 } },
    ),
  )
  return OK
}

/**
 * Idempotent: MongoDB keeps _id unique with no index of ours, so the loser of
 * two concurrent upserts matches the winner's row.
 */
export async function excludeChannelFor(
  creatorId: string,
  broadcasterId: string,
): Promise<RaidActionResult> {
  await collections().raidExclusions.updateOne(
    { _id: `${creatorId}:${broadcasterId}` },
    { $setOnInsert: { creatorId, broadcasterId, createdAt: new Date() } },
    { upsert: true },
  )
  return OK
}

/**
 * Deleting nothing is success: the channel can be suggested either way. Many, because an
 * older row under another _id can stand beside the new one.
 */
export async function suggestChannelAgainFor(
  creatorId: string,
  broadcasterId: string,
): Promise<RaidActionResult> {
  await collections().raidExclusions.deleteMany({ creatorId, broadcasterId })
  return OK
}
