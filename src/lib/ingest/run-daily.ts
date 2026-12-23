import { createHash, timingSafeEqual } from 'crypto'
import { MongoServerError, type Filter } from 'mongodb'
import { reportError } from '@/lib/report-error'
import {
  collections,
  ensureIndexes,
  type ContentItemDoc,
  type Platform,
  type PlatformAccountDoc,
} from '@/db'
import { describeError } from '@/db/failure.mjs'
import { assertWritable, CollectionNotWritableError } from '@/db/writable'
import { twitchConnector } from '@/lib/connectors/twitch'
import { youtubeConnector } from '@/lib/connectors/youtube'
import { ReauthRequiredError } from '@/lib/connectors/token-refresh'
import type { PlatformConnector } from '@/lib/connectors/types'
import { checkRaidSubscriptions } from '@/lib/eventsub/subscriptions'
import { logger } from '@/lib/logger'
import { classifyIngestError, type IngestErrorCode } from '@/lib/ingest/error-code'
import { env } from '@/env'

export const RECENT_ITEMS_SYNC_LIMIT = 50

// An index build waits for as long as a replica set member is down. The ingest
// must not wait with it, or the platform stops the whole run.
export const INDEX_STEP_LIMIT_MS = 60_000

const ACTIVE_STATUS = 'active'
const BEARER_PREFIX = 'Bearer '
const AUTHORIZATION_HEADER = 'authorization'

export interface AccountIngestResult {
  platform: Platform
  /** Set on rows that are not the account's own ingest. */
  task?: 'raid_subscription'
  ok: boolean
  error?: IngestErrorCode
}

export type IngestSummary = AccountIngestResult[]

export interface IndexStepResult {
  readonly step: 'indexes'
  readonly ok: boolean
  readonly error?: IngestErrorCode
}

export type DailyIngestSummary = readonly (IndexStepResult | AccountIngestResult)[]

// Future platforms (tiktok/instagram) have no connector yet — an account on
// one of them is skipped silently below, not treated as an error. Exported for
// tests/unit/vocab.test.ts, which holds INGESTED_PLATFORMS to these keys.
export const CONNECTORS: Readonly<Partial<Record<Platform, PlatformConnector>>> = {
  twitch: twitchConnector,
  youtube: youtubeConnector,
}

/**
 * Constant-time Bearer auth check for the cron routes. Both the presented
 * value and the expected secret are sha256-digested first — this normalizes
 * their length before `timingSafeEqual`, which otherwise throws on a length
 * mismatch and would leak the secret's length through that exception.
 */
export function isAuthorizedCronRequest(request: Request): boolean {
  const header = request.headers.get(AUTHORIZATION_HEADER)
  if (!header || !header.startsWith(BEARER_PREFIX)) {
    return false
  }
  const presented = header.slice(BEARER_PREFIX.length)
  const presentedDigest = createHash('sha256').update(presented).digest()
  const expectedDigest = createHash('sha256').update(env.CRON_SECRET).digest()
  return timingSafeEqual(presentedDigest, expectedDigest)
}

/**
 * Runs `action` for every account, isolating failures per account so one
 * broken account never blocks its siblings. `ReauthRequiredError` is never
 * re-reported — token-refresh already flipped the account's status and
 * reported it (reportError) at refresh time; re-capturing here would just be
 * duplicate noise for an already-known condition.
 */
export async function runIsolated(
  accounts: PlatformAccountDoc[],
  action: (account: PlatformAccountDoc) => Promise<void>,
  errorContext: string,
): Promise<IngestSummary> {
  const summary: IngestSummary = []

  for (const account of accounts) {
    try {
      await action(account)
      summary.push({ platform: account.platform, ok: true })
    } catch (error) {
      if (error instanceof ReauthRequiredError) {
        summary.push({ platform: account.platform, ok: false, error: 'reauth_required' })
        continue
      }
      reportError(error)
      logger.error({ creatorId: account.creatorId, platform: account.platform }, errorContext)
      summary.push({
        platform: account.platform,
        ok: false,
        error: classifyIngestError(error),
      })
    }
  }

  return summary
}

function newestItems(
  { creatorId, platform }: PlatformAccountDoc,
  kind: Filter<ContentItemDoc>,
): Promise<ContentItemDoc[]> {
  return collections()
    .contentItems.find({ creatorId, platform, ...kind })
    .sort({ publishedAt: -1 })
    .limit(RECENT_ITEMS_SYNC_LIMIT)
    .toArray()
}

async function ingestAccount(
  account: PlatformAccountDoc,
  connector: PlatformConnector,
): Promise<void> {
  await connector.syncChannel(account)
  await connector.syncContent(account)

  // Clips have their own share: a busy channel makes more of them in a week
  // than the limit, and streams would stop being measured after a few days.
  const [clips, others] = await Promise.all([
    newestItems(account, { type: 'clip' }),
    newestItems(account, { type: { $ne: 'clip' } }),
  ])
  await connector.syncMetrics(account, [...others, ...clips])
}

class IndexStepTimeoutError extends Error {
  override readonly name = 'IndexStepTimeoutError'
}

async function ensureIndexesInTime(): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new IndexStepTimeoutError()), INDEX_STEP_LIMIT_MS)
  })
  try {
    await Promise.race([ensureIndexes(), limit])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Creates the indexes a deploy could not (scripts/deploy-indexes.mjs goes on
 * without them). A failure or a slow build stops the ingest only if its writes
 * rely on what is missing; a build goes on in the database. The report holds
 * names and codes only: the driver's own error carries hosts and stored values.
 */
async function updateIndexes(): Promise<IndexStepResult> {
  try {
    await ensureIndexesInTime()
    return { step: 'indexes', ok: true }
  } catch (error) {
    reportError(new Error(`Database indexes not updated: ${describeError(error)}`))
    return { step: 'indexes', ok: false, error: classifyIngestError(error) }
  }
}

export async function runDailyIngest(): Promise<DailyIngestSummary> {
  const indexes = await updateIndexes()
  // Before the accounts, so slow or failing syncs cannot use up the run first.
  // It inserts nothing, so a missing index does not stop it. Never rejects.
  const raidSubscriptions = await checkRaidSubscriptions()

  try {
    await assertWritable('contentItems')
  } catch (error) {
    if (error instanceof MongoServerError) {
      reportError(new Error(`Index of contentItems not checked: ${describeError(error)}`))
    } else if (error instanceof CollectionNotWritableError) {
      reportError(error)
    } else {
      throw error
    }
    const refused: IndexStepResult = {
      step: 'indexes',
      ok: false,
      error: classifyIngestError(error),
    }
    return [refused, ...raidSubscriptions]
  }

  const { platformAccounts } = collections()
  const accounts = await platformAccounts.find({ status: ACTIVE_STATUS }).toArray()

  const routable = accounts.filter((account) => CONNECTORS[account.platform] !== undefined)

  const accountResults = await runIsolated(
    routable,
    async (account) => {
      // CONNECTORS[account.platform] is guaranteed defined — `routable` was
      // filtered above.
      const connector = CONNECTORS[account.platform]!
      await ingestAccount(account, connector)
    },
    'runDailyIngest: account sync failed',
  )
  return [indexes, ...raidSubscriptions, ...accountResults]
}
