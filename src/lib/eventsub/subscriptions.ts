import { createHmac } from 'node:crypto'
import { after } from 'next/server'
import { collections, type PlatformAccountDoc } from '@/db'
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

/** Tells one secret from another without storing either. */
function fingerprint(secret: string): string {
  const digest = createHmac('sha256', secret).update(FINGERPRINT_LABEL).digest('hex')
  return digest.slice(0, FINGERPRINT_LENGTH)
}

/**
 * Only a subscription for this broadcaster AND this callback is ours to touch:
 * other deployments of the same Twitch app appear in the same list.
 */
function findOurs(
  account: PlatformAccountDoc,
  { callback }: RaidSubscriptionConfig,
  listed: readonly RaidSubscription[],
): RaidSubscription[] {
  return listed.filter(
    ({ condition, transport }) =>
      condition.to_broadcaster_user_id === account.externalId && transport.callback === callback,
  )
}

function findLive(ours: readonly RaidSubscription[]): LiveSubscription | undefined {
  for (const { id, status } of ours) if (isLiveStatus(status)) return { id, status }
  return undefined
}

async function createOrAdopt(
  account: PlatformAccountDoc,
  config: RaidSubscriptionConfig,
): Promise<LiveSubscription> {
  try {
    return await createRaidSubscription(account.externalId, config)
  } catch (error) {
    if (!(error instanceof TwitchApiError) || error.status !== HTTP_CONFLICT) throw error
    // Another run created it since the list was read, a moment ago and so with this secret.
    const live = findLive(findOurs(account, config, await listRaidSubscriptions()))
    if (!live) throw error
    return live
  }
}

/**
 * Leaves the account with one live subscription made with the current secret.
 * Twitch keeps a live one made with an old secret as `enabled`, while every
 * delivery fails here, so only the stored fingerprint can tell it is dead.
 */
async function ensureRaidSubscription(
  account: PlatformAccountDoc,
  config: RaidSubscriptionConfig,
  listed: readonly RaidSubscription[],
): Promise<void> {
  const secretFingerprint = fingerprint(config.secret)
  const ours = findOurs(account, config, listed)
  const isSecretCurrent = account.raidSubscription?.secretFingerprint === secretFingerprint

  let live = isSecretCurrent ? findLive(ours) : undefined
  if (!live) {
    for (const dead of ours) await deleteSubscription(dead.id)
    live = await createOrAdopt(account, config)
  }
  await collections().platformAccounts.updateOne(
    { _id: account._id },
    { $set: { raidSubscription: { ...live, secretFingerprint } } },
  )
}

function isKnownGood(account: PlatformAccountDoc, { secret }: RaidSubscriptionConfig): boolean {
  const state = account.raidSubscription
  return state?.status === 'enabled' && state.secretFingerprint === fingerprint(secret)
}

async function subscribeCreator(creatorId: string, config: RaidSubscriptionConfig): Promise<void> {
  try {
    const account = await collections().platformAccounts.findOne({ creatorId, platform: PLATFORM })
    if (!account || isKnownGood(account, config)) return
    await ensureRaidSubscription(account, config, await listRaidSubscriptions())
  } catch (error) {
    reportError(error)
  }
}

/** Runs once the sign-in response is sent, so it can neither delay nor fail the sign-in. */
export function subscribeAfterSignIn(creatorId: string): void {
  const config = getRaidSubscriptionConfig()
  if (!config) return
  try {
    after(() => subscribeCreator(creatorId, config))
  } catch (error) {
    reportError(error)
  }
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

/**
 * The daily correction: recreates each account's missing, failed or revoked
 * subscription, and any made with an old secret. It needs no user token, so an
 * account waiting for a new sign-in keeps logging raids. Never rejects; no rows
 * when switched off.
 */
export async function checkRaidSubscriptions(): Promise<IngestSummary> {
  const config = getRaidSubscriptionConfig()
  if (!config) return []
  try {
    const accounts = await collections()
      .platformAccounts.find({ platform: PLATFORM, status: { $ne: 'disconnected' } })
      .toArray()
    const listed = await listRaidSubscriptions()

    const summary: IngestSummary = []
    for (const account of accounts) {
      try {
        await ensureRaidSubscription(account, config, listed)
        summary.push({ platform: PLATFORM, task: 'raid_subscription', ok: true })
      } catch (error) {
        logger.error({ creatorId: account.creatorId }, 'checkRaidSubscriptions: account failed')
        summary.push(toFailedRow(error))
      }
    }
    return summary
  } catch (error) {
    return [toFailedRow(error)]
  }
}
