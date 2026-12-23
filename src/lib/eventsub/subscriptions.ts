import { createHmac } from 'node:crypto'
import type { Filter } from 'mongodb'
import { after } from 'next/server'
import { collections, type PlatformAccountDoc, type RaidSubscriptionState } from '@/db'
import { TwitchApiError } from '@/lib/connectors/twitch'
import { getRaidSubscriptionConfig, type RaidSubscriptionConfig } from '@/lib/eventsub/config'
import {
  createRaidSubscription,
  deleteSubscription,
  isLiveStatus,
  listRaidSubscriptions,
  type LiveSubscription,
  type RaidSubscription,
} from '@/lib/eventsub/helix'
import { classifyIngestError } from '@/lib/ingest/error-code'
import type { AccountIngestResult, IngestSummary } from '@/lib/ingest/run-daily'
import { logger } from '@/lib/logger'
import { reportError } from '@/lib/report-error'

const PLATFORM = 'twitch'
const HTTP_CONFLICT = 409
const FINGERPRINT_LABEL = 'eventsub-secret-fingerprint'
const FINGERPRINT_LENGTH = 16

/** Tells one signing key from another. One-way, and the key is itself one-way from AUTH_SECRET. */
function fingerprint(secret: string): string {
  const digest = createHmac('sha256', secret).update(FINGERPRINT_LABEL).digest('hex')
  return digest.slice(0, FINGERPRINT_LENGTH)
}

/**
 * Only a subscription for this broadcaster AND this callback is ours to touch:
 * other deployments of the same Twitch app appear in the same list.
 */
function findOurs(
  externalId: string,
  { callback }: RaidSubscriptionConfig,
  listed: readonly RaidSubscription[],
): RaidSubscription[] {
  return listed.filter(
    ({ condition, transport }) =>
      condition.to_broadcaster_user_id === externalId && transport.callback === callback,
  )
}

/** The stored subscription, if Twitch still lists it as live and the current key made it. */
function findKept(
  stored: readonly RaidSubscriptionState[],
  ours: readonly RaidSubscription[],
  secretFingerprint: string,
): LiveSubscription | undefined {
  const current = stored.filter((state) => state.secretFingerprint === secretFingerprint)
  for (const { id, status } of ours) {
    if (isLiveStatus(status) && current.some((state) => state.id === id)) return { id, status }
  }
  return undefined
}

/** Null when a live one got there first. */
async function createUnlessLive(
  externalId: string,
  config: RaidSubscriptionConfig,
): Promise<LiveSubscription | null> {
  try {
    return await createRaidSubscription(externalId, config)
  } catch (error) {
    if (!(error instanceof TwitchApiError) || error.status !== HTTP_CONFLICT) throw error
    const ours = findOurs(externalId, config, await listRaidSubscriptions())
    if (!ours.some(({ status }) => isLiveStatus(status))) throw error
    logger.warn({ externalId }, 'eventsub: another run or deployment subscribed first')
    return null
  }
}

/**
 * Leaves the broadcaster with one live subscription made with the current key,
 * stored on every account with that Twitch id: two creators can share one.
 * Twitch lists one made with any other key as `enabled` too, while every
 * delivery fails here. Only a stored id and fingerprint tell ours from one
 * made with an old key, or by another deployment with this callback.
 * `stored` must be read before `listed`: an id stored later is another run's.
 */
async function ensureRaidSubscription(
  externalId: string,
  stored: readonly RaidSubscriptionState[],
  config: RaidSubscriptionConfig,
  listed: readonly RaidSubscription[],
): Promise<void> {
  const { platformAccounts } = collections()
  const holders = { platform: PLATFORM, externalId } as const
  const secretFingerprint = fingerprint(config.secret)
  const ours = findOurs(externalId, config, listed)

  let live: LiveSubscription | null | undefined = findKept(stored, ours, secretFingerprint)
  if (!live) {
    // Forgotten first: a failure below must not leave an `enabled` that sign-in trusts.
    await platformAccounts.updateMany(
      { ...holders, 'raidSubscription.id': { $in: stored.map(({ id }) => id) } },
      { $unset: { raidSubscription: true } },
    )
    for (const { id } of ours) await deleteSubscription(id)
    live = await createUnlessLive(externalId, config)
    // Whoever made the live one stores its id. If that was another deployment,
    // no stored id matches, and the next run replaces it.
    if (!live) return
  }
  await platformAccounts.updateMany(holders, {
    $set: { raidSubscription: { ...live, secretFingerprint } },
  })
}

function toFailedRow(error: unknown): AccountIngestResult {
  reportError(error)
  return {
    platform: PLATFORM,
    task: 'raid_subscription',
    ok: false,
    error: classifyIngestError(error),
  }
}

/** One row per Twitch id among the accounts that match. Never rejects. */
async function ensureRaidSubscriptions(
  filter: Pick<Filter<PlatformAccountDoc>, 'externalId'>,
  config: RaidSubscriptionConfig,
): Promise<IngestSummary> {
  try {
    const accounts = await collections()
      .platformAccounts.find({ ...filter, platform: PLATFORM, status: { $ne: 'disconnected' } })
      .toArray()
    const listed = await listRaidSubscriptions()

    const summary: IngestSummary = []
    for (const [externalId, sharing] of Map.groupBy(accounts, (account) => account.externalId)) {
      const stored = sharing.flatMap(({ raidSubscription }) => raidSubscription ?? [])
      try {
        await ensureRaidSubscription(externalId, stored, config, listed)
        summary.push({ platform: PLATFORM, task: 'raid_subscription', ok: true })
      } catch (error) {
        logger.error({ externalId }, 'eventsub: subscribing to raids failed')
        summary.push(toFailedRow(error))
      }
    }
    return summary
  } catch (error) {
    return [toFailedRow(error)]
  }
}

function isKnownGood(account: PlatformAccountDoc, { secret }: RaidSubscriptionConfig): boolean {
  const state = account.raidSubscription
  return state?.status === 'enabled' && state.secretFingerprint === fingerprint(secret)
}

async function subscribeCreator(creatorId: string, config: RaidSubscriptionConfig): Promise<void> {
  try {
    const account = await collections().platformAccounts.findOne({ creatorId, platform: PLATFORM })
    if (!account || isKnownGood(account, config)) return
    await ensureRaidSubscriptions({ externalId: account.externalId }, config)
  } catch (error) {
    reportError(error)
  }
}

/** Runs once the sign-in response is sent, so it can neither delay nor fail the sign-in. */
export function subscribeAfterSignIn(creatorId: string): void {
  try {
    const config = getRaidSubscriptionConfig()
    if (!config) return
    after(() => subscribeCreator(creatorId, config))
  } catch (error) {
    reportError(error)
  }
}

/**
 * The daily correction: recreates each missing, failed or revoked subscription,
 * and any made with an old key or by another deployment. It needs no user
 * token, so an account waiting for a new sign-in keeps logging raids. Never
 * rejects; no rows when switched off.
 */
export async function checkRaidSubscriptions(): Promise<IngestSummary> {
  const config = getRaidSubscriptionConfig()
  return config ? ensureRaidSubscriptions({}, config) : []
}
