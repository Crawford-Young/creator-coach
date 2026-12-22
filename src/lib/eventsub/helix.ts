import { z } from 'zod'
import { getAppAccessToken } from '@/lib/connectors/app-token'
import {
  buildHelixUrl,
  fetchHelix,
  listEnvelopeSchema,
  TwitchApiError,
  type HelixRequestOptions,
} from '@/lib/connectors/twitch'
import type { RaidSubscriptionConfig } from '@/lib/eventsub/config'
import { reportError } from '@/lib/report-error'

const SUBSCRIPTIONS_PATH = '/eventsub/subscriptions'
export const RAID_SUBSCRIPTION_TYPE = 'channel.raid'
const RAID_SUBSCRIPTION_VERSION = '1'
const HTTP_UNAUTHORIZED = 401
const HTTP_NOT_FOUND = 404
const HTTP_CONFLICT = 409

const raidSubscriptionSchema = z.object({
  id: z.string(),
  status: z.string(),
  condition: z.object({ to_broadcaster_user_id: z.string().optional() }),
  transport: z.object({ callback: z.string().optional() }),
})

const createdSchema = z.object({ data: z.tuple([z.object({ id: z.string() })]) })

export type RaidSubscription = z.infer<typeof raidSubscriptionSchema>

function hasStatus(error: unknown, status: number): boolean {
  return error instanceof TwitchApiError && error.status === status
}

async function request(
  params: Record<string, string>,
  options?: HelixRequestOptions,
): Promise<Response> {
  const url = buildHelixUrl(SUBSCRIPTIONS_PATH, params)
  try {
    return await fetchHelix(url, await getAppAccessToken(), options)
  } catch (error) {
    if (!hasStatus(error, HTTP_UNAUTHORIZED)) throw error
    return fetchHelix(url, await getAppAccessToken({ forceRefresh: true }), options)
  }
}

/** Every raid subscription this Twitch app holds, in any state and for any callback. */
export async function listRaidSubscriptions(): Promise<RaidSubscription[]> {
  const subscriptions: RaidSubscription[] = []
  let cursor: string | undefined
  do {
    const params = { type: RAID_SUBSCRIPTION_TYPE, ...(cursor ? { after: cursor } : {}) }
    const page = listEnvelopeSchema.parse(await (await request(params)).json())
    for (const item of page.data) {
      const parsed = raidSubscriptionSchema.safeParse(item)
      if (parsed.success) subscriptions.push(parsed.data)
      else reportError(new Error('Twitch raid subscription item failed schema validation'))
    }
    cursor = page.pagination?.cursor
  } while (cursor)
  return subscriptions
}

/** The new subscription's id, or null when Twitch says there already is one. */
export async function createRaidSubscription(
  broadcasterId: string,
  { callback, secret }: RaidSubscriptionConfig,
): Promise<string | null> {
  const body = {
    type: RAID_SUBSCRIPTION_TYPE,
    version: RAID_SUBSCRIPTION_VERSION,
    condition: { to_broadcaster_user_id: broadcasterId },
    transport: { method: 'webhook', callback, secret },
  }
  try {
    const response = await request({}, { method: 'POST', body })
    return createdSchema.parse(await response.json()).data[0].id
  } catch (error) {
    if (hasStatus(error, HTTP_CONFLICT)) return null
    throw error
  }
}

export async function deleteSubscription(id: string): Promise<void> {
  try {
    await request({ id }, { method: 'DELETE' })
  } catch (error) {
    if (!hasStatus(error, HTTP_NOT_FOUND)) throw error
  }
}
