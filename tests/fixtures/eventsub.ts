import { createHmac, randomUUID } from 'node:crypto'

// AUTH_SECRET in tests/placeholder.env, and the key the app must derive from it,
// computed outside the app: HKDF-SHA256, no salt, 'creator-coach/twitch-eventsub/v1' as info.
export const TEST_AUTH_SECRET = 'placeholder-secret-not-production'
export const TEST_SIGNING_KEY = '36eea67f5fc541addd11e7f0c14e50d19bef42d6d00a7b95a023e8eb2c42e0a5'

export interface SignedMessage {
  readonly body: string
  readonly headers: Record<string, string>
}

interface SignOptions {
  readonly type?: string
  readonly id?: string
  readonly timestamp?: string
  readonly secret?: string
}

/** One EventSub delivery, signed as Twitch signs it: HMAC-SHA256 over id + timestamp + raw body. */
export function signMessage(body: string, options: SignOptions = {}): SignedMessage {
  const {
    type = 'notification',
    id = randomUUID(),
    timestamp = new Date().toISOString(),
    secret = TEST_SIGNING_KEY,
  } = options
  const digest = createHmac('sha256', secret).update(`${id}${timestamp}${body}`).digest('hex')
  return {
    body,
    headers: {
      'Twitch-Eventsub-Message-Id': id,
      'Twitch-Eventsub-Message-Timestamp': timestamp,
      'Twitch-Eventsub-Message-Signature': `sha256=${digest}`,
      'Twitch-Eventsub-Message-Type': type,
    },
  }
}

export function raidBody(toBroadcasterId: string, event: Record<string, unknown> = {}): string {
  return JSON.stringify({
    subscription: { id: 'sub-1', type: 'channel.raid', version: '1', status: 'enabled' },
    event: {
      from_broadcaster_user_id: '501',
      from_broadcaster_user_login: 'friendly',
      from_broadcaster_user_name: 'Friendly',
      to_broadcaster_user_id: toBroadcasterId,
      to_broadcaster_user_login: 'me',
      to_broadcaster_user_name: 'Me',
      viewers: 12,
      ...event,
    },
  })
}
