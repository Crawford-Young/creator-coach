import { reportError } from '@/lib/report-error'
import { z } from 'zod'
import { collections, type ContentItemDoc, type ContentType, type PlatformAccountDoc } from '@/db'
import { requestLimit } from '@/lib/connectors/request-limit'
import { getFreshTwitchToken } from '@/lib/connectors/token-refresh'
import { logger } from '@/lib/logger'
import { env } from '@/env'
import { plainText } from '@/lib/plain-text'
import type { PlatformConnector } from '@/lib/connectors/types'

const TWITCH_PLATFORM = 'twitch'
const TWITCH_VALIDATE_URL = 'https://id.twitch.tv/oauth2/validate'
const TWITCH_HELIX_BASE = 'https://api.twitch.tv/helix'
export const HELIX_PAGE_SIZE = 100
const RATE_LIMIT_RESET_HEADER = 'Ratelimit-Reset'
const HTTP_UNAUTHORIZED = 401
const HTTP_NOT_FOUND = 404
const HTTP_TOO_MANY_REQUESTS = 429
const SECONDS_TO_MS = 1000
const RECENT_CLIPS_WINDOW_MS = 30 * 24 * 60 * 60 * SECONDS_TO_MS
// Twice the roughly 1000 clips Twitch is said to page through; bounds the cron if it goes on.
const MAX_CLIP_PAGES = 20
// Twitch lists at most a user's first 2,000 follows.
const FOLLOWED_MAX_PAGES = 20
// Streams come sorted by viewers, so a small channel's peers in a huge category
// sit thousands of rows deep. This bounds the walk; what lies past it is missed.
const CATEGORY_MAX_PAGES = 10
const LIVE_STREAM_TYPE = 'live'

export class TwitchValidationError extends Error {
  constructor(creatorId: string) {
    super(`Twitch token validation failed for creator ${creatorId}`)
    this.name = 'TwitchValidationError'
  }
}

export class TwitchRateLimitError extends Error {
  constructor() {
    super('Twitch API rate limit exceeded after one retry')
    this.name = 'TwitchRateLimitError'
  }
}

export class TwitchApiError extends Error {
  readonly status: number

  constructor(status: number) {
    super(`Twitch API request failed with status ${status}`)
    this.name = 'TwitchApiError'
    this.status = status
  }
}

// Test-only hook: the rate-limit backoff sleep is injectable so tests never
// perform a real wall-clock wait.
let sleepImpl: (ms: number) => Promise<void> = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms))

export function __setSleepForTesting(fn: (ms: number) => Promise<void>): void {
  sleepImpl = fn
}

const followersResponseSchema = z.object({
  total: z.number(),
})

const subscriptionsResponseSchema = z.object({
  total: z.number(),
  points: z.number(),
})

const streamItemSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  user_login: z.string(),
  user_name: z.string(),
  game_id: z.string(),
  game_name: z.string(),
  type: z.string(),
  title: z.string(),
  tags: z.array(z.string()).nullish(),
  viewer_count: z.number(),
  // The string check comes first: coercion turns null into 1970.
  started_at: z.string().pipe(z.coerce.date()),
  language: z.string(),
})

const contentLabelsItemSchema = z.object({
  broadcaster_id: z.string(),
  content_classification_labels: z.array(z.string()),
})

const videoItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  url: z.string(),
  thumbnail_url: z.string(),
  view_count: z.number(),
  published_at: z.string(),
})

const clipItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  url: z.string(),
  thumbnail_url: z.string(),
  view_count: z.number(),
  created_at: z.string(),
})

export const listEnvelopeSchema = z.object({
  data: z.array(z.unknown()),
  pagination: z.object({ cursor: z.string().optional() }).optional(),
})

export function buildHelixUrl(path: string, params: Record<string, string>): string {
  const search = new URLSearchParams(params)
  return `${TWITCH_HELIX_BASE}${path}?${search.toString()}`
}

export function buildHelixUrlMulti(path: string, key: string, values: readonly string[]): string {
  const search = new URLSearchParams()
  for (const value of values) search.append(key, value)
  return `${TWITCH_HELIX_BASE}${path}?${search.toString()}`
}

