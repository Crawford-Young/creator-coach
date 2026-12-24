import { hkdfSync } from 'node:crypto'

const LABEL = 'creator-coach/twitch-eventsub/v1'
const KEY_BYTES = 32

/**
 * The key Twitch signs our messages with, as hex: Twitch takes 10 to 100 ASCII
 * characters. Derived, so there is no second secret to set. It goes to Twitch,
 * which cannot work AUTH_SECRET out from it. Never log it.
 */
export function deriveSigningKey(authSecret: string): string {
  return Buffer.from(hkdfSync('sha256', authSecret, '', LABEL, KEY_BYTES)).toString('hex')
}
