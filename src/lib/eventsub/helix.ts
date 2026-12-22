import { z } from 'zod'
import { getAppAccessToken } from '@/lib/connectors/app-token'
import {
  buildHelixUrl,
  fetchHelix,
  listEnvelopeSchema,
  startDeadline,
  TwitchApiError,
  type HelixRequestOptions,
} from '@/lib/connectors/twitch'
import type { RaidSubscriptionConfig } from '@/lib/eventsub/config'
import { reportError } from '@/lib/report-error'

const SUBSCRIPTIONS_PATH = '/eventsub/subscriptions'
export const RAID_SUBSCRIPTION_TYPE = 'channel.raid'
const RAID_SUBSCRIPTION_VERSION = '1'
// Ten thousand subscriptions at Twitch's 100 a page.
const LIST_MAX_PAGES = 100
// Covers the token, the call and its one retry: sign-in and the daily cron wait on this.
const REQUEST_TIMEOUT_MS = 10_000
const LIVE_STATUSES = ['enabled', 'webhook_callback_verification_pending'] as const
const HTTP_UNAUTHORIZED = 401
const HTTP_NOT_FOUND = 404
const liveStatusSchema = z.enum(LIVE_STATUSES)

const otherTypeSchema = z.object({
  type: z.string().refine((type) => type !== RAID_SUBSCRIPTION_TYPE),
})

const raidSubscriptionSchema = z.object({
  id: z.string(),
  type: z.literal(RAID_SUBSCRIPTION_TYPE),
  status: z.string(),
  condition: z.object({ to_broadcaster_user_id: z.string().optional() }),
  transport: z.object({ callback: z.string().optional() }),
})

const createdSchema = z.object({
  data: z.tuple([z.object({ id: z.string(), status: liveStatusSchema })]),
})

export type RaidSubscription = z.infer<typeof raidSubscriptionSchema>

export interface LiveSubscription {
  readonly id: string
  readonly status: z.infer<typeof liveStatusSchema>
}

export function isLiveStatus(status: string): status is LiveSubscription['status'] {
  return liveStatusSchema.safeParse(status).success
}

function hasStatus(error: unknown, status: number): boolean {
  return error instanceof TwitchApiError && error.status === status
}

async function request(
  params: Record<string, string>,
  options?: HelixRequestOptions,
): Promise<Response> {
  const url = buildHelixUrl(SUBSCRIPTIONS_PATH, params)
  const deadline = startDeadline(REQUEST_TIMEOUT_MS)
  const { signal } = deadline
  try {
    return await fetchHelix(url, await getAppAccessToken({ signal }), options, deadline)
  } catch (error) {
    if (!hasStatus(error, HTTP_UNAUTHORIZED)) throw error
    const accessToken = await getAppAccessToken({ forceRefresh: true, signal })
    return fetchHelix(url, accessToken, options, deadline)
  }
}

/**
 * Every raid subscription this Twitch app holds, in any state and for any
 * callback. Throws rather than return part of the list: a missing entry would
 * read as a missing subscription.
 */
export async function listRaidSubscriptions(): Promise<RaidSubscription[]> {
  const subscriptions: RaidSubscription[] = []
  let cursor: string | undefined
  for (let page = 0; page < LIST_MAX_PAGES; page += 1) {
    const params = { type: RAID_SUBSCRIPTION_TYPE, ...(cursor ? { after: cursor } : {}) }
    const envelope = listEnvelopeSchema.parse(await (await request(params)).json())
    for (const item of envelope.data) {
      if (otherTypeSchema.safeParse(item).success) continue
      const parsed = raidSubscriptionSchema.safeParse(item)
      if (parsed.success) subscriptions.push(parsed.data)
      else reportError(new Error('Twitch raid subscription item failed schema validation'))
    }
    cursor = envelope.pagination?.cursor
    if (!cursor) return subscriptions
  }
  throw new Error('Twitch raid subscription list is longer than the page cap')
}

export async function createRaidSubscription(
  broadcasterId: string,
  { callback, secret }: RaidSubscriptionConfig,
): Promise<LiveSubscription> {
  const body = {
    type: RAID_SUBSCRIPTION_TYPE,
    version: RAID_SUBSCRIPTION_VERSION,
    condition: { to_broadcaster_user_id: broadcasterId },
    transport: { method: 'webhook', callback, secret },
  }
  const response = await request({}, { method: 'POST', body })
  return createdSchema.parse(await response.json()).data[0]
}

export async function deleteSubscription(id: string): Promise<void> {
  try {
    await request({ id }, { method: 'DELETE' })
  } catch (error) {
    if (!hasStatus(error, HTTP_NOT_FOUND)) throw error
  }
}
