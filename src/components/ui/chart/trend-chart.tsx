'use client'

import { useCallback, useRef, useState } from 'react'
import type { ScaleLinear } from 'd3-scale'
import { line as d3Line } from 'd3-shape'
import { segmentSeries, type ChartPoint } from '@/components/ui/chart/segment'
import { makeScales, TICK_COUNT } from '@/components/ui/chart/scales'
import { nearestPoint } from '@/components/ui/chart/nearest'
import { SERIES_COLOR } from '@/components/ui/chart/series-color'
import { DATE_FORMAT, NUMBER_FORMAT } from '@/lib/format'
import { Card } from '@/lib/ui'
import { cn } from '@/lib/utils'
import type { RangePreset } from '@/lib/metrics/range'

// Drawn at this width until the browser has measured the real one.
const FALLBACK_WIDTH = 640
const CHART_HEIGHT = 180
const MARGIN_TOP = 8
const MARGIN_RIGHT = 16
const MARGIN_BOTTOM = 28
const MIN_MARGIN_LEFT = 56
const PLOT_HEIGHT = CHART_HEIGHT - MARGIN_TOP - MARGIN_BOTTOM

const SERIES_STROKE_WIDTH = 2
const RULE_STROKE_WIDTH = 1
const LONE_POINT_RADIUS = 3
const MARKER_RADIUS = 4
const MARKER_RING_WIDTH = 2
const Y_TICK_COUNT = 4
const AXIS_FONT_SIZE = 11
// Geist Mono is 0.6em wide; rounded up so a wider fallback font still fits.
const AXIS_CHAR_WIDTH = 7
const Y_LABEL_GAP = 8
const DAY_MS = 86_400_000
const YEAR_DAYS = 365
const X_LABEL_GAP = 20
const LEGEND_MIN_SERIES = 2

const GAP_LABEL = '—'
const ONE_DAY_NOTE = 'One day of readings in this range. A line needs two in a row.'

interface DayStyle {
  /** How a tick names its day. */
  readonly tick: Intl.DateTimeFormat
  /** How the reading, the slider and the table name a day. */
  readonly day: Intl.DateTimeFormat
  /** Room one tick label needs, so ticks thin out instead of colliding. */
  readonly tickSpacing: number
  /** As wide as the longest day, so the values beside it stay put. */
  readonly dayClass: string
}

const MONTH_DAY_FORMAT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  month: 'short',
  day: 'numeric',
})

// Widest labels: "Dec 31".
const SHORT_DAYS: DayStyle = {
  tick: MONTH_DAY_FORMAT,
  day: MONTH_DAY_FORMAT,
  tickSpacing: 56,
  dayClass: 'min-w-[6ch]',
}

// Widest labels: "Dec 2026" and "Dec 31, 2026". From a year up d3 ticks on the
// first of a month, so a tick can leave the day out.
const DAYS_WITH_YEAR: DayStyle = {
  tick: new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', year: 'numeric' }),
  day: DATE_FORMAT,
  tickSpacing: 72,
  dayClass: 'min-w-[12ch]',
}

export interface TrendSeries {
  readonly id: 'twitch' | 'youtube'
  readonly label: string
  readonly points: readonly ChartPoint[]
}

export interface TrendChartProps {
  readonly title: string
  readonly series: readonly TrendSeries[]
  readonly range: RangePreset
  readonly formatValue?: (value: number) => string
}

interface SeriesReading {
  readonly series: TrendSeries
  readonly value: number
}

function formatCount(value: number): string {
  return NUMBER_FORMAT.format(value)
}

/** From a year up the same month and day comes round again, so the year is needed. */
function dayStyle(days: readonly number[]): DayStyle {
  const spanDays = (days[days.length - 1] - days[0]) / DAY_MS
  return spanDays >= YEAR_DAYS ? DAYS_WITH_YEAR : SHORT_DAYS
}

function valueAt(entry: TrendSeries, t: number): number | null {
  const point = entry.points.find((candidate) => candidate.t === t)
  return point === undefined ? null : point.v
}

