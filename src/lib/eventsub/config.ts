import { env } from '@/env'
import { deriveSigningKey } from '@/lib/eventsub/key'

const CALLBACK_PATH = '/api/eventsub/twitch'
const LOCAL_HOST = /^(?:(?:.+\.)?localhost|127\.0\.0\.1|\[::1\])$/

export interface RaidSubscriptionConfig {
  readonly callback: string
  readonly secret: string
}

/**
 * Null when this deployment must not subscribe. Only two may: Vercel's
 * production and a Cloud Run service (Firebase App Hosting), each with a public
 * https address. The platforms set VERCEL_ENV and K_SERVICE themselves. Never
 * `next dev`, which may run on production's variables.
 */
export function getRaidSubscriptionConfig(): RaidSubscriptionConfig | null {
  if (env.NODE_ENV !== 'production') return null
  if (env.VERCEL_ENV !== 'production' && !env.K_SERVICE) return null

  const callback = new URL(CALLBACK_PATH, env.NEXT_PUBLIC_APP_URL)
  if (callback.protocol !== 'https:' || LOCAL_HOST.test(callback.hostname)) return null
  return { callback: callback.href, secret: deriveSigningKey(env.AUTH_SECRET) }
}
