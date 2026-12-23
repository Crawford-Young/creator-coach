import { describe, expect, it } from 'vitest'
import {
  formatRange,
  overlapRanges,
  planWeek,
  resolveTimeZone,
  slotRanges,
  type TimeRange,
  type WeeklySlot,
  WEEKDAYS,
} from '@/lib/collab/overlap'

const NEW_YORK = 'America/New_York'
const LONDON = 'Europe/London'

function range(start: string, end: string): TimeRange {
  return { startMs: Date.parse(start), endMs: Date.parse(end) }
}

function iso({ startMs, endMs }: TimeRange): readonly [string, string] {
  return [new Date(startMs).toISOString(), new Date(endMs).toISOString()]
}

function slotsIn(slots: readonly WeeklySlot[], now: string, timeZone: string): string[] {
  const week = planWeek(new Date(now), timeZone)
  return overlapRanges(
    slotRanges(slots, week, timeZone),
    slotRanges(slots, week, timeZone),
    week,
  ).map((found) => iso(found).join(' '))
}

describe('resolveTimeZone', () => {
  it.each([
    [NEW_YORK, NEW_YORK],
    [' Asia/Tokyo ', 'Asia/Tokyo'],
    ['utc', 'UTC'],
    ['EST', NEW_YORK],
    ['edt', NEW_YORK],
    ['Eastern', NEW_YORK],
    ['Eastern  Time', NEW_YORK],
    ['US Eastern Standard Time', NEW_YORK],
    ['ct', 'America/Chicago'],
    ['Central time', 'America/Chicago'],
    ['MST', 'America/Denver'],
    ['mountain', 'America/Denver'],
    ['PT', 'America/Los_Angeles'],
    ['Pacific Daylight Time', 'America/Los_Angeles'],
    // Intl alone reads BST as Bangladesh.
    ['BST', LONDON],
    ['GMT', LONDON],
    ['CEST', 'Europe/Paris'],
    ['AEDT', 'Australia/Sydney'],
  ])('reads %o as %s', (text, zone) => {
    expect(resolveTimeZone(text)).toBe(zone)
  })

  it.each([
    ['europe/london', LONDON],
    ['AMERICA/NEW_YORK', NEW_YORK],
    // Intl answers Asia/Calcutta and Europe/Kiev, which are the old names.
    ['asia/kolkata', 'Asia/Kolkata'],
    ['Asia/Kolkata', 'Asia/Kolkata'],
    ['europe/KYIV', 'Europe/Kyiv'],
    ['africa/dar_es_salaam', 'Africa/Dar_es_Salaam'],
    ['america/port-au-prince', 'America/Port-au-Prince'],
    ['us/eastern', 'US/Eastern'],
    ['etc/utc', 'UTC'],
  ])('writes the region %o as %s', (text, zone) => {
    expect(resolveTimeZone(text)).toBe(zone)
  })

  // Intl takes the last three, but not as what the writer meant or said.
  it.each(['', ' ', 'Narnia', 'GMT/BST', 'London time', 'IST', 'HST', '+05:00'])(
    'does not guess at %o',
    (text) => {
      expect(resolveTimeZone(text)).toBeNull()
    },
  )
})

describe('planWeek', () => {
  it('covers the seven full local days that start tomorrow', () => {
    // 23:30 on Mon 2 Mar in New York, already Tuesday in UTC.
    expect(iso(planWeek(new Date('2026-03-03T04:30:00Z'), NEW_YORK))).toEqual([
      '2026-03-03T05:00:00.000Z',
      // The clocks go forward on Sun 8 Mar, so the last midnight is an hour earlier in UTC.
      '2026-03-10T04:00:00.000Z',
    ])
  })
})