/**
 * Splits an array into HELIX_PAGE_SIZE-sized groups — Twitch caps repeated
 * `id=` params at 100 per call on the Videos/Clips id-batch endpoints (the
 * same cap used for pagination's `first`), so a batch over that size must
 * be split into multiple requests, never sent as one oversized call.
 */
export function chunk<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size))
  }
  return chunks
}

function rateLimitWaitMs(response: Response): number {
  const resetHeader = response.headers.get(RATE_LIMIT_RESET_HEADER)
  const resetEpochSec = resetHeader ? Number(resetHeader) : 0
  return Math.max(0, resetEpochSec * SECONDS_TO_MS - Date.now())
}

export interface HelixRequestOptions {
  readonly method?: 'GET' | 'POST' | 'DELETE'
  /**
   * Reads wait out a 429 once. The raid endpoints must not: their limit is 10
   * requests per 10 minutes, so waiting would hang the click and a blind second
   * request would spend another of the ten.
   */
  readonly retryRateLimit?: boolean
  /** Sent as JSON. */
  readonly body?: unknown
  /** Bounds this request alone, from when it is sent; the session's own limit still holds. */
  readonly timeoutMs?: number
}

interface Deadline {
  readonly signal: AbortSignal
  /** Epoch ms. */
  readonly at: number
}

/** One time limit to share between the calls that make up a request. */
export function startDeadline(timeoutMs: number): Deadline {
  return { signal: AbortSignal.timeout(timeoutMs), at: Date.now() + timeoutMs }
}

export async function fetchHelix(
  url: string,
  accessToken: string,
  { method = 'GET', retryRateLimit = true, body, timeoutMs }: HelixRequestOptions = {},
  deadline?: Deadline,
): Promise<Response> {
  const limit =
    timeoutMs === undefined
      ? deadline?.signal
      : AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(deadline ? [deadline.signal] : [])])
  const doFetch = (): Promise<Response> =>
    fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Client-Id': env.AUTH_TWITCH_ID,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      // Made per try: a wait for the rate limit must not use it up.
      signal: limit ?? requestLimit(),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })

  let response = await doFetch()
  if (response.status === HTTP_TOO_MANY_REQUESTS && retryRateLimit) {
    const waitMs = rateLimitWaitMs(response)
    if (deadline && Date.now() + waitMs >= deadline.at) throw new TwitchRateLimitError()
    await sleepImpl(waitMs)
    response = await doFetch()
    if (response.status === HTTP_TOO_MANY_REQUESTS) {
      throw new TwitchRateLimitError()
    }
  }
  if (!response.ok) {
    throw new TwitchApiError(response.status)
  }
  return response
}

async function fetchHelixJson(url: string, accessToken: string): Promise<unknown> {
  const response = await fetchHelix(url, accessToken)
  return response.json()
}

/** A failure of the token check, so its status is never read as the answer of a Helix endpoint. */
export class TwitchValidateEndpointError extends TwitchApiError {}

/** Only a 401 speaks about the token; any other failure is Twitch's, and thrown as such. */
async function isTokenValid(accessToken: string, signal?: AbortSignal): Promise<boolean> {
  const response = await fetch(TWITCH_VALIDATE_URL, {
    headers: { Authorization: `OAuth ${accessToken}` },
    signal: signal ?? requestLimit(),
  })
  if (response.status === HTTP_UNAUTHORIZED) return false
  if (response.status === HTTP_TOO_MANY_REQUESTS) throw new TwitchRateLimitError()
  if (!response.ok) throw new TwitchValidateEndpointError(response.status)
  return true
}

interface TokenLease {
  readonly accessToken: string
  /** The one forced refresh a 401 allows is already spent. */
  readonly refreshForced: boolean
}

/**
 * Refreshes from the stored row, not from `account`: that is a snapshot, and
 * an earlier refresh may have rotated the refresh token since it was read.
 */
