import { ArrowDown, ArrowUp, Minus } from 'lucide-react'
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/lib/ui'
import { Sparkline } from '@/components/ui/chart/sparkline'
import { SERIES_COLOR } from '@/components/ui/chart/series-color'
import type { CardPlatform, MetricView, PlatformCardData } from '@/components/dashboard/serialize'
import { DELTA_FORMAT, NUMBER_FORMAT } from '@/lib/format'
import { PLATFORM_LABEL } from '@/lib/platform-labels'
import type { LiveStatus } from '@/lib/metrics/live'

const TREND_ICON_SIZE = 14

// Seven digits run into the next column on a 1024px screen.
const COMPACT_FROM = 1_000_000
const COMPACT_FORMAT = new Intl.NumberFormat('en-US', {
  notation: 'compact',
  maximumFractionDigits: 2,
})

/** "999,999", then "12.35M". The charts below read out the exact figure. */
function formatHeadline(value: number): string {
  return (value < COMPACT_FROM ? NUMBER_FORMAT : COMPACT_FORMAT).format(value)
}

type TrendDirection = 'up' | 'down' | 'flat'

const TREND_ICON: Readonly<Record<TrendDirection, React.ElementType>> = {
  up: ArrowUp,
  down: ArrowDown,
  flat: Minus,
}

function trendDirection(delta: number): TrendDirection {
  if (delta > 0) return 'up'
  if (delta < 0) return 'down'
  return 'flat'
}

interface MetricBlockProps {
  readonly platform: CardPlatform
  readonly metric: MetricView
}

function MetricBlock({ platform, metric }: MetricBlockProps): React.JSX.Element {
  const direction = metric.delta === null ? null : trendDirection(metric.delta)
  const TrendIcon = direction === null ? null : TREND_ICON[direction]

  return (
    // A row on a phone, a column beside its siblings from sm up.
    <div className="flex items-center justify-between gap-4 sm:flex-col sm:items-stretch sm:justify-start sm:gap-2">
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="text-xs text-muted-foreground">{metric.label}</p>
        <p className="font-mono text-xl font-semibold text-foreground tabular-nums xl:text-2xl">
          {formatHeadline(metric.value)}
        </p>
        {metric.delta === null || TrendIcon === null ? (
          // A daily metric's value already IS the range; there is no first-vs-last
          // growth figure to put an arrow against (P-14).
          <p className="text-xs text-muted-foreground">Total in range</p>
        ) : (
          <p
            data-testid={`metric-trend-${metric.key}`}
            data-direction={direction}
            className="flex items-center gap-1 text-xs text-muted-foreground tabular-nums"
          >
            <TrendIcon aria-hidden="true" className="shrink-0" size={TREND_ICON_SIZE} />
            {`${DELTA_FORMAT.format(metric.delta)} in range`}
          </p>
        )}
      </div>
      <div className="w-28 shrink-0 sm:w-auto sm:border-t sm:border-border sm:pt-2">
        {/* P-7: Sparkline's root is height:100%, which resolves to zero in a
            parent with no definite height — this frame is what gives it one. */}
        <div data-testid={`metric-sparkline-${metric.key}`} className="h-8 w-full">
          <Sparkline points={metric.points} color={SERIES_COLOR[platform]} />
        </div>
      </div>
    </div>
  )
}

interface LiveBadgeProps {
  readonly live: LiveStatus | null
}

function LiveBadge({ live }: LiveBadgeProps): React.JSX.Element | null {
  if (live === null || !live.live) return null
  const label = live.ccv === undefined ? 'Live' : `Live, ${NUMBER_FORMAT.format(live.ccv)} watching`
  return (
    <Badge variant="outline" className="gap-1.5 py-0 font-medium">
      <span aria-hidden="true" className="relative flex size-2">
        <span className="absolute size-full rounded-full bg-primary opacity-75 motion-safe:animate-ping" />
        <span className="size-2 rounded-full bg-primary" />
      </span>
      {label}
    </Badge>
  )
}

export interface PlatformCardProps {
  readonly card: PlatformCardData
}

/**
 * One platform's headline numbers: each metric's current figure, how it moved
 * over the selected range, and a sparkline of the same window.
 */
export function PlatformCard({ card }: PlatformCardProps): React.JSX.Element {
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 p-4 pb-3">
        <div className="flex min-w-0 items-baseline gap-2">
          <span
            aria-hidden="true"
            className="size-2 shrink-0 self-center rounded-full"
            style={{ backgroundColor: SERIES_COLOR[card.platform] }}
          />
          <CardTitle className="text-sm">{card.title}</CardTitle>
          <CardDescription className="min-w-0 truncate text-xs">{card.handle}</CardDescription>
        </div>
        <LiveBadge live={card.live} />
      </CardHeader>
      {/* A linked platform can be silent while a sibling reports: the page's
          empty state only fires when the WHOLE series is empty, so this card
          has to speak for itself rather than render a header over nothing. */}
      {card.metrics.length === 0 ? (
        <CardContent className="p-4 pt-0">
          <p className="text-sm text-muted-foreground">
            {`No ${PLATFORM_LABEL[card.platform]} data for this range yet.`}
          </p>
        </CardContent>
      ) : (
        <CardContent className="grid gap-4 p-4 pt-0 sm:grid-cols-3">
          {card.metrics.map((metric) => (
            <MetricBlock key={metric.key} platform={card.platform} metric={metric} />
          ))}
        </CardContent>
      )}
    </Card>
  )
}
