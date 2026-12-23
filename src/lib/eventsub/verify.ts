import { createHmac, timingSafeEqual } from 'node:crypto'
import { logger } from '@/lib/logger'

const HEADER_PREFIX = 'Twitch-Eventsub-Message-'
const SIGNATURE_PREFIX = 'sha256='
const MAX_CLOCK_SKEW_MS = 10 * 60_000
export const MAX_BODY_BYTES = 64 * 1024

const HTTP_BAD_REQUEST = 400
const HTTP_FORBIDDEN = 403
const HTTP_PAYLOAD_TOO_LARGE = 413

export interface VerifiedMessage {
  readonly ok: true
  readonly id: string
  readonly type: string
  readonly body: string
}

export interface RejectedMessage {
  readonly ok: false
  readonly status: typeof HTTP_BAD_REQUEST | typeof HTTP_FORBIDDEN | typeof HTTP_PAYLOAD_TOO_LARGE
}

const FORBIDDEN: RejectedMessage = { ok: false, status: HTTP_FORBIDDEN }

/** The raw bytes, or null as soon as they pass the cap: the sender is still unknown here. */
async function readCapped(request: Request): Promise<Buffer | null> {
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = request.body?.getReader()
  for (let read = await reader?.read(); read?.value; read = await reader?.read()) {
    size += read.value.byteLength
    if (size > MAX_BODY_BYTES) {
      await reader?.cancel()
      return null
    }
    chunks.push(read.value)
  }
  return Buffer.concat(chunks)
}

function isRecent(timestamp: string, now: Date): boolean {
  // An unreadable timestamp gives NaN, which fails the comparison.
  return Math.abs(now.getTime() - Date.parse(timestamp)) <= MAX_CLOCK_SKEW_MS
}

function isSameText(presented: string, expected: string): boolean {
  const a = Buffer.from(presented)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Proves Twitch sent the request. Nothing in the body is parsed before the signature matches. */
export async function verifyMessage(
  request: Request,
  secret: string,
  now: Date,
): Promise<VerifiedMessage | RejectedMessage> {
  const header = (name: string): string | null => request.headers.get(`${HEADER_PREFIX}${name}`)
  const id = header('Id')
  const timestamp = header('Timestamp')
  const signature = header('Signature')
  const type = header('Type')
  if (!id || !timestamp || !signature || !type) return FORBIDDEN
  if (!isRecent(timestamp, now)) return FORBIDDEN

  let raw: Buffer | null
  try {
    raw = await readCapped(request)
  } catch {
    // The sender went away mid-body.
    return { ok: false, status: HTTP_BAD_REQUEST }
  }
  if (raw === null) return { ok: false, status: HTTP_PAYLOAD_TOO_LARGE }

  const digest = createHmac('sha256', secret).update(id).update(timestamp).update(raw).digest('hex')
  if (!isSameText(signature, `${SIGNATURE_PREFIX}${digest}`)) {
    // Anyone can cause this, so it is a fixed line in the log and not a report.
    logger.warn('eventsub: signature mismatch')
    return FORBIDDEN
  }
  return { ok: true, id, type, body: raw.toString('utf8') }
}
