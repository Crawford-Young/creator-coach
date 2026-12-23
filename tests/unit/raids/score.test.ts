// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  compareRanked,
  scoreCandidate,
  type RankedChannel,
  type ScorableChannel,
} from '@/lib/raids/score'

const NOW = new Date('2026-12-22T20:00:00Z')
const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
const OWN = { viewers: 100, gameId: '32399' }

function ago(ms: number): Date {
  return new Date(NOW.getTime() - ms)
}

/** Nothing about this channel scores: other category, far too big, not followed. */
function channel(overrides: Partial<ScorableChannel> = {}): ScorableChannel {
  return {
    viewers: 5000,
    gameId: '1',
    startedAt: ago(2 * HOUR_MS),
    isFollowed: false,
    lastRaidAt: null,
    lastIncomingRaid: null,
    ...overrides,
  }
}

function labels(overrides: Partial<ScorableChannel>, own: typeof OWN | null = OWN): string[] {
  return scoreCandidate(channel(overrides), own, NOW).chips.map((chip) => chip.label)
}

describe('scoreCandidate: factors', () => {
  it('starts at 50 when nothing applies', () => {
    expect(scoreCandidate(channel(), OWN, NOW).score).toBe(50)
  })

  it('adds 30 for the same category', () => {
    expect(scoreCandidate(channel({ gameId: '32399' }), OWN, NOW).score).toBe(80)
  })

  it('does not match two channels that both have no category', () => {
    const own = { viewers: 100, gameId: '' }
    expect(scoreCandidate(channel({ gameId: '' }), own, NOW).score).toBe(50)
  })

  it.each([
    // viewers against 100 of your own: 25 from 0.3x to 1.5x, linear to 0 at 0.1x and 5x.
    [5, 0],
    [10, 0],
    [15, 6],
    [20, 13],
    [30, 25],
    [100, 25],
    [150, 25],
    [325, 13],
    [500, 0],
    [501, 0],
  ])('size fit: %i viewers against 100 is worth %i', (viewers, points) => {
    expect(scoreCandidate(channel({ viewers }), OWN, NOW).score).toBe(50 + points)
  })

  it.each([0, 1])('takes 10 for %i viewers, in place of the size fit', (viewers) => {
    const own = { viewers: 1, gameId: '' }
    expect(scoreCandidate(channel({ viewers }), own, NOW).score).toBe(40)
  })

  it('counts your own zero viewers as one', () => {
    const own = { viewers: 0, gameId: '' }
    const result = scoreCandidate(channel({ viewers: 3 }), own, NOW)
    expect(result.sizeRatio).toBe(3)
    expect(result.score).toBe(50 + 14)
  })

  it('adds 15 for a followed channel', () => {
    expect(scoreCandidate(channel({ isFollowed: true }), OWN, NOW).score).toBe(65)
  })

  it.each([
    [0, 30],
    [7 * DAY_MS, 30],
    [7 * DAY_MS + 1, 50],
  ])('takes 20 for a raid %i ms ago, up to seven days', (age, score) => {
    expect(scoreCandidate(channel({ lastRaidAt: ago(age) }), OWN, NOW).score).toBe(score)
  })

  it.each([
    [0, 70],
    [14 * DAY_MS, 70],
    [14 * DAY_MS + 1, 50],
  ])('adds 20 for a raid from them %i ms ago, up to fourteen days', (age, score) => {
    const lastIncomingRaid = { receivedAt: ago(age), viewers: 12 }
    expect(scoreCandidate(channel({ lastIncomingRaid }), OWN, NOW).score).toBe(score)
  })

  it.each([
    [6 * HOUR_MS, 50],
    [6 * HOUR_MS + 1, 45],
  ])('takes 5 once uptime passes six hours (%i ms)', (uptime, score) => {
    expect(scoreCandidate(channel({ startedAt: ago(uptime) }), OWN, NOW).score).toBe(score)
  })

  it('adds the factors up', () => {
    const everything = channel({
      viewers: 100,
      gameId: '32399',
      isFollowed: true,
      lastRaidAt: ago(DAY_MS),
      startedAt: ago(7 * HOUR_MS),
    })
    expect(scoreCandidate(everything, OWN, NOW).score).toBe(50 + 30 + 25 + 15 - 20 - 5)
  })

  it('offline: ignores category and size, including the near-empty penalty', () => {
    const result = scoreCandidate(channel({ viewers: 1, isFollowed: true }), null, NOW)
    expect(result.score).toBe(65)
    expect(result.sizeRatio).toBeNull()
  })

  it('reports the size ratio while live', () => {
    expect(scoreCandidate(channel({ viewers: 42 }), OWN, NOW).sizeRatio).toBe(0.42)
  })
})

