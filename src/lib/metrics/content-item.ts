import { z } from 'zod'
import { ObjectId } from 'mongodb'
import { collections, type ContentType, type Platform } from '@/db'

/** One content item as the `/content/[id]` drill-down shows it — never `raw`. */
export interface ContentDetail {
  /** `ContentItemDoc._id` as hex — the route segment it was read by. */
  readonly id: string
  readonly platform: Platform
  readonly type: ContentType
  /** With `platform`, the key the item's metric series is stored under. */
  readonly externalId: string
  readonly title: string
  readonly publishedAt: Date
  readonly url: string
  readonly thumbnailUrl?: string
  readonly durationSec?: number
}

// The canonical 24-char lowercase hex form `toHexString()` writes into every
// link. `ObjectId.isValid` is not the guard: it accepts any 12-character
// string as 12 raw bytes, so 'abcdefghijkl' would reach the query as an id.
const itemIdSchema = z.string().regex(/^[0-9a-f]{24}$/)

/**
 * The creator's own item by its route id, or null. An id that is malformed,
 * matches nothing, or belongs to another creator all read the same — null,
 * which the page turns into a 404 — so the URL never reveals another tenant's
 * item exists. `creatorId` comes from the session (`requireDashboardCreator`),
 * never from the request.
 */
export async function getContentItem(creatorId: string, id: string): Promise<ContentDetail | null> {
  const parsed = itemIdSchema.safeParse(id)
  if (!parsed.success) return null

  const doc = await collections().contentItems.findOne(
    { _id: new ObjectId(parsed.data), creatorId },
    // The verbatim API payload can be large and is never displayed.
    { projection: { raw: 0 } },
  )
  if (doc === null) return null

  return {
    id: doc._id.toHexString(),
    platform: doc.platform,
    type: doc.type,
    externalId: doc.externalId,
    title: doc.title,
    publishedAt: doc.publishedAt,
    url: doc.url,
    ...(doc.thumbnailUrl !== undefined && { thumbnailUrl: doc.thumbnailUrl }),
    ...(doc.durationSec !== undefined && { durationSec: doc.durationSec }),
  }
}
