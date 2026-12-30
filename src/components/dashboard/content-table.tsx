import Link from 'next/link'
import { ArrowDown, ArrowUp } from 'lucide-react'
import {
  Card,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/lib/ui'
import { ItemThumbnail } from '@/components/dashboard/item-thumbnail'
import { PlatformLabel } from '@/components/dashboard/platform-label'
import { CONTENT_TYPE_LABEL, contentTitle } from '@/lib/content-labels'
import {
  CONTENT_METRIC_COLUMNS,
  itemHref,
  sortHref,
  type ContentMetricColumn,
  type ContentQuery,
  type ContentSortColumn,
} from '@/lib/content-query'
import { DATE_FORMAT, NUMBER_FORMAT } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { ContentRow } from '@/lib/metrics/content-list'

// Rendered at 80x45 (16:9). Twitch's size template is filled at 320x180 — its
// own common thumbnail size — and next/image scales that down per density.
const THUMBNAIL_DISPLAY = { width: 80, height: 45 } as const
const THUMBNAIL_SOURCE = { width: 320, height: 180 } as const
const SORT_ICON_SIZE = 14

// Tighter than the library's cells: title, date and views fit a phone unscrolled.
// Sized by the card, not the screen: next to the sidebar a tablet has a phone's room.
const CELL_X = 'px-2 @2xl:px-3'
const CELL = `${CELL_X} py-2`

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

// A link that takes clicks and taps anywhere in its cell, which must be `relative`.
const FILLS_CELL = 'after:absolute after:inset-0'

const ARIA_SORT = { asc: 'ascending', desc: 'descending' } as const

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
      className={cn(CELL_X, 'relative', numeric === true && 'text-right')}
    >
      <Link
        href={sortHref(column, query, params)}
        className={cn('inline-flex items-center gap-1 hover:text-foreground', FILLS_CELL)}
      >
        {SORT_LABEL[column]}
        {active && <Icon aria-hidden="true" size={SORT_ICON_SIZE} />}
      </Link>
    </TableHead>
  )
}

interface MetricCellProps {
  readonly value: number | undefined
}

function MetricCell({ value }: MetricCellProps): React.JSX.Element {
  return (
    <TableCell className={cn(CELL, 'text-right font-mono tabular-nums')}>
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
  /** The request's search params, so sort and item links keep the active filters. */
  readonly params?: URLSearchParams
}

/**
 * The content library as a table. URL-driven like the range picker: every
 * sortable header is a link that rewrites `sort`/`dir`, and each row's title
 * is a real link to the item's drill-down — no client state, no row onClick.
 * Platform and type sit under the title instead of in columns of their own, which
 * leaves a phone room for the numbers; the rest scrolls sideways in the card.
 */
export function ContentTable({ rows, query, params }: ContentTableProps): React.JSX.Element {
  return (
    <Card className="@container overflow-hidden">
      <Table>
        <TableCaption className="sr-only">
          {`Your content, sorted by ${SORT_LABEL[query.sort]}, ${ARIA_SORT[query.dir]}`}
        </TableCaption>
        <TableHeader>
          <TableRow>
            <SortableHead column="title" query={query} params={params} />
            <SortableHead column="publishedAt" query={query} params={params} />
            {CONTENT_METRIC_COLUMNS.map((column) => (
              <SortableHead key={column} column={column} query={query} params={params} numeric />
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id}>
              <TableCell className={cn(CELL, 'relative w-full')}>
                <div className="flex items-center gap-3">
                  <ItemThumbnail
                    url={row.thumbnailUrl}
                    display={THUMBNAIL_DISPLAY}
                    source={THUMBNAIL_SOURCE}
                    className="hidden w-20 rounded-sm @2xl:block"
                  />
                  {/* A floor, or the other columns squeeze it to a word. On a phone it is
                      what the date and a seven-digit view count leave over. */}
                  <div className="flex min-w-[min(10rem,calc(100cqw-13rem))] flex-col gap-0.5">
                    <Link
                      href={itemHref(row.id, params)}
                      className={cn(
                        'line-clamp-3 font-medium wrap-anywhere text-foreground hover:underline @2xl:line-clamp-2',
                        FILLS_CELL,
                      )}
                    >
                      {contentTitle(row.title, row.type)}
                    </Link>
                    <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                      <PlatformLabel platform={row.platform} />
                      <span aria-hidden="true">·</span>
                      <span>{CONTENT_TYPE_LABEL[row.type]}</span>
                    </span>
                  </div>
                </div>
              </TableCell>
              <TableCell className={cn(CELL, 'whitespace-nowrap text-muted-foreground')}>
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
    </Card>
  )
}