describe('weekly slots across a clock change', () => {
  const evening: readonly WeeklySlot[] = [
    { day: 'saturday', start: '19:00', end: '22:00' },
    { day: 'sunday', start: '19:00', end: '22:00' },
  ]

  it('keeps the local hour when the clocks go forward', () => {
    expect(slotsIn(evening, '2026-03-05T12:00:00Z', NEW_YORK)).toEqual([
      '2026-03-08T00:00:00.000Z 2026-03-08T03:00:00.000Z',
      '2026-03-08T23:00:00.000Z 2026-03-09T02:00:00.000Z',
    ])
  })

  it('keeps the local hour when the clocks go back', () => {
    expect(slotsIn(evening, '2026-10-29T12:00:00Z', NEW_YORK)).toEqual([
      '2026-10-31T23:00:00.000Z 2026-11-01T02:00:00.000Z',
      '2026-11-02T00:00:00.000Z 2026-11-02T03:00:00.000Z',
    ])
  })

  it('loses the skipped hour from a slot that crosses it', () => {
    const night: readonly WeeklySlot[] = [{ day: 'saturday', start: '23:00', end: '04:00' }]
    expect(slotsIn(night, '2026-03-05T12:00:00Z', NEW_YORK)).toEqual([
      '2026-03-08T04:00:00.000Z 2026-03-08T08:00:00.000Z',
    ])
  })

  it('gains the repeated hour in a slot that crosses it', () => {
    const night: readonly WeeklySlot[] = [{ day: 'saturday', start: '23:00', end: '04:00' }]
    expect(slotsIn(night, '2026-10-29T12:00:00Z', NEW_YORK)).toEqual([
      '2026-11-01T03:00:00.000Z 2026-11-01T09:00:00.000Z',
    ])
  })

  it('moves a time inside the skipped hour forward', () => {
    const slot: readonly WeeklySlot[] = [{ day: 'sunday', start: '02:30', end: '05:00' }]
    expect(slotsIn(slot, '2026-03-05T12:00:00Z', NEW_YORK)).toEqual([
      '2026-03-08T07:30:00.000Z 2026-03-08T09:00:00.000Z',
    ])
  })

  it('drops a slot the skipped hour leaves nothing of', () => {
    const slot: readonly WeeklySlot[] = [{ day: 'sunday', start: '02:45', end: '03:15' }]
    expect(slotsIn(slot, '2026-03-05T12:00:00Z', NEW_YORK)).toEqual([])
  })

  it('starts at the first of two equal local times', () => {
    const slot: readonly WeeklySlot[] = [{ day: 'sunday', start: '01:30', end: '03:00' }]
    expect(slotsIn(slot, '2026-10-29T12:00:00Z', NEW_YORK)).toEqual([
      '2026-11-01T05:30:00.000Z 2026-11-01T08:00:00.000Z',
    ])
  })

  it('follows a zone that changes on another date', () => {
    // London changes on 29 Mar, three weeks after New York.
    const slot: readonly WeeklySlot[] = [
      { day: 'saturday', start: '19:00', end: '21:00' },
      { day: 'sunday', start: '19:00', end: '21:00' },
    ]
    expect(slotsIn(slot, '2026-03-27T12:00:00Z', LONDON)).toEqual([
      '2026-03-28T19:00:00.000Z 2026-03-28T21:00:00.000Z',
      '2026-03-29T18:00:00.000Z 2026-03-29T20:00:00.000Z',
    ])
  })
})

describe('slots crossing midnight', () => {
  // Wed 14 Jan 2026.
  const now = '2026-01-14T12:00:00Z'

  it('shows one whole slot when it starts today, on the coming week instead', () => {
    const slot: readonly WeeklySlot[] = [{ day: 'wednesday', start: '22:00', end: '01:00' }]
    expect(slotsIn(slot, now, LONDON)).toEqual([
      '2026-01-21T22:00:00.000Z 2026-01-22T01:00:00.000Z',
    ])
  })

  it('ends a slot written as ending at midnight on the next day', () => {
    const slot: readonly WeeklySlot[] = [{ day: 'friday', start: '21:00', end: '00:00' }]
    expect(slotsIn(slot, now, LONDON)).toEqual([
      '2026-01-16T21:00:00.000Z 2026-01-17T00:00:00.000Z',
    ])
  })

  it('finds the overlap after midnight of a slot that started the evening before', () => {
    const week = planWeek(new Date(now), LONDON)
    const own = slotRanges([{ day: 'friday', start: '22:00', end: '02:00' }], week, LONDON)
    const theirs = [range('2026-01-17T00:30:00Z', '2026-01-17T05:00:00Z')]
    expect(overlapRanges(own, theirs, week).map(iso)).toEqual([
      ['2026-01-17T00:30:00.000Z', '2026-01-17T02:00:00.000Z'],
    ])
  })
})

