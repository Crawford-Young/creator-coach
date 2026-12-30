import Link from 'next/link'
import { ArrowLeft, CalendarClock, ExternalLink } from 'lucide-react'
import { Badge, Button, EmptyPanel } from '@/lib/ui'
import { ItemThumbnail } from '@/components/dashboard/item-thumbnail'
import { PlatformLabel } from '@/components/dashboard/platform-label'
import { RangePicker } from '@/components/dashboard/range-picker'
import { toChartPoints } from '@/components/ui/chart/segment'
import { hasSeriesColor } from '@/components/ui/chart/series-color'
import { TrendChart, type TrendSeries } from '@/components/ui/chart/trend-chart'
import { CONTENT_TYPE_LABEL, contentTitle } from '@/lib/content-labels'
import { listHref } from '@/lib/content-query'
import { DATE_FORMAT } from '@/lib/format'
import { PLATFORM_LABEL } from '@/lib/platform-labels'
import { rangeEndsYesterday } from '@/lib/metrics/deltas'
import { rangeDayKeys, type RangePreset } from '@/lib/metrics/range'
import type { ContentDetail } from '@/lib/metrics/content-item'
import type { DayMetrics } from '@/lib/metrics/query'

// Rendered at up to 320x180 (16:9), 280 wide beside the title; the source is
// filled at twice that so a 2x display stays sharp — next/image scales it per
// density from there.
const THUMBNAIL_DISPLAY = { width: 320, height: 180 } as const
const THUMBNAIL_SOURCE = { width: 640, height: 360 } as const
const ICON_SIZE = 16
const SECONDS_PER_MINUTE = 60
const SECONDS_PER_HOUR = 3600
const CLOCK_PAD = 2

interface ItemMetric {
  readonly key: string
  readonly label: string
}

// Only keys a connector writes at item scope: Twitch reports views and
// nothing else for a VOD or clip (twitch.ts syncMetrics), and an always-empty
// Likes panel would read as "nobody liked it".
const ITEM_METRICS: Readonly<Record<TrendSeries['id'], readonly ItemMetric[]>> = {
  twitch: [{ key: 'views', label: 'Views' }],
  youtube: [
    { key: 'views', label: 'Views' },
    { key: 'likes', label: 'Likes' },
    { key: 'comments', label: 'Comments' },
  ],
}

interface ItemChart {
  readonly key: string
  readonly title: string
  readonly series: TrendSeries
}

function pad(value: number): string {
  return String(value).padStart(CLOCK_PAD, '0')
}

