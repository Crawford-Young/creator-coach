// Pure: no env, database or driver import, so client code may import it.

const SECOND_MS = 1000
const MINUTE_MS = 60 * SECOND_MS
const DAY_MS = 24 * 60 * MINUTE_MS
const DAYS_PER_WEEK = 7
const WEEK_MS = DAYS_PER_WEEK * DAY_MS
/** Words in region names that are written in capitals. */
const INITIALISMS: ReadonlySet<string> = new Set(['us', 'act', 'nsw', 'lhi'])
const TIME_PATTERN = /^(\d{2}):(\d{2})$/

/** In `Date.getUTCDay()` order. */
export const WEEKDAYS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const

export type Weekday = (typeof WEEKDAYS)[number]

export interface TimeRange {
  readonly startMs: number
  readonly endMs: number
}

/** Local wall-clock times, "HH:MM". An end at or before the start is on the next day. */
export interface WeeklySlot {
  readonly day: Weekday
  readonly start: string
  readonly end: string
}

/**
 * What people type for a time zone, by the region it means. Intl reads some of
 * these as somewhere else: BST is Bangladesh to it, and EST has no summer time.
 * IST is left out, because India, Ireland and Israel all use it.
 */
const COMMON_ZONES: ReadonlyMap<string, string> = new Map(
  Object.entries({
    UTC: ['utc'],
    'America/New_York': ['et', 'est', 'edt', 'eastern'],
    'America/Chicago': ['ct', 'cst', 'cdt', 'central'],
    'America/Denver': ['mt', 'mst', 'mdt', 'mountain'],
    'America/Los_Angeles': ['pt', 'pst', 'pdt', 'pacific'],
    'Europe/London': ['gmt', 'bst'],
    'Europe/Paris': ['cet', 'cest'],
    'Australia/Sydney': ['aest', 'aedt'],
  }).flatMap(([zone, names]) => names.map((name) => [name, zone] as const)),
)

/**
 * A region name as it is written. Intl takes it in any case and answers in the
 * right one, but answers a renamed region with its old name (Asia/Calcutta for
 * Asia/Kolkata), so those are capitalised here instead.
 */
function regionName(typed: string, resolved: string): string {
  if (resolved === 'UTC' || resolved.toLowerCase() === typed.toLowerCase()) return resolved
  return typed
    .toLowerCase()
    .replace(/[a-z]+/g, (word) =>
      INITIALISMS.has(word) ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1),
    )
}

/** The IANA zone some free text means, or null when that would be a guess. */
export function resolveTimeZone(text: string): string | null {
  const zone = text.trim()
  if (!zone.includes('/')) {
    const name = zone.toLowerCase().replace(/^us\s+|(\s+(standard|daylight))?\s+time$/g, '')
    return COMMON_ZONES.get(name) ?? null
  }
  try {
    const format = new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return regionName(zone, format.resolvedOptions().timeZone)
  } catch {
    return null
  }
}

/** The local wall clock at an instant, written as if it were UTC. */
function toLocalMs(instantMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(instantMs)
  const read = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((part) => part.type === type)?.value)
  return Date.UTC(
    read('year'),
    read('month') - 1,
    read('day'),
    read('hour'),
    read('minute'),
    read('second'),
  )
}

/**
 * The instant a wall clock shows a local time. Of two equal local times (clocks
 * going back) it is the first; a skipped one (clocks going forward) moves on by
 * the length of the gap.
 */
function toInstantMs(localMs: number, timeZone: string): number {
  const offsetNear = (nearMs: number): number => toLocalMs(nearMs, timeZone) - nearMs
  const before = localMs - offsetNear(localMs - DAY_MS)
  const after = localMs - offsetNear(localMs + DAY_MS)
  const isShown = (instantMs: number): boolean => toLocalMs(instantMs, timeZone) === localMs
  return !isShown(before) && isShown(after) ? after : before
}

function localMidnightMs(instantMs: number, timeZone: string): number {
  return Math.floor(toLocalMs(instantMs, timeZone) / DAY_MS) * DAY_MS
}

/** The seven full local days starting tomorrow, so every weekday appears once. */
export function planWeek(now: Date, timeZone: string): TimeRange {
  const today = localMidnightMs(now.getTime(), timeZone)
  return {
    startMs: toInstantMs(today + DAY_MS, timeZone),
    endMs: toInstantMs(today + (DAYS_PER_WEEK + 1) * DAY_MS, timeZone),
  }
}

/** Milliseconds since local midnight; NaN for anything that is not a time of day. */
export function timeOfDayMs(time: string): number {
  const [, hours, minutes] = TIME_PATTERN.exec(time) ?? []
  const totalMs = (Number(hours) * 60 + Number(minutes)) * MINUTE_MS
  return Number(minutes) < 60 && totalMs < DAY_MS ? totalMs : NaN
}

/**
 * Weekly slots as instants. A week either side is included, and a day more, so
 * that a long run of them around one edge of the week can be compared with the
 * same run around the other.
 */