async function forceRefreshToken(account: PlatformAccountDoc): Promise<string> {
  const stored = await collections().platformAccounts.findOne({ _id: account._id })
  const refreshed = await getFreshTwitchToken(stored ?? account, { forceRefresh: true })
  return refreshed.accessToken
}

/**
 * Every connector entry point calls this first: decrypt-check-refresh
 * (T6's getFreshTwitchToken), then validate — Twitch requires validation at
 * the start of every run. A 401 forces one refresh + retry; a second 401 is
 * a hard failure, not a silent skip.
 */
async function leaseToken(account: PlatformAccountDoc, signal?: AbortSignal): Promise<TokenLease> {
  const fresh = await getFreshTwitchToken(account)
  if (await isTokenValid(fresh.accessToken, signal)) {
    return { accessToken: fresh.accessToken, refreshForced: false }
  }
  const accessToken = await forceRefreshToken(account)
  if (await isTokenValid(accessToken, signal)) {
    return { accessToken, refreshForced: true }
  }
  throw new TwitchValidationError(account.creatorId)
}

async function ensureValidToken(account: PlatformAccountDoc): Promise<string> {
  return (await leaseToken(account)).accessToken
}

/**
 * One token for a group of Helix calls. `account` is a snapshot of the stored
 * row, so two calls that each refreshed from it would both spend the same
 * refresh token; and parallel calls would race to do so. A session leases the
 * token once, and a Helix 401 forces one refresh that every call shares.
 */
export interface HelixSession {
  readonly request: (url: string, options?: HelixRequestOptions) => Promise<Response>
}

export interface HelixSessionOptions {
  /**
   * Bounds the whole session: past it, requests abort and a 429 is not waited
   * out. A token refresh keeps to its own limit instead (token-refresh.ts),
   * because aborting one early could lose the rotated refresh token, but nothing
   * is sent after it.
   */
  readonly timeoutMs?: number
}

export function createHelixSession(
  account: PlatformAccountDoc,
  { timeoutMs }: HelixSessionOptions = {},
): HelixSession {
  const deadline = timeoutMs === undefined ? undefined : startDeadline(timeoutMs)
  let lease: Promise<TokenLease> | undefined

  async function forceRefresh(): Promise<TokenLease> {
    return { accessToken: await forceRefreshToken(account), refreshForced: true }
  }

  return {
    request: async (url, options) => {
      lease ??= leaseToken(account, deadline?.signal)
      const used = lease
      const { accessToken, refreshForced } = await used
      try {
        return await fetchHelix(url, accessToken, options, deadline)
      } catch (error) {
        const expired = error instanceof TwitchApiError && error.status === HTTP_UNAUTHORIZED
        if (!expired || refreshForced) throw error
        // A parallel call that hit the same 401 may have replaced the lease already.
        if (lease === used) lease = forceRefresh()
        return fetchHelix(url, (await lease).accessToken, options, deadline)
      }
    },
  }
}

interface ParsedListItem<T> {
  raw: unknown
  data: T
}

/**
 * Validates each item in a Twitch list response independently. A malformed
 * item is reported (reportError) and skipped — it never aborts the whole run.
 */
export function parseListItems<T>(
  rawItems: unknown[],
  schema: z.ZodType<T>,
  creatorId: string,
  itemKind: string,
): ParsedListItem<T>[] {
  const items: ParsedListItem<T>[] = []
  for (const raw of rawItems) {
    const parsed = schema.safeParse(raw)
    if (parsed.success) {
      items.push({ raw, data: parsed.data })
    } else {
      logger.warn({ creatorId, itemKind }, 'twitch: skipping malformed list item')
      reportError(new Error(`Twitch ${itemKind} item failed schema validation`))
    }
  }
  return items
}

interface ContentItemInput {
  externalId: string
  type: ContentType
  title: string
  url: string
  thumbnailUrl: string
  publishedAt: Date
  raw: unknown
}