/** `m:ss` under an hour, `h:mm:ss` from an hour up — how players print it. */
function formatDuration(totalSec: number): string {
  const hours = Math.floor(totalSec / SECONDS_PER_HOUR)
  const minutes = Math.floor((totalSec % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE)
  const seconds = totalSec % SECONDS_PER_MINUTE
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`
}

/**
 * One single-series chart per metric the item's platform reports, each on the
 * full range axis so an unrecorded day is a gap. A platform with no series
 * token (TikTok, Instagram — P-18) gets no charts rather than unpainted ones.
 */
function toItemCharts(
  item: ContentDetail,
  series: readonly DayMetrics[],
  rangeDays: readonly string[],
): ItemChart[] {
  const platform = item.platform
  if (!hasSeriesColor(platform)) return []
  return ITEM_METRICS[platform].map((metric) => ({
    key: metric.key,
    title: metric.label,
    series: {
      id: platform,
      label: metric.label,
      points: toChartPoints(series, platform, metric.key, rangeDays),
    },
  }))
}

export interface ItemDetailProps {
  readonly item: ContentDetail
  readonly series: readonly DayMetrics[]
  readonly range: RangePreset
  /** The request's search params: the range picker and the way back keep them. */
  readonly params?: URLSearchParams
  /** The request's instant; the page owns the clock, as on the Overview. */
  readonly now: number
}

/**
 * The `/content/[id]` drill-down: the item's header (thumbnail, title,
 * platform, type, dates, a link out) and one trend chart per metric its
 * platform reports. Purely presentational — the page has already run both
 * queries — and URL-driven like the Overview: the range picker is links.
 */
export function ItemDetail({
  item,
  series,
  range,
  params,
  now,
}: ItemDetailProps): React.JSX.Element {
  const rangeDays = rangeDayKeys(
    range,
    new Date(now),
    series.map((point) => point.day),
    rangeEndsYesterday(series, new Date(now)),
  )
  const charts = toItemCharts(item, series, rangeDays)
  const hasReadings = charts.some((chart) => chart.series.points.some((point) => point.v !== null))

  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <div>
        {/* Pulled left so the arrow, not the button's padding, lines up with the page. */}
        <Button asChild size="sm" variant="ghost" className="-ml-3">
          <Link href={listHref(params)}>
            <ArrowLeft aria-hidden="true" size={ICON_SIZE} />
            Back to content
          </Link>
        </Button>
      </div>

      {/* Side by side only from lg: next to the sidebar a tablet leaves the title 160px. */}
      <header className="grid gap-4 lg:grid-cols-[280px_1fr] lg:gap-6">
        <ItemThumbnail
          url={item.thumbnailUrl}
          display={THUMBNAIL_DISPLAY}
          source={THUMBNAIL_SOURCE}
          className="w-full max-w-80 rounded-md"
        />
        <div className="flex min-w-0 flex-col items-start gap-3">
          <h1 className="max-w-full text-2xl font-semibold tracking-tight break-words text-foreground">
            {contentTitle(item.title, item.type)}
          </h1>
          <div className="flex flex-wrap items-center gap-3 text-sm text-foreground">
            <PlatformLabel platform={item.platform} />
            <Badge variant="secondary">{CONTENT_TYPE_LABEL[item.type]}</Badge>
          </div>
          <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
            <div className="flex gap-2">
              <dt className="text-muted-foreground">Published</dt>
              <dd className="text-foreground">
                <time dateTime={item.publishedAt.toISOString()}>
                  {DATE_FORMAT.format(item.publishedAt)}
                </time>
              </dd>
            </div>
            {item.durationSec !== undefined && (
              <div className="flex gap-2">
                <dt className="text-muted-foreground">Duration</dt>
                <dd className="font-mono text-foreground tabular-nums">
                  <time dateTime={`PT${item.durationSec}S`}>
                    {formatDuration(item.durationSec)}
                  </time>
                </dd>
              </div>
            )}
          </dl>
          <Button asChild variant="outline" size="sm">
            <a href={item.url} target="_blank" rel="noopener noreferrer">
              Watch on {PLATFORM_LABEL[item.platform]}
              <span className="sr-only"> (opens in a new tab)</span>
              <ExternalLink aria-hidden="true" size={ICON_SIZE} />
            </a>
          </Button>
        </div>
      </header>

      <section aria-labelledby="item-metrics-heading" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 id="item-metrics-heading" className="text-lg font-semibold text-foreground">
            Metrics
          </h2>
          <RangePicker active={range} params={params} />
        </div>

        {hasReadings ? (
          // A last chart with no neighbour takes the whole row.
          <div className="grid gap-4 lg:grid-cols-2 lg:[&>:last-child:nth-child(odd)]:col-span-2">
            {charts.map((chart) => (
              <TrendChart
                key={chart.key}
                title={chart.title}
                series={[chart.series]}
                range={range}
              />
            ))}
          </div>
        ) : (
          <EmptyPanel
            icon={<CalendarClock />}
            message={range === 'all' ? 'No metric history yet' : 'No readings in this range'}
            description={
              range === 'all'
                ? 'Nothing has been recorded for this item yet. Each nightly sync adds a reading.'
                : 'A longer range may have some.'
            }
          />
        )}
      </section>
    </div>
  )
}
