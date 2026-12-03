import Image from 'next/image'
import Link from 'next/link'
import { ArrowDown, ArrowUp } from 'lucide-react'
import {
  Badge,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/lib/ui'
import { SERIES_COLOR } from '@/components/ui/chart/series-color'
import { CONTENT_TYPE_LABEL, contentTitle } from '@/lib/content-labels'
import {
  CONTENT_METRIC_COLUMNS,
  CONTENT_PATH,
  sortHref,
  type ContentMetricColumn,
  type ContentQuery,
  type ContentSortColumn,
} from '@/lib/content-query'
import { DATE_FORMAT, NUMBER_FORMAT } from '@/lib/format'
import { PLATFORM_LABEL } from '@/lib/platform-labels'
import { resolveThumbnail } from '@/lib/thumbnail'
import type { ContentRow } from '@/lib/metrics/content-list'
import type { Platform } from '@/db'

// Rendered at 96x54 (16:9). Twitch's size template is filled at 320x180 — its
// own common thumbnail size — and next/image scales that down per density.
const THUMBNAIL_DISPLAY = { width: 96, height: 54 } as const
const THUMBNAIL_SOURCE = { width: 320, height: 180 } as const
const SORT_ICON_SIZE = 14
// No series token exists for these yet (P-18); an undefined custom property
// would paint nothing, so they get the neutral text color instead.
const NEUTRAL_DOT_COLOR = 'var(--muted-foreground)'

const METRIC_LABEL: Readonly<Record<ContentMetricColumn, string>> = {
  views: 'Views',
  likes: 'Likes',
  comments: 'Comments',
}

const SORT_LABEL: Readonly<Record<ContentSortColumn, string>> = {
  title: 'Title',
  publishedAt: 'Published',
  ...METRIC_LABEL,
}

const ARIA_SORT = { asc: 'ascending', desc: 'descending' } as const

function hasSeriesColor(platform: Platform): platform is keyof typeof SERIES_COLOR {
  return platform in SERIES_COLOR
}

function platformColor(platform: Platform): string {
  return hasSeriesColor(platform) ? SERIES_COLOR[platform] : NEUTRAL_DOT_COLOR
}

interface SortableHeadProps {
  readonly column: ContentSortColumn
  readonly query: ContentQuery
  readonly params?: URLSearchParams
  readonly numeric?: boolean
}

function SortableHead({ column, query, params, numeric }: SortableHeadProps): React.JSX.Element {
  const active = query.sort === column
  const Icon = query.dir === 'asc' ? ArrowUp : ArrowDown
  return (
    <TableHead
      aria-sort={active ? ARIA_SORT[query.dir] : undefined}
      className={numeric === true ? 'text-right' : undefined}
    >
      <Link
        href={sortHref(column, query, params)}
        className="inline-flex items-center gap-1 hover:text-foreground"
      >
        {SORT_LABEL[column]}
        {active && <Icon aria-hidden="true" size={SORT_ICON_SIZE} />}
      </Link>
    </TableHead>
  )
}

interface ThumbnailProps {
  readonly url: string | undefined
}

function Thumbnail({ url }: ThumbnailProps): React.JSX.Element {
  const src = resolveThumbnail(url, THUMBNAIL_SOURCE)
  // Decorative either way: the title beside it is the link's accessible name.
  if (src === null) {
    return (
      <span
        data-testid="thumbnail-placeholder"
        aria-hidden="true"
        className="block shrink-0 rounded-sm bg-muted"
        style={THUMBNAIL_DISPLAY}
      />
    )
  }
  return (
    <Image
      src={src}
      alt=""
      width={THUMBNAIL_DISPLAY.width}
      height={THUMBNAIL_DISPLAY.height}
      className="shrink-0 rounded-sm object-cover"
    />
  )
}

interface MetricCellProps {
  readonly value: number | undefined
}

function MetricCell({ value }: MetricCellProps): React.JSX.Element {
  return (
    <TableCell className="text-right font-mono">
      {value === undefined ? (
        // Unknown, not zero: Twitch reports no likes or comments at all.
        <>
          <span aria-hidden="true" className="text-muted-foreground">
            —
          </span>
          <span className="sr-only">No data</span>
        </>
      ) : (
        NUMBER_FORMAT.format(value)
      )}
    </TableCell>
  )
}

export interface ContentTableProps {
  readonly rows: readonly ContentRow[]
  readonly query: ContentQuery
  /** The request's search params, so sort links keep the active filters. */
  readonly params?: URLSearchParams
}

/**
 * The content library as a table. URL-driven like the range picker: every
 * sortable header is a link that rewrites `sort`/`dir`, and each row's title
 * is a real link to the item's drill-down — no client state, no row onClick.
 */
export function ContentTable({ rows, query, params }: ContentTableProps): React.JSX.Element {
  return (
    <Table>
      <TableCaption className="sr-only">
        {`Your content, sorted by ${SORT_LABEL[query.sort]}, ${ARIA_SORT[query.dir]}`}
      </TableCaption>
      <TableHeader>
        <TableRow>
          <SortableHead column="title" query={query} params={params} />
          <TableHead>Platform</TableHead>
          <TableHead>Type</TableHead>
          <SortableHead column="publishedAt" query={query} params={params} />
          {CONTENT_METRIC_COLUMNS.map((column) => (
            <SortableHead key={column} column={column} query={query} params={params} numeric />
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.id}>
            <TableCell>
              <Link
                href={`${CONTENT_PATH}/${row.id}`}
                className="flex items-center gap-3 font-medium hover:underline"
              >
                <Thumbnail url={row.thumbnailUrl} />
                <span>{contentTitle(row.title, row.type)}</span>
              </Link>
            </TableCell>
            <TableCell>
              <span className="inline-flex items-center gap-2">
                <span
                  data-testid="platform-dot"
                  aria-hidden="true"
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: platformColor(row.platform) }}
                />
                {PLATFORM_LABEL[row.platform]}
              </span>
            </TableCell>
            <TableCell>
              <Badge variant="secondary">{CONTENT_TYPE_LABEL[row.type]}</Badge>
            </TableCell>
            <TableCell className="whitespace-nowrap">
              <time dateTime={row.publishedAt.toISOString()}>
                {DATE_FORMAT.format(row.publishedAt)}
              </time>
            </TableCell>
            {CONTENT_METRIC_COLUMNS.map((column) => (
              <MetricCell key={column} value={row.metrics[column]} />
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
