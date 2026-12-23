import { vi } from 'vitest'
import { ObjectId } from 'mongodb'
import { collections, type PlatformAccountDoc } from '@/db'
import { encryptToken } from '@/lib/token-crypto'

// A stubbed Helix for the raid suites. Matching is by method + path + a query
// subset, so a test names only the parameters it cares about. Any request with
// no route rejects: nothing here can reach the network.

const HELIX_PREFIX = 'https://api.twitch.tv/helix'
const VALIDATE_URL = 'https://id.twitch.tv/oauth2/validate'
const REFRESH_URL = 'https://id.twitch.tv/oauth2/token'
const HTTP_OK = 200
const HTTP_UNAUTHORIZED = 401
const HOUR_MS = 3_600_000

export interface HelixCall {
  readonly method: string
  readonly path: string
  readonly query: URLSearchParams
  readonly authorization: string | null
  readonly signal: AbortSignal | null
  /** The JSON request body, or null. */
  readonly body: unknown
}

interface HelixAnswer {
  readonly status?: number
  readonly body?: unknown
  readonly headers?: Readonly<Record<string, string>>
}

export type HelixReply = HelixAnswer | Error

export type HelixHandler = (call: HelixCall) => HelixReply | Promise<HelixReply>

export interface HelixStub {
  readonly calls: HelixCall[]
  /** Calls to one route, e.g. `callsTo('POST /raids')`. */
  readonly callsTo: (route: string) => HelixCall[]
  /** Registers (or replaces) the handler for a `METHOD /path` route. */
  readonly on: (route: string, handler: HelixHandler) => void
  /** Token strings `/validate` rejects with 401. */
  readonly invalidTokens: Set<string>
  /** Makes `/validate` answer every token with this status. */
  readonly failValidation: (status: number) => void
  /** The abort signal each `/validate` call carried, in order. */
  readonly validationSignals: (AbortSignal | null)[]
  readonly refreshes: () => number
  /** Makes a token refresh answer with this status, or hang until its signal aborts. */
  readonly failRefresh: (how: number | 'hang') => void
  /** The refresh token each refresh sent, in order. */
  readonly refreshTokensSent: string[]
}

// The app token is cached across tests, so its numbers must not restart with each stub.
let appTokenCount = 0

function hangUntilAborted(signal: AbortSignal | null | undefined): Promise<never> {
  return new Promise((_resolve, reject) =>
    signal?.addEventListener('abort', () => reject(signal.reason)),
  )
}

const REFRESH_TIMEOUT_MS = 10_000

/** The ways a refresh fails without saying anything about the sign-in. */
export const UNDECIDED_REFRESHES = ['hang', 429, 503] as const

/** Ends a hung refresh at once. Restored by `vi.restoreAllMocks()`. */
export function shortenRefreshTimeout(): void {
  const timeout = AbortSignal.timeout.bind(AbortSignal)
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) =>
    timeout(ms === REFRESH_TIMEOUT_MS ? 1 : ms),
  )
}

export function stubHelix(): HelixStub {
  const handlers = new Map<string, HelixHandler>()
  const calls: HelixCall[] = []
  const invalidTokens = new Set<string>()
  const refreshTokensSent: string[] = []
  const validationSignals: (AbortSignal | null)[] = []
  let validationStatus: number | undefined
  let refreshCount = 0
  let refreshFailure: number | 'hang' | undefined

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit): Promise<Response> => {
      const authorization = new Headers(init?.headers).get('Authorization')
      if (input === VALIDATE_URL) {
        validationSignals.push(init?.signal ?? null)
        const token = authorization?.replace('OAuth ', '') ?? ''
        const status = invalidTokens.has(token) ? HTTP_UNAUTHORIZED : HTTP_OK
        return Response.json({}, { status: validationStatus ?? status })
      }
      if (input === REFRESH_URL) {
        if (String(init?.body).includes('grant_type=client_credentials')) {
          appTokenCount += 1
          return Response.json({ access_token: `app-${appTokenCount}`, expires_in: 5_000_000 })
        }
        refreshCount += 1
        refreshTokensSent.push(new URLSearchParams(String(init?.body)).get('refresh_token') ?? '')
        if (refreshFailure === 'hang') return hangUntilAborted(init?.signal)
        if (refreshFailure !== undefined) return Response.json({}, { status: refreshFailure })
        return Response.json({
          access_token: `refreshed-${refreshCount}`,
          refresh_token: `next-refresh-${refreshCount}`,
          expires_in: 14_400,
        })
      }
      if (!input.startsWith(HELIX_PREFIX)) throw new Error(`unexpected fetch: ${input}`)

      const url = new URL(input)
      const call: HelixCall = {
        method: init?.method ?? 'GET',
        path: url.pathname.replace('/helix', ''),
        query: url.searchParams,
        authorization,
        signal: init?.signal ?? null,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      }
      calls.push(call)
      const handler = handlers.get(`${call.method} ${call.path}`)
      if (handler === undefined) throw new Error(`no stub for ${call.method} ${call.path}`)
      const reply = await handler(call)
      if (reply instanceof Error) throw reply
      const answer = { status: reply.status ?? HTTP_OK, headers: { ...reply.headers } }
      return reply.body === undefined
        ? new Response(null, answer)
        : Response.json(reply.body, answer)
    }),
  )

  return {
    calls,
    callsTo: (route) => calls.filter((call) => `${call.method} ${call.path}` === route),
    on: (route, handler) => void handlers.set(route, handler),
    invalidTokens,
    failValidation: (status) => void (validationStatus = status),
    validationSignals,
    refreshes: () => refreshCount,
    failRefresh: (how) => void (refreshFailure = how),
    refreshTokensSent,
  }
}

/** One item of a Helix stream list, in the provider's own field names. */
export function helixStream(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: '9001',
    user_id: '501',
    user_login: 'friendly',
    user_name: 'Friendly',
    game_id: '32399',
    game_name: 'Counter-Strike',
    type: 'live',
    title: 'ranked with chat',
    viewer_count: 20,
    started_at: '2026-12-22T18:00:00Z',
    language: 'en',
    thumbnail_url: 'https://static-cdn.jtvnw.net/x-{width}x{height}.jpg',
    tags: ['English'],
    ...overrides,
  }
}

export const ALL_RAID_SCOPES = ['openid', 'user:read:follows', 'channel:manage:raids']

let nextBroadcasterId = 700_000

/** Inserts a Twitch account with a fresh creator id and a numeric broadcaster id. */
export async function seedTwitchAccount(
  overrides: Partial<PlatformAccountDoc> = {},
): Promise<PlatformAccountDoc> {
  nextBroadcasterId += 1
  const doc: PlatformAccountDoc = {
    _id: new ObjectId(),
    creatorId: new ObjectId().toHexString(),
    platform: 'twitch',
    externalId: String(nextBroadcasterId),
    handle: 'Me',
    accessToken: encryptToken('stored-token'),
    refreshToken: encryptToken('stored-refresh'),
    tokenExpiresAt: new Date(Date.now() + HOUR_MS),
    scopes: ALL_RAID_SCOPES,
    status: 'active',
    linkedAt: new Date(),
    ...overrides,
  }
  await collections().platformAccounts.insertOne(doc)
  return doc
}
