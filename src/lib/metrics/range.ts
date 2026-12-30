import { z } from 'zod'

// Pure range vocabulary, deliberately free of any import that reaches server
// env. `@/lib/metrics/query` imports `@/db` (and therefore the mongodb
// driver), so a component that needs a range VALUE — the picker's preset
// list, the default — cannot import it from there without dragging the driver
// into the client bundle. Types are erased and would have been safe; values
// are not. tests/unit/metrics/range.test.ts pins the import allowlist.

export type RangePreset = '7d' | '30d' | '90d' | 'all'

export const RANGE_PRESETS = ['7d', '30d', '90d', 'all'] as const satisfies readonly RangePreset[]

/** Per the approved W2 mock. */
export const DEFAULT_RANGE: RangePreset = '90d'

/**
 * A single item's drill-down default. An item's numbers move fastest in its
 * first weeks, and a 90-day window would flatten a fresh upload's chart into
 * the days before it existed.
 */
export const DEFAULT_ITEM_RANGE: RangePreset = '30d'

/**
 * The searchParam the range travels in. Read by the page that parses it and by
 * `rangeHref` that writes it — one literal, so a rename cannot leave a picker
 * that still renders and highlights while setting a param nobody reads.
 */
export const RANGE_PARAM = 'range'

/** One UTC day. Here because this module is pure: any surface can import it. */
export const MS_PER_DAY = 86400000
const DAY_KEY_LENGTH = 10 // 'YYYY-MM-DD'

const RANGE_DAYS: Record<Exclude<RangePreset, 'all'>, number> = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
}

const rangeSchema = z.enum(RANGE_PRESETS)

/**
 * Narrows an untrusted `?range=` searchParam, in the shape `URLSearchParams`
 * hands it over: the param's first value, or `null` when it is absent.
 * Anything the enum rejects — absent or misspelled — reads as "no opinion" and
 * gets `fallback` — the surface's own default — rather than an error page.
 *
 * A repeated `?range=7d&range=30d` is FIRST-WINS ('7d'), not a fallback to the
 * default: `URLSearchParams.get` has already chosen before this sees anything,
 * so the array form a raw searchParams object can produce never reaches here.
 */
export function parseRange(
  value: string | null | undefined,
  fallback: RangePreset = DEFAULT_RANGE,
): RangePreset {
  const parsed = rangeSchema.safeParse(value)
  return parsed.success ? parsed.data : fallback
}

/**
 * A query-only href selecting `preset`, keeping the current pathname. Sibling
 * params in `current` survive — a bare `?range=x` would drop a sort or a page
 * cursor the moment any surface carried one. The caller's params are copied,
 * never mutated.
 */
export function rangeHref(preset: RangePreset, current?: URLSearchParams): string {
  const next = new URLSearchParams(current)
  next.set(RANGE_PARAM, preset)
  return `?${next.toString()}`
}

/**
 * Inclusive lower bound for a range's `capturedAt` filter; null = unbounded.
 * The start of a UTC day, so the time of day never cuts a reading off. It is
 * one day further back than the preset, because a range can end yesterday (see
 * `rangeDayKeys`); the query drops that day again when it ends today.
 */
export function rangeStart(range: RangePreset, now: Date): Date | null {
  if (range === 'all') return null
  return new Date(utcMidnight(now) - (RANGE_DAYS[range] + 1) * MS_PER_DAY)
}

/** The UTC day, as snapshots' days are keyed. */
export function toDayKey(epochMs: number): string {
  return new Date(epochMs).toISOString().slice(0, DAY_KEY_LENGTH)
}

function utcMidnight(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
}

/**
 * The full day axis a chart draws, ascending, one key per UTC day with no
 * gaps — `toChartPoints` turns a day the series never mentions into a null
 * point rather than dropping it.
 *
 * A bounded preset of N days ends on today and starts on the day N days
 * before, which is what today is compared with: a '7d' axis is 8 days wide,
 * '30d' is 31, '90d' is 91. With `endsYesterday` (today's reading has not
 * arrived yet, `rangeEndsYesterday`) both ends move back a day, so the same N
 * days of change are shown whatever time the page is opened. A per-day amount
 * covers the last N of these days, without the first.
 *
 * 'all' runs from the earliest of `presentDays` to today; an empty series
 * there yields an empty axis. `now` must be the instant the series was queried
 * with, or the two can fall either side of a UTC midnight.
 */
export function rangeDayKeys(
  range: RangePreset,
  now: Date,
  presentDays: readonly string[],
  endsYesterday = false,
): string[] {
  let end = utcMidnight(now)
  let start: number
  if (range === 'all') {
    if (presentDays.length === 0) return []
    // Day keys sort lexicographically because they are zero-padded ISO dates.
    start = Date.parse(`${[...presentDays].sort()[0]}T00:00:00.000Z`)
  } else {
    if (endsYesterday) end -= MS_PER_DAY
    start = end - RANGE_DAYS[range] * MS_PER_DAY
  }

  const keys: string[] = []
  for (let day = start; day <= end; day += MS_PER_DAY) {
    keys.push(toDayKey(day))
  }
  return keys
}