describe('overlapRanges', () => {
  const week = range('2026-01-15T00:00:00Z', '2026-01-22T00:00:00Z')

  it('joins touching and nested streams before comparing, in any order', () => {
    const own = [
      range('2026-01-16T20:00:00Z', '2026-01-16T22:00:00Z'),
      range('2026-01-16T18:00:00Z', '2026-01-16T20:00:00Z'),
      range('2026-01-16T18:30:00Z', '2026-01-16T19:00:00Z'),
    ]
    const theirs = [range('2026-01-16T19:00:00Z', '2026-01-16T21:00:00Z')]
    expect(overlapRanges(own, theirs, week).map(iso)).toEqual([
      ['2026-01-16T19:00:00.000Z', '2026-01-16T21:00:00.000Z'],
    ])
    expect(overlapRanges(theirs, own, week)).toEqual(overlapRanges(own, theirs, week))
  })

  it('keeps every separate overlap in time order', () => {
    const own = [range('2026-01-16T10:00:00Z', '2026-01-16T20:00:00Z')]
    const theirs = [
      range('2026-01-16T18:00:00Z', '2026-01-16T23:00:00Z'),
      range('2026-01-16T09:00:00Z', '2026-01-16T11:00:00Z'),
    ]
    expect(overlapRanges(own, theirs, week).map(iso)).toEqual([
      ['2026-01-16T10:00:00.000Z', '2026-01-16T11:00:00.000Z'],
      ['2026-01-16T18:00:00.000Z', '2026-01-16T20:00:00.000Z'],
    ])
  })

  it('finds nothing when one stream ends as the other starts, or outside the week', () => {
    const own = [range('2026-01-16T10:00:00Z', '2026-01-16T12:00:00Z')]
    expect(
      overlapRanges(own, [range('2026-01-16T12:00:00Z', '2026-01-16T14:00:00Z')], week),
    ).toEqual([])
    const nextWeek = [range('2026-01-22T10:00:00Z', '2026-01-22T12:00:00Z')]
    expect(overlapRanges(nextWeek, nextWeek, week)).toEqual([])
  })
})