describe('scoreCandidate: chips', () => {
  it('shows the three heaviest factors, heaviest first', () => {
    const chips = scoreCandidate(
      channel({
        viewers: 100,
        gameId: '32399',
        isFollowed: true,
        lastRaidAt: ago(3 * DAY_MS),
        startedAt: ago(7 * HOUR_MS),
      }),
      OWN,
      NOW,
    ).chips
    expect(chips).toEqual([
      { kind: 'category', tone: 'positive', label: 'Same category' },
      { kind: 'size', tone: 'positive', label: 'Similar size to you' },
      { kind: 'raid', tone: 'negative', label: 'You started a raid here 3 days ago' },
    ])
  })

  it('adds a neutral uptime chip only to reach two', () => {
    expect(scoreCandidate(channel({ isFollowed: true }), OWN, NOW).chips).toEqual([
      { kind: 'followed', tone: 'positive', label: 'You follow them' },
      { kind: 'uptime', tone: 'neutral', label: 'Live for 2 h' },
    ])
    expect(labels({ isFollowed: true, gameId: '32399' })).toEqual([
      'Same category',
      'You follow them',
    ])
  })

  it('never shows two uptime chips', () => {
    expect(labels({ startedAt: ago(7 * HOUR_MS) })).toEqual(['Live for 7 h, may end soon'])
  })

  it.each([
    [20, 'Smaller than you'],
    [200, 'Bigger than you'],
    [1, 'Almost no viewers'],
  ])('names the size of %i viewers against 100: %s', (viewers, label) => {
    expect(labels({ viewers })).toContain(label)
  })

  it.each([
    [0, 'You started a raid here less than a day ago'],
    [-1000, 'You started a raid here less than a day ago'],
    [DAY_MS, 'You started a raid here 1 day ago'],
    [2 * DAY_MS, 'You started a raid here 2 days ago'],
  ])('dates a raid from %i ms ago: %s', (age, label) => {
    expect(labels({ lastRaidAt: ago(age) })).toContain(label)
  })

  it.each([
    [0, 12, 'Raided you less than a day ago (12 viewers)'],
    [-1000, 0, 'Raided you less than a day ago (0 viewers)'],
    [DAY_MS - 1, 1, 'Raided you less than a day ago (1 viewer)'],
    [DAY_MS, 1, 'Raided you 1 day ago (1 viewer)'],
    [2 * DAY_MS, 1234, 'Raided you 2 days ago (1,234 viewers)'],
  ])('dates a raid from them %i ms ago with %i viewers: %s', (age, viewers, label) => {
    const lastIncomingRaid = { receivedAt: ago(age), viewers }
    expect(scoreCandidate(channel({ lastIncomingRaid }), OWN, NOW).chips[0]).toEqual({
      kind: 'incoming_raid',
      tone: 'positive',
      label,
    })
  })

  it.each([
    [25 * 60_000, 'Live for 25 min'],
    [-5000, 'Live for 0 min'],
    [HOUR_MS, 'Live for 1 h'],
  ])('writes an uptime of %i ms as "%s"', (uptime, label) => {
    expect(labels({ startedAt: ago(uptime) })).toEqual([label])
  })
})

describe('compareRanked', () => {
  const row = (score: number, viewers: number, broadcasterId: string): RankedChannel => ({
    score,
    viewers,
    broadcasterId,
  })

  it('orders by score, then viewers, then id, whatever order the rows arrive in', () => {
    const ranked = [row(80, 5, '9'), row(65, 40, '3'), row(65, 12, '10'), row(65, 12, '2')]
    const [a, b, c, d] = ranked as [RankedChannel, RankedChannel, RankedChannel, RankedChannel]
    for (const input of [
      [a, b, c, d],
      [d, c, b, a],
      [c, a, d, b],
      [b, d, a, c],
    ]) {
      expect([...input].sort(compareRanked)).toEqual(ranked)
    }
  })

  it('treats a row as equal to itself', () => {
    expect(compareRanked(row(1, 1, '1'), row(1, 1, '1'))).toBe(0)
  })
})

describe('size wording', () => {
  it.each([
    [0.31, 'Smaller than you'],
    [0.49, 'Smaller than you'],
    [0.5, 'Similar size to you'],
    [1.5, 'Similar size to you'],
    [1.51, 'Bigger than you'],
  ])('at %s times your viewers says "%s"', (ratio, label) => {
    const viewers = 1000 * ratio
    const { chips } = scoreCandidate(channel({ viewers }), { ...OWN, viewers: 1000 }, NOW)
    expect(chips.find((chip) => chip.kind === 'size')?.label).toBe(label)
  })
})