export function slotRanges(
  slots: readonly WeeklySlot[],
  week: TimeRange,
  timeZone: string,
): TimeRange[] {
  const margin = DAYS_PER_WEEK + 1
  const firstDay = localMidnightMs(week.startMs, timeZone) - margin * DAY_MS
  const ranges: TimeRange[] = []
  for (let index = 0; index < DAYS_PER_WEEK + 2 * margin; index += 1) {
    const midnight = firstDay + index * DAY_MS
    const weekday = WEEKDAYS[new Date(midnight).getUTCDay()]
    for (const slot of slots) {
      if (slot.day !== weekday) continue
      const start = timeOfDayMs(slot.start)
      const end = timeOfDayMs(slot.end)
      const startMs = toInstantMs(midnight + start, timeZone)
      const endMs = toInstantMs(midnight + end + (end <= start ? DAY_MS : 0), timeZone)
      if (startMs < endMs) ranges.push({ startMs, endMs })
    }
  }
  return ranges
}

function mergeRanges(ranges: readonly TimeRange[]): TimeRange[] {
  const merged: TimeRange[] = []
  for (const range of [...ranges].sort((a, b) => a.startMs - b.startMs)) {
    const last = merged.at(-1)
    if (last && range.startMs <= last.endMs) {
      merged[merged.length - 1] = { ...last, endMs: Math.max(last.endMs, range.endMs) }
    } else {
      merged.push(range)
    }
  }
  return merged
}

/** Whether two windows are the same hours of the week, one week apart. */
function isWeekLater(early: TimeRange, late: TimeRange, week: TimeRange): boolean {
  // How much longer than seven days the week is. In a week whose clocks change,
  // the same local time can be off by that much, and only in that direction.
  const driftMs = week.endMs - week.startMs - WEEK_MS
  const isWeekApart = (fromMs: number, toMs: number): boolean => {
    const offMs = toMs - fromMs - WEEK_MS
    return offMs === 0 || offMs === driftMs
  }
  return isWeekApart(early.startMs, late.startMs) && isWeekApart(early.endMs, late.endMs)
}

/**
 * When both are streaming inside the week, in time order. A window running past
 * either edge is cut to the week, with one exception: when the windows at the two
 * edges are the same weekly stream, it is listed once, whole, where it starts.
 */
export function overlapRanges(
  own: readonly TimeRange[],
  theirs: readonly TimeRange[],
  week: TimeRange,
): TimeRange[] {
  const mergedTheirs = mergeRanges(theirs)
  const shared = mergeRanges(own)
    .flatMap((a) =>
      mergedTheirs.map((b) => ({
        startMs: Math.max(a.startMs, b.startMs),
        endMs: Math.min(a.endMs, b.endMs),
      })),
    )
    .filter(({ startMs, endMs }) => startMs < endMs)
  const early = shared.find(({ startMs, endMs }) => startMs < week.startMs && endMs > week.startMs)
  const late = shared.find(({ startMs, endMs }) => startMs < week.endMs && endMs > week.endMs)
  const whole = early && late && isWeekLater(early, late, week) ? late : undefined
  return shared
    .filter((range) => range !== early || whole === undefined)
    .map((range) =>
      range === whole
        ? range
        : {
            startMs: Math.max(range.startMs, week.startMs),
            endMs: Math.min(range.endMs, week.endMs),
          },
    )
    .filter(({ startMs, endMs }) => startMs < endMs)
}

interface ClockTime {
  readonly weekday: string
  readonly hour: string
  readonly period: string
}

function clockTime(instantMs: number, timeZone: string): ClockTime {
  const local = new Date(toLocalMs(instantMs, timeZone))
  const minutes = local.getUTCMinutes()
  const hour = local.getUTCHours() % 12 || 12
  return {
    weekday: local.toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short' }),
    hour: minutes === 0 ? `${hour}` : `${hour}:${String(minutes).padStart(2, '0')}`,
    period: local.getUTCHours() < 12 ? 'am' : 'pm',
  }
}

/**
 * For example "Tue 7–10 pm" or "Tue 10 pm–1 am", in the given time zone, and
 * "all week" for a range that covers the whole of the week given.
 */
export function formatRange(
  { startMs, endMs }: TimeRange,
  timeZone: string,
  week?: TimeRange,
): string {
  if (week && startMs <= week.startMs && endMs >= week.endMs) return 'all week'
  const start = clockTime(startMs, timeZone)
  const end = clockTime(endMs, timeZone)
  const until = `${end.hour} ${end.period}`
  if (endMs - startMs >= DAY_MS) {
    return `${start.weekday} ${start.hour} ${start.period}–${end.weekday} ${until}`
  }
  const isSameHalfDay = start.period === end.period && start.weekday === end.weekday
  const from = isSameHalfDay ? start.hour : `${start.hour} ${start.period}`
  return `${start.weekday} ${from}–${until}`
}
