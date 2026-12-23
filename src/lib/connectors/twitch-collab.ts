import { z } from 'zod'
import type { PlatformAccountDoc } from '@/db'
import {
  buildHelixUrl,
  buildHelixUrlMulti,
  chunk,
  HELIX_PAGE_SIZE,
  listEnvelopeSchema,
  parseListItems,
  TwitchApiError,
  type HelixSession,
} from '@/lib/connectors/twitch'
import { plainText } from '@/lib/plain-text'

const FOLLOWED_CHANNELS_MAX_PAGES = 20
/** The most `GET /schedule` returns at once; enough for a week of three streams a day. */
const SCHEDULE_PAGE_SIZE = 25
/** A schedule is worth less than the page: one slow answer must not hold it up. */
const SCHEDULE_TIMEOUT_MS = 4_000
const HTTP_NOT_FOUND = 404

// Names, titles, tags and categories are other people's words. They leave here
// as `plainText`, and are still untrusted.

export interface FollowedChannel {
  readonly broadcasterId: string
  readonly login: string
  readonly displayName: string
  readonly followedAtMs: number
}

export interface ChannelProfile {
  readonly login: string
  readonly displayName: string
  readonly language: string
  readonly categoryName: string
  readonly title: string
  readonly tags: readonly string[]
}

export interface StreamPlan {
  readonly startMs: number
  readonly endMs: number
  /** Empty when none is set. */
  readonly categoryName: string
}

const followedChannelSchema = z.object({
  broadcaster_id: z.string(),
  broadcaster_login: z.string(),
  broadcaster_name: z.string(),
  followed_at: z.iso.datetime(),
})

const channelProfileSchema = z.object({
  broadcaster_id: z.string(),
  broadcaster_login: z.string(),
  broadcaster_name: z.string(),
  broadcaster_language: z.string(),
  game_name: z.string(),
  title: z.string(),
  tags: z.array(z.string()).nullish(),
})

const scheduleEnvelopeSchema = z.object({
  data: z.object({
    segments: z.array(z.unknown()).nullish(),
    vacation: z.object({ start_time: z.iso.datetime(), end_time: z.iso.datetime() }).nullish(),
  }),
})

const segmentSchema = z.object({
  start_time: z.iso.datetime(),
  end_time: z.iso.datetime(),
  canceled_until: z.string().nullish(),
  category: z.object({ name: z.string() }).nullish(),
})

/** Every channel you follow, live or not, newest first. Needs `user:read:follows`. */
export async function getFollowedChannels(
  account: PlatformAccountDoc,
  session: HelixSession,
): Promise<FollowedChannel[]> {
  const channels: FollowedChannel[] = []
  let cursor: string | undefined
  for (let page = 0; page < FOLLOWED_CHANNELS_MAX_PAGES; page += 1) {
    const url = buildHelixUrl('/channels/followed', {
      user_id: account.externalId,
      first: String(HELIX_PAGE_SIZE),
      ...(cursor && { after: cursor }),
    })
    const envelope = listEnvelopeSchema.parse(await (await session.request(url)).json())
    const items = parseListItems(
      envelope.data,
      followedChannelSchema,
      account.creatorId,
      'followed channel',
    )
    for (const { data } of items) {
      channels.push({
        broadcasterId: data.broadcaster_id,
        login: data.broadcaster_login,
        displayName: plainText(data.broadcaster_name),
        followedAtMs: Date.parse(data.followed_at),
      })
    }
    cursor = envelope.pagination?.cursor
    if (!cursor) break
  }
  return channels
}

/** What each channel says about itself, live or not. An id Twitch leaves out is absent. */
export async function getChannelProfiles(
  account: PlatformAccountDoc,
  broadcasterIds: readonly string[],
  session: HelixSession,
): Promise<Map<string, ChannelProfile>> {
  const profiles = new Map<string, ChannelProfile>()
  for (const ids of chunk(broadcasterIds, HELIX_PAGE_SIZE)) {
    const url = buildHelixUrlMulti('/channels', 'broadcaster_id', ids)
    const { data } = listEnvelopeSchema.parse(await (await session.request(url)).json())
    for (const item of parseListItems(data, channelProfileSchema, account.creatorId, 'channel')) {
      const channel = item.data
      profiles.set(channel.broadcaster_id, {
        login: channel.broadcaster_login,
        displayName: plainText(channel.broadcaster_name),
        language: channel.broadcaster_language,
        categoryName: plainText(channel.game_name),
        title: plainText(channel.title),
        tags: (channel.tags ?? []).map(plainText).filter((tag) => tag !== ''),
      })
    }
  }
  return profiles
}

/**
 * The next planned streams, without the canceled ones. Null when no schedule is
 * posted; an empty list means there is one with nothing on. Never waits long, nor
 * out a rate limit: a page load makes up to 21 of these calls.
 */
export async function getSchedule(
  account: PlatformAccountDoc,
  broadcasterId: string,
  session: HelixSession,
): Promise<StreamPlan[] | null> {
  const url = buildHelixUrl('/schedule', {
    broadcaster_id: broadcasterId,
    first: String(SCHEDULE_PAGE_SIZE),
  })
  let response: Response
  try {
    response = await session.request(url, {
      retryRateLimit: false,
      timeoutMs: SCHEDULE_TIMEOUT_MS,
    })
  } catch (error) {
    if (error instanceof TwitchApiError && error.status === HTTP_NOT_FOUND) return null
    throw error
  }

  const { segments, vacation } = scheduleEnvelopeSchema.parse(await response.json()).data
  if (!segments || segments.length === 0) return null
  const items = parseListItems(segments, segmentSchema, account.creatorId, 'schedule segment')
  if (items.length === 0) throw new Error('Twitch schedule has no readable stream')

  const awayFrom = vacation ? Date.parse(vacation.start_time) : Infinity
  const awayUntil = vacation ? Date.parse(vacation.end_time) : -Infinity
  return items
    .filter(({ data }) => !data.canceled_until)
    .map(({ data }) => ({
      startMs: Date.parse(data.start_time),
      endMs: Date.parse(data.end_time),
      categoryName: plainText(data.category?.name ?? ''),
    }))
    .filter(({ startMs, endMs }) => endMs <= awayFrom || startMs >= awayUntil)
}