/** Every day any series mentions, ascending — the shared row axis. */
function collectDays(series: readonly TrendSeries[]): number[] {
  const days = new Set<number>()
  for (const entry of series) {
    for (const point of entry.points) days.add(point.t)
  }
  return [...days].sort((a, b) => a - b)
}

function readingsAt(series: readonly TrendSeries[], t: number): SeriesReading[] {
  const readings: SeriesReading[] = []
  for (const entry of series) {
    const value = valueAt(entry, t)
    if (value !== null) readings.push({ series: entry, value })
  }
  return readings
}

/**
 * The single ascending track the crosshair snaps to: one point per day that at
 * least one series has a real reading for, valued by how many series reported
 * it. Concatenating the per-series segments instead would interleave two
 * ascending runs into a non-monotonic list, and `nearestPoint`'s binary search
 * requires ascending time.
 */
function hoverTrack(series: readonly TrendSeries[], days: readonly number[]): ChartPoint[] {
  return days.map((t) => ({ t, v: readingsAt(series, t).length })).filter((point) => point.v > 0)
}

/** Where a key moves the crosshair to, or null for a key the chart ignores. */
function steppedIndex(key: string, from: number, last: number): number | null {
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowDown':
      return Math.max(0, from - 1)
    case 'ArrowRight':
    case 'ArrowUp':
      return Math.min(last, from + 1)
    case 'Home':
      return 0
    case 'End':
      return last
    default:
      return null
  }
}

/** As many of the ticks as fit with room for their labels, always the last one. */
function thinTicks(ticks: readonly Date[], x: (tick: Date) => number, spacing: number): Date[] {
  // Not even: a step of two days restarts at the end of a month.
  const gaps = ticks.slice(1).map((tick, index) => x(tick) - x(ticks[index]))
  const every = Math.max(1, Math.ceil(spacing / Math.min(...gaps)))
  return ticks.filter((_, index) => (ticks.length - 1 - index) % every === 0)
}

/** Characters the widest value of a series takes, so its box can hold any day. */
function valueLength(entry: TrendSeries, formatValue: (value: number) => string): number {
  return Math.max(
    GAP_LABEL.length,
    ...entry.points.map((point) => (point.v === null ? 0 : formatValue(point.v).length)),
  )
}

/**
 * Gridline values. Counts have no halves, so a small count's axis skips the
 * fractions d3 would otherwise put between 0 and 1.
 */
function yTicks(y: ScaleLinear<number, number>, wholeNumbers: boolean): number[] {
  const ticks = y.ticks(Y_TICK_COUNT)
  return wholeNumbers ? ticks.filter(Number.isInteger) : ticks
}

/** The middle of the tallest band of the plot with no dot in it. */
function clearHeight(dots: readonly number[]): number {
  const edges = [0, ...dots, PLOT_HEIGHT].sort((a, b) => a - b)
  const bands = edges.slice(1).map((end, index) => ({ size: end - edges[index], end }))
  const tallest = bands.reduce((best, band) => (band.size > best.size ? band : best))
  return tallest.end - tallest.size / 2
}

/**
 * A dated line chart that sizes its drawing to the box it is given, so axis
 * text stays the same size on a phone and a wide screen. The plot is a slider
 * over the days that have a reading: hover, touch and the arrow keys all move
 * the same crosshair, and the line above the plot reads that day out. At rest
 * it reads the latest.
 *
 * One y-axis rule for every chart: the axis fits the data, rounded out to a
 * labelled gridline at both ends. It does not start at zero unless the data
 * does, because a follower count moving 12,000 to 12,080 would draw flat.
 */
