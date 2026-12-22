import Link from 'next/link'
import { ListVideo } from 'lucide-react'
import { Button, EmptyState } from '@/lib/ui'
import { ContentTable } from '@/components/dashboard/content-table'
import { CONTENT_TYPE_LABEL } from '@/lib/content-labels'
import {
  CONTENT_LIST_LIMIT,
  clearFiltersHref,
  filterHref,
  hasFilters,
  type ContentFilterKey,
  type ContentQuery,
} from '@/lib/content-query'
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

// With both filters set there is nothing left to narrow by, so nothing is offered.
function truncatedNotice({ platform, type }: ContentQuery): string {
  const shown = `Showing the ${CONTENT_LIST_LIMIT} most recently published`
  if (platform !== undefined && type !== undefined) {
    return `${shown} matches. Sorting ranks only these.`
  }
  const narrower =
    platform !== undefined ? 'type' : type !== undefined ? 'platform' : 'platform or type'
  return `${shown} items. Sorting ranks only these; filter by ${narrower} to reach older ones.`
}

export interface ContentLibraryProps {
  readonly rows: readonly ContentRow[]
  readonly query: ContentQuery
  /** The request's search params, so every link keeps its siblings. */
  readonly params?: URLSearchParams
  /** `listContent` left older items out of `rows`. */
  readonly truncated?: boolean
}

/**
 * The `/content` surface: heading, platform and type filters, then the table —
 * or an empty state that says whether the library or the filter is empty.
 * Purely presentational; the page has already run the query.
 */
export function ContentLibrary({
  rows,
  query,
  params,
  truncated = false,
}: ContentLibraryProps): React.JSX.Element {
  const filtered = hasFilters(query)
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
        {truncated && <p className="text-sm text-muted-foreground">{truncatedNotice(query)}</p>}
      </header>

      {rows.length > 0 ? (
        <ContentTable rows={rows} query={query} params={params} />
      ) : (
        // The CTA is a sibling, not EmptyState's `renderCta`: this is a Server
        // Component and EmptyState is a client reference, so a function prop
        // would fail Flight serialization at request time
        // (tests/unit/rsc-boundary.test.ts guards it).
        <div className="flex flex-col items-center gap-4 pb-16">
          <EmptyState
            className="pb-0"
            icon={<ListVideo />}
            message={
              filtered
                ? 'Nothing matches these filters.'
                : 'No content synced yet. Your videos, VODs and clips appear here after the nightly sync.'
            }
          />
          {filtered && (
            <Button asChild variant="outline">
              <Link href={clearFiltersHref(params ?? new URLSearchParams())}>Clear filters</Link>
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
