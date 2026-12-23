import { MongoServerError } from 'mongodb'
import { z } from 'zod'
import { collections } from '@/db'
import { env } from '@/env'
import { isLiveStatus, RAID_SUBSCRIPTION_TYPE } from '@/lib/eventsub/helix'
import { verifyMessage, type VerifiedMessage } from '@/lib/eventsub/verify'
import { logger } from '@/lib/logger'
import { reportError } from '@/lib/report-error'

const HTTP_NO_CONTENT = 204
const HTTP_BAD_REQUEST = 400
const HTTP_NOT_FOUND = 404
const HTTP_SERVER_ERROR = 500
const DUPLICATE_KEY_ERROR_CODE = 11000

const challengeSchema = z.object({ challenge: z.string().min(1) })
// The message type is an unsigned header, so the signed status must agree with it.
const revocationSchema = z.object({
  subscription: z.object({
    id: z.string(),
    status: z.string().refine((status) => !isLiveStatus(status)),
  }),
})
const notificationSchema = z.object({
  subscription: z.object({ type: z.string() }),
  event: z.unknown(),
})
const raidEventSchema = z.object({
  from_broadcaster_user_id: z.string().min(1),
  from_broadcaster_user_login: z.string(),
  to_broadcaster_user_id: z.string().min(1),
  viewers: z.number().int().nonnegative(),
})

type RaidEvent = z.infer<typeof raidEventSchema>

class UnreadableMessageError extends Error {
  constructor() {
    // Fixed text: a JSON.parse error quotes the body it failed on.
    super('EventSub message had a valid signature but an unexpected body')
    this.name = 'UnreadableMessageError'
  }
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new UnreadableMessageError()
  return parsed.data
}

function parseBody<T>(schema: z.ZodType<T>, body: string): T {
  let json: unknown
  try {
    json = JSON.parse(body)
  } catch {
    throw new UnreadableMessageError()
  }
  return parse(schema, json)
}

async function logRaid(messageId: string, event: RaidEvent, now: Date): Promise<void> {
  const { platformAccounts, incomingRaids } = collections()
  const account = await platformAccounts.findOne(
    {
      platform: 'twitch',
      externalId: event.to_broadcaster_user_id,
      status: { $ne: 'disconnected' },
    },
    // Two creators can hold one Twitch id. 'active' sorts before 'reauth_required'.
    { sort: { status: 1, linkedAt: -1 } },
  )
  if (!account) return
  try {
    // A redelivery matches and changes nothing.
    await incomingRaids.updateOne(
      { messageId },
      {
        $setOnInsert: {
          creatorId: account.creatorId,
          fromBroadcasterId: event.from_broadcaster_user_id,
          fromLogin: event.from_broadcaster_user_login,
          viewers: event.viewers,
          receivedAt: now,
        },
      },
      { upsert: true },
    )
  } catch (error) {
    // Two copies at once can both try to insert; the unique index lets one through.
    const isDuplicate = error instanceof MongoServerError && error.code === DUPLICATE_KEY_ERROR_CODE
    if (!isDuplicate) throw error
  }
}

async function markRevoked(subscriptionId: string): Promise<void> {
  const { matchedCount, modifiedCount } = await collections().platformAccounts.updateMany(
    { 'raidSubscription.id': subscriptionId },
    { $set: { 'raidSubscription.status': 'revoked' } },
  )
  if (matchedCount === 0) logger.warn('eventsub: revoked subscription matches no account')
  if (modifiedCount > 0) reportError(new Error('Twitch revoked a raid subscription'))
}

async function answer({ id, type, body }: VerifiedMessage, now: Date): Promise<Response> {
  if (type === 'webhook_callback_verification') {
    const { challenge } = parseBody(challengeSchema, body)
    return new Response(challenge, { headers: { 'Content-Type': 'text/plain' } })
  }
  if (type === 'revocation') {
    await markRevoked(parseBody(revocationSchema, body).subscription.id)
  }
  if (type === 'notification') {
    const { subscription, event } = parseBody(notificationSchema, body)
    if (subscription.type === RAID_SUBSCRIPTION_TYPE) {
      await logRaid(id, parse(raidEventSchema, event), now)
    }
  }
  return new Response(null, { status: HTTP_NO_CONTENT })
}

/** Answers one EventSub delivery. Anyone can call this: nothing is trusted before verifyMessage. */
export async function handleEventSubMessage(request: Request, now: Date): Promise<Response> {
  const secret = env.EVENTSUB_SECRET
  if (secret === undefined) return new Response(null, { status: HTTP_NOT_FOUND })

  const message = await verifyMessage(request, secret, now)
  if (!message.ok) return new Response(null, { status: message.status })
  try {
    return await answer(message, now)
  } catch (error) {
    reportError(error)
    // Twitch retries on a 5XX, which only helps when the fault was ours.
    const isUnreadable = error instanceof UnreadableMessageError
    return new Response(null, { status: isUnreadable ? HTTP_BAD_REQUEST : HTTP_SERVER_ERROR })
  }
}
