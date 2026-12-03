import { z } from 'zod'
import { collections, type ContentItemDoc, type ContentType, type Platform } from '@/db'
import { contentTitle } from '@/lib/content-labels'
import { queryLatestItemMetrics } from '@/lib/metrics/query'
import {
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
}

const listContentOptionsSchema = z.object({
  platform: platformSchema.optional(),
  type: contentTypeSchema.optional(),
  sort: contentSortSchema,
  dir: sortDirectionSchema,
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

/**
 * The creator's content library with each item's latest metrics, filtered and
 * sorted. Two creator-scoped queries merged in memory rather than a $lookup:
 * the item reads stay a plain indexed find, and the metrics side reuses the
 * same merged-day pipeline the drill-down charts. No pagination in v1.
 */
export async function listContent(
  creatorId: string,
  options: ListContentOptions,
): Promise<ContentRow[]> {
  const { platform, type, sort, dir } = listContentOptionsSchema.parse(options)
  const { contentItems } = collections()

  const [docs, latest] = await Promise.all([
    contentItems
      .find(
        {
          creatorId,
          ...(platform !== undefined && { platform }),
          ...(type !== undefined && { type }),
        },
        // The verbatim API payload can be large and is never displayed.
        { projection: { raw: 0 } },
      )
      .toArray(),
    queryLatestItemMetrics(creatorId, platform),
  ])

  const metricsByItem = new Map(
    latest.map((entry) => [itemKey(entry.platform, entry.itemExternalId), entry.metrics]),
  )
  return docs
    .map((doc) => toRow(doc, metricsByItem.get(itemKey(doc.platform, doc.externalId)) ?? {}))
    .sort(compareBy(sort, dir))
}
