import Link from 'next/link'
import { ListVideo } from 'lucide-react'
import { Button, EmptyPanel } from '@/lib/ui'
import { ContentTable } from '@/components/dashboard/content-table'
import { CONTENT_TYPE_LABEL } from '@/lib/content-labels'
import {
  CONTENT_LIST_LIMIT,
  MAX_CONTENT_PAGE,
  clearFiltersHref,
  filterHref,
  hasFilters,
  pageHref,
  type ContentFilterKey,
  type ContentQuery,
} from '@/lib/content-query'
import { NUMBER_FORMAT } from '@/lib/format'
import { PLATFORM_LABEL } from '@/lib/platform-labels'
import { INGESTED_CONTENT_TYPES, INGESTED_PLATFORMS } from '@/lib/vocab'
import type { ContentRow } from '@/lib/metrics/content-list'

interface FilterOption {
  readonly value: string | undefined
  readonly label: string
}

// Only what a connector writes (see INGESTED_* in vocab.ts); parseContentQuery
// drops any other value, so one option is always current.
const PLATFORM_OPTIONS: readonly FilterOption[] = [
  { value: undefined, label: 'All platforms' },
  ...INGESTED_PLATFORMS.map((platform) => ({ value: platform, label: PLATFORM_LABEL[platform] })),
]

const TYPE_OPTIONS: readonly FilterOption[] = [
  { value: undefined, label: 'All types' },
  ...INGESTED_CONTENT_TYPES.map((type) => ({ value: type, label: CONTENT_TYPE_LABEL[type] })),
]

interface FilterNavProps {
  readonly label: string
  readonly filter: ContentFilterKey
  readonly options: readonly FilterOption[]
  readonly active: string | undefined
  readonly params?: URLSearchParams
}

// Same no-client-state shape as RangePicker: each option is a link that
// rewrites one param, and the server re-queries.
function FilterNav({ label, filter, options, active, params }: FilterNavProps): React.JSX.Element {
  return (
    <nav aria-label={label} className="flex flex-wrap gap-1">
      {options.map((option) => {
        const current = option.value === active
        return (
          <Button
            key={option.label}
            asChild
            size="sm"
            variant={current ? 'secondary' : 'ghost'}
            // The ghost hover is solid emerald, louder than the selected option, and
            // the gray hover fill is the selected one's in dark. Only the text moves.
            className={
              current
                ? undefined
                : 'text-muted-foreground hover:bg-transparent hover:text-foreground'
            }
          >
            <Link
              href={filterHref(filter, option.value, params)}
              aria-current={current ? 'page' : undefined}
            >
              {option.label}
            </Link>
          </Button>
        )
      })}
    </nav>
  )
}

function windowNotice(page: number, count: number): string {
  const before = (page - 1) * CONTENT_LIST_LIMIT
  const shown =
    page === 1
      ? `Showing the ${NUMBER_FORMAT.format(CONTENT_LIST_LIMIT)} most recently published items.`
      : `Showing items ${NUMBER_FORMAT.format(before + 1)} to ${NUMBER_FORMAT.format(before + count)}, newest first.`
  return `${shown} Sorting ranks only these.`
}

interface PageNavProps {
  readonly page: number
  readonly hasOlder: boolean
  readonly params?: URLSearchParams
}

function PageNav({ page, hasOlder, params }: PageNavProps): React.JSX.Element {
  return (
    <nav aria-label="Content pages" className="flex flex-wrap justify-between gap-2">
      {page > 1 && (
        <Button asChild size="sm" variant="outline">
          <Link href={pageHref(page - 1, params)}>Newer items</Link>
        </Button>
      )}
      {hasOlder && (
        <Button asChild size="sm" variant="outline" className="ml-auto">
          <Link href={pageHref(page + 1, params)}>Older items</Link>
        </Button>
      )}
    </nav>
  )
}

interface EmptyLibraryProps {
  readonly query: ContentQuery
  readonly params?: URLSearchParams
}

// Past the end comes first: it says nothing about the library or the filters.
function EmptyLibrary({ query, params }: EmptyLibraryProps): React.JSX.Element {
  if (query.page !== undefined) {
    return (
      <EmptyPanel
        icon={<ListVideo />}
        message="There are no items this far back"
        action={
          <Button asChild variant="outline">
            <Link href={pageHref(1, params)}>Go to the newest items</Link>
          </Button>
        }
      />
    )
  }
  const filtered = hasFilters(query)
  return (
    <EmptyPanel
      icon={<ListVideo />}
      message={filtered ? 'Nothing matches these filters' : 'No content synced yet'}
      description={
        filtered ? undefined : 'Your videos, VODs and clips appear here after the nightly sync.'
      }
      action={
        filtered && (
          <Button asChild variant="outline">
            <Link href={clearFiltersHref(params ?? new URLSearchParams())}>Clear filters</Link>
          </Button>
        )
      }
    />
  )
}

export interface ContentLibraryProps {
  readonly rows: readonly ContentRow[]
  readonly query: ContentQuery
  /** The request's search params, so every link keeps its siblings. */
  readonly params?: URLSearchParams
  /** The filtered library holds items older than `rows`. */
  readonly truncated?: boolean
}

/**
 * The `/content` surface: heading, platform and type filters, then the table and
 * its page links — or an empty state that says what holds nothing.
 * Purely presentational; the page has already run the query.
 */
export function ContentLibrary({
  rows,
  query,
  params,
  truncated = false,
}: ContentLibraryProps): React.JSX.Element {
  const page = query.page ?? 1
  const hasOlder = truncated && page < MAX_CONTENT_PAGE
  const windowed = rows.length > 0 && (page > 1 || truncated)
  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">Content</h1>
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
          <FilterNav
            label="Filter by platform"
            filter="platform"
            options={PLATFORM_OPTIONS}
            active={query.platform}
            params={params}
          />
          <FilterNav
            label="Filter by type"
            filter="type"
            options={TYPE_OPTIONS}
            active={query.type}
            params={params}
          />
        </div>
        {windowed && (
          <p className="text-sm text-muted-foreground">{windowNotice(page, rows.length)}</p>
        )}
      </header>

      {rows.length > 0 ? (
        <ContentTable rows={rows} query={query} params={params} />
      ) : (
        <EmptyLibrary query={query} params={params} />
      )}

      {windowed && <PageNav page={page} hasOlder={hasOlder} params={params} />}
    </div>
  )
}