async function upsertContentItems(
  account: PlatformAccountDoc,
  inputs: readonly ContentItemInput[],
  now: Date,
): Promise<void> {
  // The driver rejects an empty batch.
  if (inputs.length === 0) return
  const { contentItems } = collections()
  await contentItems.bulkWrite(
    inputs.map((input) => ({
      updateOne: {
        filter: { platform: TWITCH_PLATFORM, externalId: input.externalId },
        update: {
          $set: {
            title: input.title,
            url: input.url,
            thumbnailUrl: input.thumbnailUrl,
            raw: input.raw,
            lastSyncAt: now,
          },
          $setOnInsert: {
            creatorId: account.creatorId,
            platform: TWITCH_PLATFORM,
            type: input.type,
            publishedAt: input.publishedAt,
            firstSeenAt: now,
          },
        },
        upsert: true,
      },
    })),
    { ordered: false },
  )
}

async function fetchAllVideos(
  account: PlatformAccountDoc,
  accessToken: string,
): Promise<ParsedListItem<z.infer<typeof videoItemSchema>>[]> {
  const items: ParsedListItem<z.infer<typeof videoItemSchema>>[] = []
  let cursor: string | undefined
  do {
    const params: Record<string, string> = {
      user_id: account.externalId,
      type: 'archive',
      first: String(HELIX_PAGE_SIZE),
    }
    if (cursor) params.after = cursor
    const url = buildHelixUrl('/videos', params)
    const json = await fetchHelixJson(url, accessToken)
    const envelope = listEnvelopeSchema.parse(json)
    items.push(...parseListItems(envelope.data, videoItemSchema, account.creatorId, 'video'))
    cursor = envelope.pagination?.cursor
  } while (cursor)
  return items
}

type ClipListItem = ParsedListItem<z.infer<typeof clipItemSchema>>

async function fetchClips(
  account: PlatformAccountDoc,
  accessToken: string,
  window: Readonly<Record<string, string>>,
): Promise<ClipListItem[]> {
  const items: ClipListItem[] = []
  let cursor: string | undefined
  for (let page = 0; page < MAX_CLIP_PAGES; page += 1) {
    const params: Record<string, string> = {
      broadcaster_id: account.externalId,
      first: String(HELIX_PAGE_SIZE),
      ...window,
    }
    if (cursor) params.after = cursor
    const url = buildHelixUrl('/clips', params)
    const envelope = listEnvelopeSchema.parse(await fetchHelixJson(url, accessToken))
    items.push(...parseListItems(envelope.data, clipItemSchema, account.creatorId, 'clip'))
    cursor = envelope.pagination?.cursor
    if (!cursor) return items
  }
  logger.warn({ creatorId: account.creatorId, clips: items.length }, 'fetchClips: stopped early')
  return items
}

/**
 * Two reads, because Twitch lists clips by views and stops early: all-time
 * finds the popular ones, the recent window finds new ones with few views.
 * The window names both ends: `started_at` alone covers one week. One read
 * can fail without losing the other's clips, so its error is returned.
 */
async function fetchAllClips(
  account: PlatformAccountDoc,
  accessToken: string,
  now: Date,
): Promise<{ readonly clips: readonly ClipListItem[]; readonly errors: readonly unknown[] }> {
  const recentWindow = {
    started_at: new Date(now.getTime() - RECENT_CLIPS_WINDOW_MS).toISOString(),
    ended_at: now.toISOString(),
  }
  const clips = new Map<string, ClipListItem>()
  const errors: unknown[] = []
  for (const window of [{}, recentWindow]) {
    try {
      for (const clip of await fetchClips(account, accessToken, window)) {
        clips.set(clip.data.id, clip)
      }
    } catch (error) {
      // Only one error can be thrown later, and none if storing the clips fails too.
      logger.warn({ creatorId: account.creatorId, err: error }, 'fetchAllClips: a read failed')
      errors.push(error)
    }
  }
  return { clips: [...clips.values()], errors }
}

