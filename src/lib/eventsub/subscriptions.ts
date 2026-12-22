import { after } from 'next/server'
import { collections, type PlatformAccountDoc } from '@/db'
import { getRaidSubscriptionConfig, type RaidSubscriptionConfig } from '@/lib/eventsub/config'
import {
  createRaidSubscription,
  deleteSubscription,
  listRaidSubscriptions,
  type RaidSubscription,
} from '@/lib/eventsub/helix'
import { classifyIngestError } from '@/lib/ingest/error-code'
import type { AccountIngestResult, IngestSummary } from '@/lib/ingest/run-daily'
import { logger } from '@/lib/logger'
import { reportError } from '@/lib/report-error'

const PLATFORM = 'twitch'
const LIVE_STATUSES: ReadonlySet<string> = new Set([
  'enabled',
  'webhook_callback_verification_pending',
])

async function storeActive(account: PlatformAccountDoc, id: string): Promise<void> {
  await collections().platformAccounts.updateOne(
    { _id: account._id },
    { $set: { raidSubscription: { id, status: 'active' } } },
  )
}

/**
 * Leaves the account with one live subscription. Only a subscription for this
 * broadcaster AND this callback is ours to touch: other deployments of the
 * same Twitch app appear in the same list.
 */
async function ensureRaidSubscription(
  account: PlatformAccountDoc,
  config: RaidSubscriptionConfig,
  listed: readonly RaidSubscription[],
): Promise<void> {
  const ours = listed.filter(
    ({ condition, transport }) =>
      condition.to_broadcaster_user_id === account.externalId &&
      transport.callback === config.callback,
  )
  const live = ours.find(({ status }) => LIVE_STATUSES.has(status))
  if (live) {
    await storeActive(account, live.id)
    return
  }
  for (const dead of ours) await deleteSubscription(dead.id)
  const id = await createRaidSubscription(account.externalId, config)
  if (id !== null) await storeActive(account, id)
}

async function subscribeCreator(creatorId: string, config: RaidSubscriptionConfig): Promise<void> {
  try {
    const account = await collections().platformAccounts.findOne({ creatorId, platform: PLATFORM })
    if (!account || account.raidSubscription?.status === 'active') return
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
 * subscription. It needs no user token, so an account waiting for a new
 * sign-in keeps logging raids. Never rejects; no rows when switched off.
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
