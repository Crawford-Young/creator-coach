import { env } from '@/env'

const CALLBACK_PATH = '/api/eventsub/twitch'
const LOCAL_HOST = /^(?:(?:.+\.)?localhost|127\.0\.0\.1|\[::1\])$/
const VERCEL_PRODUCTION = 'production'

export interface RaidSubscriptionConfig {
  readonly callback: string
  readonly secret: string
}

/**
 * Null when this deployment must not subscribe: no secret, no public https
 * address, or a Vercel deployment other than production. VERCEL_ENV is unset
 * off Vercel, where the address alone decides.
 */
export function getRaidSubscriptionConfig(): RaidSubscriptionConfig | null {
  const secret = env.EVENTSUB_SECRET
  if (secret === undefined) return null
  if (env.VERCEL_ENV !== undefined && env.VERCEL_ENV !== VERCEL_PRODUCTION) return null

  const callback = new URL(CALLBACK_PATH, env.NEXT_PUBLIC_APP_URL)
  if (callback.protocol !== 'https:' || LOCAL_HOST.test(callback.hostname)) return null
  return { callback: callback.href, secret }
}