async function syncChannel(account: PlatformAccountDoc): Promise<void> {
  const accessToken = await ensureValidToken(account)

  const followersUrl = buildHelixUrl('/channels/followers', {
    broadcaster_id: account.externalId,
    first: '1',
  })
  const followers = followersResponseSchema.parse(await fetchHelixJson(followersUrl, accessToken))

  const subsUrl = buildHelixUrl('/subscriptions', {
    broadcaster_id: account.externalId,
    first: '1',
  })
  const subs = subscriptionsResponseSchema.parse(await fetchHelixJson(subsUrl, accessToken))

  const { metricSnapshots } = collections()
  await metricSnapshots.insertOne({
    capturedAt: new Date(),
    meta: { creatorId: account.creatorId, platform: TWITCH_PLATFORM, scope: 'channel' },
    metrics: {
      followers: followers.total,
      subscribers: subs.total,
      subPoints: subs.points,
    },
  })
}

async function syncContent(account: PlatformAccountDoc): Promise<void> {
  const accessToken = await ensureValidToken(account)
  const now = new Date()

  const videos = await fetchAllVideos(account, accessToken)
  await upsertContentItems(
    account,
    videos.map(({ data, raw }) => ({
      externalId: data.id,
      type: 'vod',
      title: data.title,
      url: data.url,
      thumbnailUrl: data.thumbnail_url,
      publishedAt: new Date(data.published_at),
      raw,
    })),
    now,
  )

  const { clips, errors } = await fetchAllClips(account, accessToken, now)
  await upsertContentItems(
    account,
    clips.map(({ data, raw }) => ({
      externalId: data.id,
      type: 'clip',
      title: data.title,
      url: data.url,
      thumbnailUrl: data.thumbnail_url,
      publishedAt: new Date(data.created_at),
      raw,
    })),
    now,
  )
  if (errors.length > 0) throw errors[0]
}

/**
 * Fetches current view_count for a batch of externalIds against a Twitch
 * id-batch endpoint (Videos or Clips), chunked to HELIX_PAGE_SIZE ids per
 * request, and merges results into the shared viewCounts map. Twitch skips
 * ids it no longer has but answers 404 when it has none of them, as when
 * every stored stream has expired, so a 404 means "no counts", not a failure.
 */
async function fetchViewCounts<T extends { id: string; view_count: number }>(
  account: PlatformAccountDoc,
  accessToken: string,
  path: string,
  schema: z.ZodType<T>,
  itemKind: string,
  externalIds: string[],
  viewCounts: Map<string, number>,
): Promise<void> {
  for (const idsChunk of chunk(externalIds, HELIX_PAGE_SIZE)) {
    const url = buildHelixUrlMulti(path, 'id', idsChunk)
    const body = await fetchHelixJson(url, accessToken).catch((error: unknown) => {
      if (error instanceof TwitchApiError && error.status === HTTP_NOT_FOUND) {
        logger.warn({ creatorId: account.creatorId, path }, 'fetchViewCounts: not found')
        return { data: [] }
      }
      throw error
    })
    const envelope = listEnvelopeSchema.parse(body)
    for (const parsed of parseListItems(envelope.data, schema, account.creatorId, itemKind)) {
      viewCounts.set(parsed.data.id, parsed.data.view_count)
    }
  }
}

async function syncMetrics(account: PlatformAccountDoc, items: ContentItemDoc[]): Promise<void> {
  const accessToken = await ensureValidToken(account)
  const vodItems = items.filter((item) => item.type === 'vod')
  const clipItems = items.filter((item) => item.type === 'clip')

  const viewCounts = new Map<string, number>()

  if (vodItems.length > 0) {
    await fetchViewCounts(
      account,
      accessToken,
      '/videos',
      videoItemSchema,
      'video',
      vodItems.map((item) => item.externalId),
      viewCounts,
    )
  }

  if (clipItems.length > 0) {
    await fetchViewCounts(
      account,
      accessToken,
      '/clips',
      clipItemSchema,
      'clip',
      clipItems.map((item) => item.externalId),
      viewCounts,
    )
  }

  const { metricSnapshots } = collections()
  const now = new Date()
  for (const item of [...vodItems, ...clipItems]) {
    const viewCount = viewCounts.get(item.externalId)
    if (viewCount === undefined) continue
    await metricSnapshots.insertOne({
      capturedAt: now,
      meta: {
        creatorId: account.creatorId,
        platform: TWITCH_PLATFORM,
        scope: 'item',
        itemExternalId: item.externalId,
      },
      metrics: { views: viewCount },
    })
  }
}

