'use client'

import { line as d3Line } from 'd3-shape'
import { segmentSeries, type ChartPoint } from '@/components/ui/chart/segment'
import { makeScales } from '@/components/ui/chart/scales'

const DEFAULT_WIDTH = 120
const DEFAULT_HEIGHT = 32
const STROKE_WIDTH = 2
const LONE_POINT_SIZE = 4
const EMPTY_STATE_STROKE_WIDTH = 1
const EMPTY_STATE_DASH = '2,2'

export interface SparklineProps {
  readonly points: readonly ChartPoint[]
  readonly color: string
  readonly width?: number
  readonly height?: number
}

// Fixed viewBox + CSS width:100% — never measured (happy-dom, and browsers
// pre-layout, both report a zero getBoundingClientRect for an unmounted-sized
// element), so the SVG always has real geometry to draw into.
export function Sparkline(props: SparklineProps): React.JSX.Element {
  const width = props.width ?? DEFAULT_WIDTH
  const height = props.height ?? DEFAULT_HEIGHT
  const viewBox = `0 0 ${width} ${height}`
  const style = { width: '100%', height: '100%' }

  const segments = segmentSeries(props.points)

  // No points and all-null points are the same story to a reader — this window
  // has nothing to draw — so they get the same dashed baseline. Testing the
  // SEGMENTS rather than the points is what covers both: `segmentSeries` never
  // emits a segment for a gap.
  if (segments.length === 0) {
    return (
      <svg
        aria-hidden="true"
        viewBox={viewBox}
        preserveAspectRatio="none"
        className="overflow-visible"
        style={style}
      >
        <line
          x1={0}
          y1={height / 2}
          x2={width}
          y2={height / 2}
          stroke="var(--border)"
          vectorEffect="non-scaling-stroke"
          strokeWidth={EMPTY_STATE_STROKE_WIDTH}
          strokeDasharray={EMPTY_STATE_DASH}
        />
      </svg>
    )
  }

  const { x, y } = makeScales(segments, width, height, 'extent')
  // segmentSeries only ever pushes points with v !== null into a segment
  // (a null point closes the current segment instead) — the `as number`
  // casts below reflect that invariant, not an unchecked assumption.
  const line = d3Line<ChartPoint>()
    .x((point) => x(point.t))
    .y((point) => y(point.v as number))

  return (
    <svg
      aria-hidden="true"
      viewBox={viewBox}
      preserveAspectRatio="none"
      className="overflow-visible"
      style={style}
    >
      {segments.map((segment, index) => (
        <path
          key={index}
          // segmentSeries never emits an empty segment, so d3's line() always
          // has a point to draw and never returns null; a `?? ''` fallback
          // would be an untestable branch.
          d={line(segment) as string}
          fill="none"
          stroke={props.color}
          // The box is stretched to its column. The stroke must not be, and a
          // circle would turn into an oval, so a lone reading is a zero-length
          // path whose round cap draws the dot.
          strokeWidth={segment.length === 1 ? LONE_POINT_SIZE : STROKE_WIDTH}
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </svg>
  )
}
