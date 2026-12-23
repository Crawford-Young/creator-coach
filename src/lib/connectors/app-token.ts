import { z } from 'zod'
import { env } from '@/env'
import { TOKEN_EXPIRY_MARGIN_SEC } from '@/lib/connectors/token-refresh'
import { TwitchApiError } from '@/lib/connectors/twitch'

const TWITCH_TOKEN_URL = 'https://id.twitch.tv/oauth2/token'
const SECONDS_TO_MS = 1000

const appTokenSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number(),
})

interface AppToken {
  readonly value: string
  readonly renewAt: number
}

// In memory only: never stored, never logged.
let cached: AppToken | null = null

/** The app's own Twitch token, for calls made on nobody's behalf. */
export async function getAppAccessToken({
  forceRefresh = false,
  signal,
}: { readonly forceRefresh?: boolean; readonly signal?: AbortSignal } = {}): Promise<string> {
  if (!forceRefresh && cached && Date.now() < cached.renewAt) return cached.value

  const response = await fetch(TWITCH_TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({
      client_id: env.AUTH_TWITCH_ID,
      client_secret: env.AUTH_TWITCH_SECRET,
      grant_type: 'client_credentials',
    }),
    signal,
  })
  if (!response.ok) throw new TwitchApiError(response.status)

  const token = appTokenSchema.parse(await response.json())
  cached = {
    value: token.access_token,
    renewAt: Date.now() + (token.expires_in - TOKEN_EXPIRY_MARGIN_SEC) * SECONDS_TO_MS,
  }
  return cached.value
}
