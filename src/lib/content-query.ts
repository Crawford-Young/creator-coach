import { z } from 'zod'
import type { ContentType, Platform } from '@/db'
import { CONTENT_TYPES, INGESTED_CONTENT_TYPES, INGESTED_PLATFORMS, PLATFORMS } from '@/lib/vocab'

// The /content URL vocabulary: which columns sort, how the query string reads
// and how every link on the surface rewrites it. Pure — no value import that
// reaches server env (tests/unit/content-query.test.ts pins the allowlist).

export const CONTENT_PATH = '/content'

/**
 * The most items one `/content` request reads: one window of the filtered
 * library, newest first. Sorting ranks within it, and `?page=` reaches the
 * older windows (#82). Here, not in content-list, so the surface can name the
 * number without importing the database.
 */
export const CONTENT_LIST_LIMIT = 500

/** The last window a URL can ask for; it bounds the database skip. */
export const MAX_CONTENT_PAGE = 1000

export const contentPageSchema = z.number().int().min(1).max(MAX_CONTENT_PAGE)

/**
 * The sortable columns — a whitelist, because the value arrives from the URL
 * and picks a field to order by. `listContent` re-validates against the same
 * list rather than trusting its caller.
 */
export const CONTENT_SORT_COLUMNS = ['publishedAt', 'title', 'views', 'likes', 'comments'] as const

export type ContentSortColumn = (typeof CONTENT_SORT_COLUMNS)[number]

export const SORT_DIRECTIONS = ['asc', 'desc'] as const

export type SortDirection = (typeof SORT_DIRECTIONS)[number]

/** The item-scope metric keys the table shows and can sort by. */
export const CONTENT_METRIC_COLUMNS = [
  'views',
  'likes',
  'comments',
] as const satisfies readonly ContentSortColumn[]

export type ContentMetricColumn = (typeof CONTENT_METRIC_COLUMNS)[number]

export const contentSortSchema = z.enum(CONTENT_SORT_COLUMNS)
export const sortDirectionSchema = z.enum(SORT_DIRECTIONS)
export const platformSchema = z.enum(PLATFORMS)
export const contentTypeSchema = z.enum(CONTENT_TYPES)

// The URL filters accept only what the filter links offer, so a stored-but-
// never-ingested value (`?platform=tiktok`, `?type=stream`) reads as no filter
// and an "All" link stays current.
const filterPlatformSchema = z.enum(INGESTED_PLATFORMS)
const filterContentTypeSchema = z.enum(INGESTED_CONTENT_TYPES)
// Digits only: Number() alone would also take '1e2', '0x10' and ' 3'.
const pageParamSchema = z
  .string()
  .regex(/^[1-9]\d*$/)
  .transform(Number)
  .pipe(contentPageSchema)

export interface ContentQuery {
  readonly platform?: Platform
  readonly type?: ContentType
  readonly sort: ContentSortColumn
  readonly dir: SortDirection
  /** 1-based; left out on page 1. */
  readonly page?: number
}

export const DEFAULT_CONTENT_QUERY: ContentQuery = { sort: 'publishedAt', dir: 'desc' }

/** The searchParam names, one literal each so readers and writers agree. */
export const CONTENT_PARAM = {
  platform: 'platform',
  type: 'type',
  sort: 'sort',
  dir: 'dir',
  page: 'page',
} as const

export type ContentFilterKey = 'platform' | 'type'

// Biggest-first is what a creator scanning numbers wants; A-to-Z for titles.
const NATURAL_DIRECTION: Readonly<Record<ContentSortColumn, SortDirection>> = {
  publishedAt: 'desc',
  title: 'asc',
  views: 'desc',
  likes: 'desc',
  comments: 'desc',
}

/**
 * Narrows the untrusted query string field by field. Anything a schema rejects
 * reads as "no opinion": a bad sort gets the default sort, a bad or un-offered
 * filter is no filter — never an error page.
 */
export function parseContentQuery(params: URLSearchParams): ContentQuery {
  const sort = contentSortSchema.safeParse(params.get(CONTENT_PARAM.sort))
  const dir = sortDirectionSchema.safeParse(params.get(CONTENT_PARAM.dir))
  const platform = filterPlatformSchema.safeParse(params.get(CONTENT_PARAM.platform))
  const type = filterContentTypeSchema.safeParse(params.get(CONTENT_PARAM.type))
  const page = pageParamSchema.safeParse(params.get(CONTENT_PARAM.page))
  return {
    sort: sort.success ? sort.data : DEFAULT_CONTENT_QUERY.sort,
    dir: dir.success ? dir.data : DEFAULT_CONTENT_QUERY.dir,
    ...(platform.success && { platform: platform.data }),
    ...(type.success && { type: type.data }),
    ...(page.success && page.data > 1 && { page: page.data }),
  }
}

export function hasFilters(query: ContentQuery): boolean {
  return query.platform !== undefined || query.type !== undefined
}

function toHref(next: URLSearchParams): string {
  if (next.get(CONTENT_PARAM.page) === '1') next.delete(CONTENT_PARAM.page)
  const search = next.toString()
  return search === '' ? CONTENT_PATH : `${CONTENT_PATH}?${search}`
}

// What a trip to an item page and back keeps: the list's own params, not the
// item page's `range`. Values travel as typed; parseContentQuery judges them.
function listParams(current?: URLSearchParams): URLSearchParams {
  const kept = new URLSearchParams()
  for (const key of Object.values(CONTENT_PARAM)) {
    const value = current?.get(key) ?? null
    if (value !== null) kept.set(key, value)
  }
  return kept
}

/** An item's drill-down, carrying the list's filters, sort and page along. */
export function itemHref(id: string, current?: URLSearchParams): string {
  return listHref(current).replace(CONTENT_PATH, `${CONTENT_PATH}/${id}`)
}

/** Back from an item to the list as it was filtered, sorted and paged. */
export function listHref(current?: URLSearchParams): string {
  return toHref(listParams(current))
}

/**
 * The header link for `column`: flips the direction when it is already the
 * active sort, otherwise starts it in its natural direction. Every other param
 * survives; the caller's params are copied, never mutated.
 */
export function sortHref(
  column: ContentSortColumn,
  query: ContentQuery,
  current?: URLSearchParams,
): string {
  const next = new URLSearchParams(current)
  const flipped: SortDirection = query.dir === 'asc' ? 'desc' : 'asc'
  next.set(CONTENT_PARAM.sort, column)
  next.set(CONTENT_PARAM.dir, column === query.sort ? flipped : NATURAL_DIRECTION[column])
  return toHref(next)
}

/** Another window of the same filtered, sorted list. */
export function pageHref(page: number, current?: URLSearchParams): string {
  const next = new URLSearchParams(current)
  next.set(CONTENT_PARAM.page, String(page))
  return toHref(next)
}

/** Sets one filter, or removes it when `value` is undefined; back to page 1. */
export function filterHref(
  key: ContentFilterKey,
  value: string | undefined,
  current?: URLSearchParams,
): string {
  const next = new URLSearchParams(current)
  next.delete(CONTENT_PARAM.page)
  if (value === undefined) {
    next.delete(CONTENT_PARAM[key])
  } else {
    next.set(CONTENT_PARAM[key], value)
  }
  return toHref(next)
}

/** Both filters and the page gone, the sort kept — the empty state's way back to everything. */
export function clearFiltersHref(current: URLSearchParams): string {
  const next = new URLSearchParams(current)
  next.delete(CONTENT_PARAM.platform)
  next.delete(CONTENT_PARAM.type)
  next.delete(CONTENT_PARAM.page)
  return toHref(next)
}