export const twitchConnector: PlatformConnector = {
  syncChannel,
  syncContent,
  syncMetrics,
}

/** The creator's own live stream, as far as ranking a raid needs it. */
export interface OwnStream {
  readonly viewerCount: number
  /** Empty when the stream has no category set. */
  readonly gameId: string
  readonly language: string
}

/** One live channel. Every string is the broadcaster's own text: untrusted. */
export interface LiveStream {
  readonly streamId: string
  readonly broadcasterId: string
  readonly login: string
  readonly displayName: string
  readonly gameId: string
  readonly categoryName: string
  readonly title: string
  readonly tags: readonly string[]
  readonly viewers: number
  readonly startedAt: Date
  readonly language: string
}

export interface CategoryFilter {
  readonly gameId: string
  readonly language: string
  /** Stop paging once a page reaches channels smaller than this. */
  readonly minViewers: number
}

interface StreamPage {
  readonly streams: readonly LiveStream[]
  readonly cursor: string | undefined
}

function toLiveStream(item: z.infer<typeof streamItemSchema>): LiveStream {
  return {
    streamId: item.id,
    broadcasterId: item.user_id,
    login: item.user_login,
    displayName: plainText(item.user_name),
    gameId: item.game_id,
    categoryName: plainText(item.game_name),
    title: plainText(item.title),
    tags: (item.tags ?? []).map(plainText).filter((tag) => tag !== ''),
    viewers: item.viewer_count,
    startedAt: item.started_at,
    language: item.language,
  }
}

async function fetchStreamPage(
  account: PlatformAccountDoc,
  session: HelixSession,
  url: string,
): Promise<StreamPage> {
  const envelope = listEnvelopeSchema.parse(await (await session.request(url)).json())
  const items = parseListItems(envelope.data, streamItemSchema, account.creatorId, 'stream')
  return {
    streams: items
      .filter((item) => item.data.type === LIVE_STREAM_TYPE)
      .map((item) => toLiveStream(item.data)),
    cursor: envelope.pagination?.cursor,
  }
}

/** Walks a cursor until it ends, `maxPages` is reached, or `isDone` says so. */
async function fetchStreamPages(
  account: PlatformAccountDoc,
  session: HelixSession,
  path: string,
  params: Readonly<Record<string, string>>,
  maxPages: number,
  isDone: (page: readonly LiveStream[]) => boolean,
): Promise<LiveStream[]> {
  const streams: LiveStream[] = []
  let cursor: string | undefined
  for (let page = 0; page < maxPages; page += 1) {
    const url = buildHelixUrl(path, {
      ...params,
      first: String(HELIX_PAGE_SIZE),
      ...(cursor && { after: cursor }),
    })
    const result = await fetchStreamPage(account, session, url)
    streams.push(...result.streams)
    cursor = result.cursor
    if (!cursor || isDone(result.streams)) break
  }
  return streams
}

/** The account's own live stream, or null while offline. Reads only. */
export async function getOwnStream(
  account: PlatformAccountDoc,
  session: HelixSession = createHelixSession(account),
): Promise<OwnStream | null> {
  const url = buildHelixUrl('/streams', { user_id: account.externalId })
  const { streams } = await fetchStreamPage(account, session, url)
  const [stream] = streams
  if (!stream) return null
  return { viewerCount: stream.viewers, gameId: stream.gameId, language: stream.language }
}

async function recordViewers(account: PlatformAccountDoc, stream: OwnStream): Promise<void> {
  await collections().metricSnapshots.insertOne({
    capturedAt: new Date(),
    meta: { creatorId: account.creatorId, platform: TWITCH_PLATFORM, scope: 'channel' },
    metrics: { ccv: stream.viewerCount },
  })
}

/**
 * `getOwnStream`, plus the `ccv` snapshot a live channel leaves behind. A
 * snapshot that cannot be written is reported, and the read still counts.
 */
