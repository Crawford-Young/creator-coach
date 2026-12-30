import { z } from 'zod'
import { collections, type ContentItemDoc, type ContentType, type Platform } from '@/db'
import { contentTitle } from '@/lib/content-labels'
import { queryLatestItemMetrics } from '@/lib/metrics/query'
import {
  CONTENT_LIST_LIMIT,
  contentPageSchema,
  contentSortSchema,
  contentTypeSchema,
  platformSchema,
  sortDirectionSchema,
  type ContentSortColumn,
  type SortDirection,
} from '@/lib/content-query'

export interface ContentRow {
  /** `ContentItemDoc._id` as hex — the `/content/[id]` route segment. */
  readonly id: string
  readonly platform: Platform
  readonly type: ContentType
  readonly title: string
  readonly publishedAt: Date
  readonly url: string
  readonly thumbnailUrl?: string
  readonly durationSec?: number
  /** The item's latest day of readings; empty when it was never measured. */
  readonly metrics: Readonly<Record<string, number>>
}

export interface ListContentOptions {
  readonly platform?: Platform
  readonly type?: ContentType
  /** Re-validated against the column whitelist — never trusted as a field name. */
  readonly sort: string
  readonly dir: SortDirection
  /** 1-based window of the filtered library, newest first. */
  readonly page?: number
}

const listContentOptionsSchema = z.object({
  platform: platformSchema.optional(),
  type: contentTypeSchema.optional(),
  sort: contentSortSchema,
  dir: sortDirectionSchema,
  page: contentPageSchema.default(1),
})

type Comparator = (a: ContentRow, b: ContentRow) => number

const newestFirst: Comparator = (a, b) => b.publishedAt.getTime() - a.publishedAt.getTime()

const COLLATOR = new Intl.Collator('en', { sensitivity: 'base' })

/** The (platform, externalId) pair — externalId alone is unique only per platform. */
function itemKey(platform: Platform, externalId: string): string {
  return `${platform}:${externalId}`
}

function toRow(doc: ContentItemDoc, metrics: Readonly<Record<string, number>>): ContentRow {
  return {
    id: doc._id.toHexString(),
    platform: doc.platform,
    type: doc.type,
    title: doc.title,
    publishedAt: doc.publishedAt,
    url: doc.url,
    ...(doc.thumbnailUrl !== undefined && { thumbnailUrl: doc.thumbnailUrl }),
    ...(doc.durationSec !== undefined && { durationSec: doc.durationSec }),
    metrics,
  }
}

/** The column's own order; 0 for a tie, which `compareBy` breaks newest first. */
function compareColumn(sort: ContentSortColumn, dir: SortDirection): Comparator {
  const sign = dir === 'asc' ? 1 : -1
  switch (sort) {
    case 'publishedAt':
      return (a, b) => -sign * newestFirst(a, b)
    case 'title':
      // The title the table shows: a blank one reads "Untitled Clip".
      return (a, b) =>
        sign * COLLATOR.compare(contentTitle(a.title, a.type), contentTitle(b.title, b.type))
    default:
      // A metric column. An unmeasured item is unknown, not zero, so it sinks
      // below every measured one whichever way the column points.
      return (a, b) => {
        const left = a.metrics[sort]
        const right = b.metrics[sort]
        if (left === right) return 0
        if (left === undefined) return 1
        if (right === undefined) return -1
        return sign * (left - right)
      }
  }
}

function compareBy(sort: ContentSortColumn, dir: SortDirection): Comparator {
  const byColumn = compareColumn(sort, dir)
  return (a, b) => byColumn(a, b) || newestFirst(a, b)
}

export interface ContentList {
  readonly rows: readonly ContentRow[]
  /** True when the filtered library holds items older than this window. */
  readonly truncated: boolean
}

/**
 * One window of `CONTENT_LIST_LIMIT` items of the creator's filtered library,
 * counted from the newest, each with its latest metrics, sorted. Two
 * creator-scoped reads merged in memory rather than a $lookup: the items are a
 * plain find that the
 * `contentItems (creatorId, publishedAt, _id)` index can serve newest first
 * without a sort (under a selective platform filter the planner may pick the
 * `(platform, externalId)` index and sort instead), and the metrics side reads
 * only those items' snapshots through the same merged-day pipeline the
 * drill-down charts. The sort ranks that window, not the whole library — an
 * exact sort by a metric would need every item's readings (#82).
 */
export async function listContent(
  creatorId: string,
  options: ListContentOptions,
): Promise<ContentList> {
  const { platform, type, sort, dir, page } = listContentOptionsSchema.parse(options)
  const { contentItems } = collections()

  // One past the bound, so the read itself tells whether older items exist.
  const fetched = await contentItems
    .find(
      {
        creatorId,
        ...(platform !== undefined && { platform }),
        ...(type !== undefined && { type }),
      },
      // The verbatim API payload can be large and is never displayed.
      { projection: { raw: 0 } },
    )
    // `_id` makes the order total, so items sharing a publish time cannot
    // swap in and out of the bounded window between reads.
    .sort({ publishedAt: -1, _id: -1 })
    .skip((page - 1) * CONTENT_LIST_LIMIT)
    .limit(CONTENT_LIST_LIMIT + 1)
    .toArray()
  const docs = fetched.slice(0, CONTENT_LIST_LIMIT)

  const latest = await queryLatestItemMetrics(
    creatorId,
    docs.map((doc) => ({ platform: doc.platform, externalId: doc.externalId })),
  )
  const metricsByItem = new Map(
    latest.map((entry) => [itemKey(entry.platform, entry.itemExternalId), entry.metrics]),
  )
  const rows = docs
    .map((doc) => toRow(doc, metricsByItem.get(itemKey(doc.platform, doc.externalId)) ?? {}))
    .sort(compareBy(sort, dir))
  return { rows, truncated: fetched.length > CONTENT_LIST_LIMIT }
}