export function TrendChart(props: TrendChartProps): React.JSX.Element {
  const [activeDay, setActiveDay] = useState<number | null>(null)
  const [width, setWidth] = useState(FALLBACK_WIDTH)
  const slider = useRef<HTMLDivElement | null>(null)
  const dayBeforeTouch = useRef<number | null>(null)
  const measure = useCallback((node: HTMLDivElement): (() => void) => {
    slider.current = node
    const observer = new ResizeObserver(([entry]) => {
      // Zero while hidden; a plot with a negative width would draw backwards.
      if (entry.contentRect.width > 0) setWidth(entry.contentRect.width)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const days = collectDays(props.series)
  const track = hoverTrack(props.series, days)
  const formatValue = props.formatValue ?? formatCount

  if (track.length === 0) {
    return (
      <Card className="flex flex-col gap-3 p-4">
        <h3 className="text-sm font-medium text-foreground">{props.title}</h3>
        <p className="py-8 text-center text-sm text-muted-foreground">
          No data for this range yet.
        </p>
      </Card>
    )
  }

  const style = dayStyle(days)
  const plotted = props.series.map((entry) => ({
    entry,
    segments: segmentSeries(entry.points),
  }))
  // The x axis spans every day the caller handed over, gaps included — the same
  // `days` the sr-only table below enumerates. Left to the segment extent it
  // would span only the days carrying a reading, so a range whose ingest starts
  // late would draw identically at every preset and the picker would look dead.
  const { x, y } = makeScales(
    plotted.flatMap((item) => item.segments),
    width,
    PLOT_HEIGHT,
    [days[0], days[days.length - 1]],
  )
  // Rounded to the ticks this chart actually draws; the scale's own rounding is
  // finer, which let a line dip below the lowest gridline.
  y.nice(Y_TICK_COUNT)
  const wholeNumbers = props.series.every((entry) =>
    entry.points.every((point) => point.v === null || Number.isInteger(point.v)),
  )
  const yLabels = yTicks(y, wholeNumbers).map((tick) => ({ tick, label: formatValue(tick) }))
  // The labels decide how much room is left for the lines.
  const marginLeft = Math.max(
    MIN_MARGIN_LEFT,
    ...yLabels.map(({ label }) => label.length * AXIS_CHAR_WIDTH + Y_LABEL_GAP),
  )
  const plotWidth = width - marginLeft - MARGIN_RIGHT
  x.range([0, plotWidth])
  // Over a few days d3 also ticks at noon, which would name the same day twice.
  const dayTicks = thinTicks(
    x.ticks(TICK_COUNT[props.range]).filter((tick) => tick.getTime() % DAY_MS === 0),
    x,
    style.tickSpacing,
  )

  // segmentSeries only ever pushes points with v !== null into a segment, so
  // the `as number` reflects that invariant rather than an unchecked guess.
  const line = d3Line<ChartPoint>()
    .x((point) => x(point.t))
    .y((point) => y(point.v as number))

  // Looked up rather than kept as a point: a range change can drop the day.
  const activeIndex = track.findIndex((point) => point.t === activeDay)
  const active = activeIndex === -1 ? null : track[activeIndex]
  const readings = active === null ? [] : readingsAt(props.series, active.t)
  const lastIndex = track.length - 1
  // Only one day in the days passed in has a reading: dots and no line, so the chart says why.
  const oneDay = track.length === 1
  const sliderIndex = active === null ? lastIndex : activeIndex
  const sliderDay = track[sliderIndex].t
  const sliderText = [
    style.day.format(sliderDay),
    ...readingsAt(props.series, sliderDay).map(
      (reading) => `${reading.series.label} ${formatValue(reading.value)}`,
    ),
  ].join(', ')

  function handlePointer(event: React.PointerEvent<SVGSVGElement>): void {
    const rect = event.currentTarget.getBoundingClientRect()
    // A browser reports an all-zero rect before layout, as happy-dom always
    // does; dividing by that width would seed every coordinate with NaN.
    if (rect.width === 0) return
    const plotX = ((event.clientX - rect.left) / rect.width) * width - marginLeft
    // The track is not empty here, so there is always a nearest point.
    setActiveDay((nearestPoint([track], x.invert(plotX).getTime()) as ChartPoint).t)
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
    // Alt+Left is the browser's Back; every other combination has an owner too.
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const next = steppedIndex(event.key, sliderIndex, lastIndex)
    if (next === null) return
    // The arrow keys would scroll the page as well.
    event.preventDefault()
    setActiveDay(track[next].t)
  }

  return (
    <Card className="flex flex-col gap-3 p-4">
      {/* The reading sits above the plot: a floating one covers the point it
          describes wherever the chart is narrow. It takes any spare height, so
          plots side by side line up. */}
      <div className="@container flex flex-1 flex-col gap-1">
        <h3 className="text-sm font-medium text-foreground">{props.title}</h3>
        <div data-testid="trend-reading" className="flex gap-3 text-xs">
          <p
            className={cn('shrink-0 font-mono text-muted-foreground tabular-nums', style.dayClass)}
          >
            {style.day.format(sliderDay)}
          </p>
          <ul
            aria-label="Chart series"
            className="flex min-w-0 flex-col gap-1 @sm:flex-row @sm:flex-wrap @sm:gap-x-4"
          >
            {props.series.map((entry) => {
              const value = valueAt(entry, sliderDay)
              return (
                <li key={entry.id} className="flex items-center gap-2">
                  {props.series.length >= LEGEND_MIN_SERIES && (
                    <>
                      <span
                        aria-hidden="true"
                        className="size-2 shrink-0 rounded-full"
                        style={{ backgroundColor: SERIES_COLOR[entry.id] }}
                      />
                      <span className="text-muted-foreground">{entry.label}</span>
                    </>
                  )}
                  {/* As wide as the widest day: a shorter value could unwrap the
                      line and move the plot under the pointer. */}
                  <span
                    className="font-mono font-medium text-foreground tabular-nums"
                    style={{ minWidth: `${valueLength(entry, formatValue)}ch` }}
                  >
                    {value === null ? GAP_LABEL : formatValue(value)}
                  </span>
                </li>
              )
            })}
          </ul>
        </div>
      </div>

      {/* The note sits beside the slider, not in it: a slider's children are
          not read out. */}
      <div className="relative">
        <div
          ref={measure}
          role="slider"
          tabIndex={0}
          aria-label={`${props.title}, by day`}
          aria-valuemin={0}
          aria-valuemax={lastIndex}
          aria-valuenow={sliderIndex}
          aria-valuetext={sliderText}
          onKeyDown={handleKeyDown}
          onFocus={() => setActiveDay(sliderDay)}
          onBlur={() => setActiveDay(null)}
          className="rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <svg
            aria-hidden="true"
            viewBox={`0 0 ${width} ${CHART_HEIGHT}`}
            // Vertical drags still scroll the page and pinches still zoom it; sideways
            // drags read the chart.
            className="block w-full touch-pan-y touch-pinch-zoom overflow-visible"
            style={{ height: CHART_HEIGHT }}
            onPointerDown={(event) => {
              dayBeforeTouch.current = activeDay
              handlePointer(event)
            }}
            onPointerMove={handlePointer}
            // The browser took the gesture over to scroll the page, so it was not a reading.
            onPointerCancel={() => setActiveDay(dayBeforeTouch.current)}
            // Focus keeps a finger's reading once it lifts, and a tap elsewhere
            // drops it. The browser focuses only after a tap, not after a drag.
            onPointerUp={(event) => {
              if (event.pointerType === 'touch') slider.current?.focus({ preventScroll: true })
            }}
            // Focus keeps a mouse's reading too, so the arrow keys go on from it.
            onPointerLeave={(event) => {
              const focused = document.activeElement === slider.current
              if (event.pointerType !== 'touch' && !focused) setActiveDay(null)
            }}
          >
            <g transform={`translate(${marginLeft},${MARGIN_TOP})`}>
              <g data-axis="y">
                {yLabels.map(({ tick, label }) => (
                  <g key={tick}>
                    <line
                      x1={0}
                      x2={plotWidth}
                      y1={y(tick)}
                      y2={y(tick)}
                      stroke="var(--border)"
                      strokeWidth={RULE_STROKE_WIDTH}
                    />
                    <text
                      x={-Y_LABEL_GAP}
                      y={y(tick)}
                      textAnchor="end"
                      dominantBaseline="middle"
                      fontSize={AXIS_FONT_SIZE}
                      className="font-mono"
                      fill="var(--muted-foreground)"
                    >
                      {label}
                    </text>
                  </g>
                ))}
              </g>

              <g data-axis="x">
                {dayTicks.map((tick) => (
                  <text
                    key={tick.getTime()}
                    x={x(tick)}
                    y={PLOT_HEIGHT + X_LABEL_GAP}
                    textAnchor="middle"
                    fontSize={AXIS_FONT_SIZE}
                    className="font-mono"
                    fill="var(--muted-foreground)"
                  >
                    {style.tick.format(tick)}
                  </text>
                ))}
              </g>

              {plotted.map((item) =>
                item.segments.map((segment, index) =>
                  segment.length === 1 ? (
                    <circle
                      key={`${item.entry.id}-${index}`}
                      cx={x(segment[0].t)}
                      cy={y(segment[0].v as number)}
                      r={oneDay ? MARKER_RADIUS : LONE_POINT_RADIUS}
                      fill={SERIES_COLOR[item.entry.id]}
                    />
                  ) : (
                    <path
                      key={`${item.entry.id}-${index}`}
                      // segmentSeries never emits an empty segment, so d3's line()
                      // always has a defined point and never returns null here; a
                      // `?? ''` fallback would be an unreachable branch.
                      d={line(segment) as string}
                      fill="none"
                      stroke={SERIES_COLOR[item.entry.id]}
                      strokeWidth={SERIES_STROKE_WIDTH}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  ),
                ),
              )}

              {active !== null && (
                <g>
                  <line
                    data-testid="trend-crosshair"
                    x1={x(active.t)}
                    x2={x(active.t)}
                    y1={0}
                    y2={PLOT_HEIGHT}
                    stroke="var(--muted-foreground)"
                    strokeWidth={RULE_STROKE_WIDTH}
                  />
                  {readings.map((reading) => (
                    <circle
                      key={reading.series.id}
                      cx={x(active.t)}
                      cy={y(reading.value)}
                      r={MARKER_RADIUS}
                      fill={SERIES_COLOR[reading.series.id]}
                      stroke="var(--card)"
                      strokeWidth={MARKER_RING_WIDTH}
                    />
                  ))}
                </g>
              )}
            </g>
          </svg>
        </div>
        {oneDay && (
          // Between the margins, so it never reaches the y labels.
          <div
            className="pointer-events-none absolute -translate-y-1/2 px-2 text-center"
            style={{
              top:
                MARGIN_TOP +
                clearHeight(
                  plotted.flatMap((item) => item.segments).map(([point]) => y(point.v as number)),
                ),
              left: `${(marginLeft / width) * 100}%`,
              right: `${(MARGIN_RIGHT / width) * 100}%`,
            }}
          >
            {/* Backed by the card, so no gridline strikes through it. */}
            <p className="mx-auto w-fit bg-card text-xs text-balance text-muted-foreground">
              {ONE_DAY_NOTE}
            </p>
          </div>
        )}
      </div>

      {/* On a wrapper: a table never gets narrower than its text, so sr-only on
          the table itself pushed small phones into scrolling sideways. */}
      <div className="sr-only">
        <table>
          <caption>{props.title}</caption>
          <thead>
            <tr>
              <th scope="col">Day</th>
              {props.series.map((entry) => (
                <th key={entry.id} scope="col">
                  {entry.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map((t) => (
              <tr key={t}>
                <th scope="row">{style.day.format(t)}</th>
                {props.series.map((entry) => {
                  const value = valueAt(entry, t)
                  return <td key={entry.id}>{value === null ? GAP_LABEL : formatValue(value)}</td>
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
