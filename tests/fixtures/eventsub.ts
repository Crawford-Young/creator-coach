import { createHmac, randomUUID } from 'node:crypto'

export const EVENTSUB_TEST_SECRET = 'placeholder-eventsub-secret'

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
    secret = EVENTSUB_TEST_SECRET,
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
