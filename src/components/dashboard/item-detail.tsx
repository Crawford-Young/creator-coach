import Image from 'next/image'
import Link from 'next/link'
import { ArrowLeft, ExternalLink } from 'lucide-react'
import { Badge, Button, Card, CardDescription, CardHeader, CardTitle } from '@/lib/ui'
import { RangePicker } from '@/components/dashboard/range-picker'
import { toChartPoints } from '@/components/ui/chart/segment'
import { hasSeriesColor, platformColor } from '@/components/ui/chart/series-color'
import { TrendChart, type TrendSeries } from '@/components/ui/chart/trend-chart'
import { CONTENT_TYPE_LABEL, contentTitle } from '@/lib/content-labels'
import { CONTENT_PATH } from '@/lib/content-query'
import { DATE_FORMAT } from '@/lib/format'
import { PLATFORM_LABEL } from '@/lib/platform-labels'
import { resolveThumbnail } from '@/lib/thumbnail'
import { rangeDayKeys, type RangePreset } from '@/lib/metrics/range'
import type { ContentDetail } from '@/lib/metrics/content-item'
import type { DayMetrics } from '@/lib/metrics/query'

// Rendered at 320x180 (16:9); the source is filled at twice that so a 2x
// display stays sharp — next/image scales it per density from there.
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

interface ThumbnailProps {
  readonly url: string | undefined
}

function Thumbnail({ url }: ThumbnailProps): React.JSX.Element {
  const src = resolveThumbnail(url, THUMBNAIL_SOURCE)
  // Decorative either way: the heading beside it names the item.
  if (src === null) {
    return (
      <span
        data-testid="thumbnail-placeholder"
        aria-hidden="true"
        className="block aspect-video w-full max-w-80 shrink-0 rounded-md bg-muted"
      />
    )
  }
  return (
    <Image
      src={src}
      alt=""
      width={THUMBNAIL_DISPLAY.width}
      height={THUMBNAIL_DISPLAY.height}
      className="aspect-video w-full max-w-80 shrink-0 rounded-md object-cover"
    />
  )
}

export interface ItemDetailProps {
  readonly item: ContentDetail
  readonly series: readonly DayMetrics[]
  readonly range: RangePreset
  /** The request's search params, so the range picker preserves its siblings. */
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
  )
  const charts = toItemCharts(item, series, rangeDays)
  const hasReadings = charts.some((chart) => chart.series.points.some((point) => point.v !== null))
  const platformLabel = PLATFORM_LABEL[item.platform]

  return (
    <div className="flex flex-col gap-8 p-6">
      <div>
        <Button asChild size="sm" variant="ghost">
          <Link href={CONTENT_PATH}>
            <ArrowLeft aria-hidden="true" size={ICON_SIZE} />
            Back to content
          </Link>
        </Button>
      </div>

      <header className="flex flex-col gap-6 md:flex-row md:items-start">
        <Thumbnail url={item.thumbnailUrl} />
        <div className="flex min-w-0 flex-col gap-4">
          <h1 className="text-3xl font-semibold tracking-tight break-words text-foreground">
            {contentTitle(item.title, item.type)}
          </h1>
          <div className="flex flex-wrap items-center gap-3 text-sm text-foreground">
            <span className="inline-flex items-center gap-2">
              <span
                data-testid="platform-dot"
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: platformColor(item.platform) }}
              />
              {platformLabel}
            </span>
            <Badge variant="secondary">{CONTENT_TYPE_LABEL[item.type]}</Badge>
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">Published</dt>
            <dd className="text-foreground">
              <time dateTime={item.publishedAt.toISOString()}>
                {DATE_FORMAT.format(item.publishedAt)}
              </time>
            </dd>
            {item.durationSec !== undefined && (
              <>
                <dt className="text-muted-foreground">Duration</dt>
                <dd className="font-mono text-foreground">
                  <time dateTime={`PT${item.durationSec}S`}>
                    {formatDuration(item.durationSec)}
                  </time>
                </dd>
              </>
            )}
          </dl>
          <div>
            <Button asChild variant="outline" size="sm">
              <a href={item.url} target="_blank" rel="noopener noreferrer">
                Watch on {platformLabel}
                <span className="sr-only"> (opens in a new tab)</span>
                <ExternalLink aria-hidden="true" size={ICON_SIZE} />
              </a>
            </Button>
          </div>
        </div>
      </header>

      <section aria-labelledby="item-metrics-heading" className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 id="item-metrics-heading" className="text-xl font-semibold text-foreground">
            Metrics
          </h2>
          <RangePicker active={range} params={params} />
        </div>

        {hasReadings ? (
          <div className="grid gap-8 xl:grid-cols-2">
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
          <Card>
            <CardHeader className="flex flex-col gap-2">
              <CardTitle>No metric history yet</CardTitle>
              <CardDescription>
                Nothing was recorded for this item in the selected range. Each nightly sync adds a
                reading.
              </CardDescription>
            </CardHeader>
          </Card>
        )}
      </section>
    </div>
  )
}