describe('hours already running when the week starts', () => {
  // Wed 14 Jan 2026, so the week is Thu 15 to Wed 21.
  const now = '2026-01-14T12:00:00Z'

  it('counts round-the-clock hours as the whole week', () => {
    const always = WEEKDAYS.map((day): WeeklySlot => ({ day, start: '00:00', end: '00:00' }))
    expect(slotsIn(always, now, LONDON)).toEqual([
      '2026-01-15T00:00:00.000Z 2026-01-22T00:00:00.000Z',
    ])
  })

  it('counts a long stream from the start of the week', () => {
    const week = planWeek(new Date(now), LONDON)
    const long = [range('2026-01-13T00:00:00Z', '2026-01-17T00:00:00Z')]
    expect(overlapRanges(long, long, week).map(iso)).toEqual([
      ['2026-01-15T00:00:00.000Z', '2026-01-17T00:00:00.000Z'],
    ])
  })

  it.each([
    [
      'a one-off at the start and a longer stream across the end',
      [range('2026-01-14T22:00:00Z', '2026-01-15T02:00:00Z')],
      [range('2026-01-21T21:00:00Z', '2026-01-22T02:00:00Z')],
      ['2026-01-15T00:00:00.000Z 2026-01-15T02:00:00.000Z'],
      ['2026-01-21T21:00:00.000Z 2026-01-22T00:00:00.000Z'],
    ],
    [
      'an hour at the start and a stream a minute past the end',
      [range('2026-01-14T23:00:00Z', '2026-01-15T01:00:00Z')],
      [range('2026-01-21T20:00:00Z', '2026-01-22T00:01:00Z')],
      ['2026-01-15T00:00:00.000Z 2026-01-15T01:00:00.000Z'],
      ['2026-01-21T20:00:00.000Z 2026-01-22T00:00:00.000Z'],
    ],
    [
      'a shorter stream across the end',
      [range('2026-01-14T20:00:00Z', '2026-01-16T00:00:00Z')],
      [range('2026-01-21T23:00:00Z', '2026-01-22T01:00:00Z')],
      ['2026-01-15T00:00:00.000Z 2026-01-16T00:00:00.000Z'],
      ['2026-01-21T23:00:00.000Z 2026-01-22T00:00:00.000Z'],
    ],
  ])('lists both, cut to the week: %s', (_case, early, late, first, second) => {
    const week = planWeek(new Date(now), LONDON)
    const both = [...early, ...late]
    expect(overlapRanges(both, both, week).map((found) => iso(found).join(' '))).toEqual([
      ...first,
      ...second,
    ])
  })

  it('lists a long weekly run once, whole', () => {
    const slots = WEEKDAYS.flatMap((day): WeeklySlot[] =>
      day === 'monday'
        ? [
            { day, start: '00:00', end: '14:00' },
            { day, start: '15:00', end: '00:00' },
          ]
        : [{ day, start: '00:00', end: '00:00' }],
    )
    const week = planWeek(new Date(now), LONDON)
    const ranges = slotRanges(slots, week, LONDON)
    const found = overlapRanges(ranges, ranges, week)
    expect(found.map((item) => iso(item).join(' '))).toEqual([
      '2026-01-19T15:00:00.000Z 2026-01-26T14:00:00.000Z',
    ])
    expect(found.map((item) => formatRange(item, LONDON, week))).toEqual(['Mon 3 pm–Mon 2 pm'])
  })

  it.each([
    // London's clocks go forward at 1 am on Sun 29 Mar 2026, and back on Sun 25 Oct.
    ['forward', '2026-03-27T12:00:00Z'],
    ['back', '2026-10-23T12:00:00Z'],
  ])('lists a weekly stream once when the clocks go %s inside it', (_way, today) => {
    const slots: readonly WeeklySlot[] = [{ day: 'friday', start: '22:00', end: '03:00' }]
    // The week is Sat to Fri, so Friday's stream is running as it starts.
    expect(slotsIn(slots, today, LONDON)).toHaveLength(1)
  })

  it('does not join streams whose times move against the clock change', () => {
    // The week is an hour short, and next Friday's stream ends an hour later.
    const week = planWeek(new Date('2026-03-27T12:00:00Z'), LONDON)
    const plans = [
      range('2026-03-27T22:00:00Z', '2026-03-28T02:00:00Z'),
      range('2026-04-03T22:00:00Z', '2026-04-04T03:00:00Z'),
    ]
    expect(overlapRanges(plans, plans, week).map(iso)).toEqual([
      ['2026-03-28T00:00:00.000Z', '2026-03-28T02:00:00.000Z'],
      ['2026-04-03T22:00:00.000Z', '2026-04-03T23:00:00.000Z'],
    ])
  })
})