export async function recordOwnStream(
  account: PlatformAccountDoc,
  session?: HelixSession,
): Promise<OwnStream | null> {
  const stream = await getOwnStream(account, session)
  if (stream) {
    try {
      await recordViewers(account, stream)
    } catch (error) {
      reportError(error)
    }
  }
  return stream
}

/** The cron's check: a failed write rejects, so the run counts the account as failed. */
export async function checkLive(account: PlatformAccountDoc): Promise<void> {
  const stream = await getOwnStream(account)
  if (stream) await recordViewers(account, stream)
}

/** Every followed channel that is live now. Needs `user:read:follows`. */
export async function getFollowedStreams(
  account: PlatformAccountDoc,
  session: HelixSession = createHelixSession(account),
): Promise<LiveStream[]> {
  const params = { user_id: account.externalId }
  return fetchStreamPages(
    account,
    session,
    '/streams/followed',
    params,
    FOLLOWED_MAX_PAGES,
    () => false,
  )
}

/** Live channels in one category and language, largest first, bounded in pages. */
export async function getCategoryStreams(
  account: PlatformAccountDoc,
  filter: CategoryFilter,
  session: HelixSession = createHelixSession(account),
): Promise<LiveStream[]> {
  const params = { game_id: filter.gameId, language: filter.language, type: LIVE_STREAM_TYPE }
  return fetchStreamPages(account, session, '/streams', params, CATEGORY_MAX_PAGES, (page) =>
    page.some((stream) => stream.viewers < filter.minViewers),
  )
}

/** Which of these broadcasters are live now, with their stream. */
export async function getStreamsByUserIds(
  account: PlatformAccountDoc,
  userIds: readonly string[],
  session: HelixSession = createHelixSession(account),
): Promise<LiveStream[]> {
  const streams: LiveStream[] = []
  for (const ids of chunk(userIds, HELIX_PAGE_SIZE)) {
    // Without `first`, a list endpoint returns a short default page.
    const url = `${buildHelixUrlMulti('/streams', 'user_id', ids)}&first=${HELIX_PAGE_SIZE}`
    streams.push(...(await fetchStreamPage(account, session, url)).streams)
  }
  return streams
}

/** Twitch's content classification labels, by broadcaster id. */
export async function getContentLabels(
  account: PlatformAccountDoc,
  broadcasterIds: readonly string[],
  session: HelixSession = createHelixSession(account),
): Promise<ReadonlyMap<string, readonly string[]>> {
  const labels = new Map<string, readonly string[]>()
  for (const ids of chunk(broadcasterIds, HELIX_PAGE_SIZE)) {
    const url = buildHelixUrlMulti('/channels', 'broadcaster_id', ids)
    const envelope = listEnvelopeSchema.parse(await (await session.request(url)).json())
    for (const { data } of parseListItems(
      envelope.data,
      contentLabelsItemSchema,
      account.creatorId,
      'channel',
    )) {
      labels.set(data.broadcaster_id, data.content_classification_labels)
    }
  }
  return labels
}

/**
 * Asks Twitch to raid `toBroadcasterId`. Resolving means QUEUED, not raided:
 * the raid fires after Twitch's countdown, and only the Channel Raid EventSub
 * event says that it did (#42). Needs `channel:manage:raids`. The body is not
 * read: a 2xx is the whole answer, and rejecting over a malformed body would
 * report a queued raid as failed.
 */
export async function queueRaid(
  account: PlatformAccountDoc,
  toBroadcasterId: string,
  session: HelixSession = createHelixSession(account),
): Promise<void> {
  const url = buildHelixUrl('/raids', {
    from_broadcaster_id: account.externalId,
    to_broadcaster_id: toBroadcasterId,
  })
  await session.request(url, { method: 'POST', retryRateLimit: false })
}

/** Cancels the account's queued raid, whichever channel it targets. */
export async function cancelPendingRaid(
  account: PlatformAccountDoc,
  session: HelixSession = createHelixSession(account),
): Promise<void> {
  const url = buildHelixUrl('/raids', { broadcaster_id: account.externalId })
  await session.request(url, { method: 'DELETE', retryRateLimit: false })
}