describe('the listed hours against the shared ones', () => {
  const HOUR_MS = 3_600_000
  const HALF_HOUR_MS = HOUR_MS / 2
  const week = planWeek(new Date('2026-01-14T12:00:00Z'), LONDON)
  const HALF_HOURS = (week.endMs - week.startMs) / HALF_HOUR_MS

  /** A fixed sequence of numbers below a limit, so a failure can be repeated. */
  function numbers(seed: number): (limit: number) => number {
    let state = seed
    return (limit) => {
      state = (state * 48_271) % 2_147_483_647
      return state % limit
    }
  }

  const clock = (halfHour: number): string =>
    `${String(Math.floor(halfHour / 2)).padStart(2, '0')}:${halfHour % 2 === 0 ? '00' : '30'}`

  /** Weekly slots, some long, and up to three one-off streams around the week's edges. */
  function schedule(next: (limit: number) => number): TimeRange[] {
    const slots = WEEKDAYS.flatMap((day): WeeklySlot[] => {
      const count = next(3)
      return Array.from({ length: count }, () => ({
        day,
        start: clock(next(48)),
        end: clock(next(48)),
      }))
    })
    const oneOffs = Array.from({ length: next(4) }, () => {
      const edge = next(2) === 0 ? week.startMs : week.endMs
      const startMs = edge + (next(96) - 48) * HALF_HOUR_MS
      return { startMs, endMs: startMs + (1 + next(60)) * HALF_HOUR_MS }
    })
    return [...slotRanges(slots, week, LONDON), ...oneOffs]
  }

  /** Counted half hour by half hour, without joining or cutting anything. */
  function sharedMs(own: readonly TimeRange[], theirs: readonly TimeRange[]): number {
    const isOn = (ranges: readonly TimeRange[], atMs: number): boolean =>
      ranges.some(({ startMs, endMs }) => startMs <= atMs && atMs < endMs)
    let total = 0
    for (let index = 0; index < HALF_HOURS; index += 1) {
      const atMs = week.startMs + index * HALF_HOUR_MS
      if (isOn(own, atMs) && isOn(theirs, atMs)) total += HALF_HOUR_MS
    }
    return total
  }

  const listedMs = (found: readonly TimeRange[]): number =>
    found.reduce((total, { startMs, endMs }) => total + endMs - startMs, 0)

  it('are the same, and never more than the week, whatever the schedules', () => {
    const wrong: number[] = []
    for (let seed = 1; seed <= 300; seed += 1) {
      const next = numbers(seed)
      const own = schedule(next)
      const theirs = next(3) === 0 ? own : schedule(next)
      const listed = listedMs(overlapRanges(own, theirs, week))
      if (listed !== sharedMs(own, theirs) || listed > week.endMs - week.startMs) wrong.push(seed)
    }
    expect(wrong).toEqual([])
  })
})

describe('formatRange', () => {
  it.each([
    ['2026-01-15T05:00:00Z', '2026-01-22T05:00:00Z'],
    // The week the clocks go forward is an hour short.
    ['2026-03-05T05:00:00Z', '2026-03-12T04:00:00Z'],
  ])('writes the whole week from %s as "all week"', (start, end) => {
    expect(formatRange(range(start, end), NEW_YORK, range(start, end))).toBe('all week')
  })

  it('does not call a week an hour short of whole "all week"', () => {
    const week = range('2026-01-15T00:00:00Z', '2026-01-22T00:00:00Z')
    const found = range('2026-01-15T01:00:00Z', '2026-01-22T00:00:00Z')
    expect(formatRange(found, 'UTC', week)).toBe('Thu 1 am–Thu 12 am')
  })

  it.each([
    ['2026-01-20T19:00:00Z', '2026-01-20T22:00:00Z', 'Tue 7–10 pm'],
    ['2026-01-20T11:00:00Z', '2026-01-20T14:00:00Z', 'Tue 11 am–2 pm'],
    ['2026-01-20T19:30:00Z', '2026-01-20T22:00:00Z', 'Tue 7:30–10 pm'],
    ['2026-01-20T22:00:00Z', '2026-01-21T01:00:00Z', 'Tue 10 pm–1 am'],
    // Both ends in the same half of the day, but on different days.
    ['2026-01-20T22:00:00Z', '2026-01-21T21:00:00Z', 'Tue 10 pm–9 pm'],
    ['2026-01-20T19:00:00Z', '2026-01-21T20:00:00Z', 'Tue 7 pm–Wed 8 pm'],
  ])('writes %s to %s as %s', (start, end, text) => {
    expect(formatRange(range(start, end), 'UTC')).toBe(text)
  })

  it('writes the hours of the given time zone', () => {
    const found = range('2026-01-21T00:00:00Z', '2026-01-21T03:00:00Z')
    expect(formatRange(found, NEW_YORK)).toBe('Tue 7–10 pm')
  })
})
