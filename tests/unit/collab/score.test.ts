import { describe, expect, it } from 'vitest'
import {
  categoryKey,
  compareCollabs,
  scoreCollab,
  type CollabFacts,
  type OwnCollabFacts,
  type RankedCollab,
} from '@/lib/collab/score'

const HOUR_MS = 3_600_000

const OWN: OwnCollabFacts = { averageViewers: 40, categories: ['Hades II'], language: 'en' }

/** Nothing known, so nothing scored. */
const UNKNOWN: CollabFacts = {
  schedule: { status: 'unknown' },
  averageViewers: null,
  categories: [],
  language: '',
}

function chipLabels(facts: Partial<CollabFacts>, own: Partial<OwnCollabFacts> = {}): string[] {
  return scoreCollab({ ...UNKNOWN, ...facts }, { ...OWN, ...own }).chips.map((chip) => chip.label)
}

function points(facts: Partial<CollabFacts>, own: Partial<OwnCollabFacts> = {}): number {
  return scoreCollab({ ...UNKNOWN, ...facts }, { ...OWN, ...own }).score
}

describe('schedule', () => {
  it('scores more shared hours higher, up to six hours a week', () => {
    const hours = [1, 3, 6, 20].map((count) =>
      points({ schedule: { status: 'posted', overlapMs: count * HOUR_MS } }),
    )
    expect(hours).toEqual([7, 20, 40, 40])
  })

  it('counts a posted schedule that never overlaps against them', () => {
    expect(points({ schedule: { status: 'posted', overlapMs: 0 } })).toBe(-10)
    expect(chipLabels({ schedule: { status: 'posted', overlapMs: 0 } })).toEqual([
      'No shared stream hours',
    ])
  })

  it('never treats an unknown schedule as zero overlap', () => {
    expect(points({ schedule: { status: 'unknown' } })).toBe(0)
    expect(chipLabels({ schedule: { status: 'unknown' } })).toEqual([])
  })

  it('names the shared hours', () => {
    expect(chipLabels({ schedule: { status: 'posted', overlapMs: 3 * HOUR_MS } })).toEqual([
      '3 h a week at the same time',
    ])
    expect(chipLabels({ schedule: { status: 'posted', overlapMs: HOUR_MS / 2 } })).toEqual([
      'Under 1 h a week at the same time',
    ])
  })
})

describe('size', () => {
  it('gives full points within twice or half your size, none at eight times', () => {
    expect([20, 40, 80].map((averageViewers) => points({ averageViewers }))).toEqual([25, 25, 25])
    expect([5, 320, 2, 5000].map((averageViewers) => points({ averageViewers }))).toEqual([
      0, 0, 0, 0,
    ])
  })

  it('falls the same way for bigger and smaller channels', () => {
    expect(points({ averageViewers: 160 })).toBe(points({ averageViewers: 10 }))
    expect(points({ averageViewers: 160 })).toBe(13)
  })

  it('says how the size compares', () => {
    expect(chipLabels({ averageViewers: 40 })).toEqual(['Similar size to you'])
    expect(chipLabels({ averageViewers: 400 })).toEqual(['Bigger than you'])
    expect(chipLabels({ averageViewers: 4 })).toEqual(['Smaller than you'])
  })

  it('leaves size out when either average is unknown', () => {
    expect(points({ averageViewers: 40 }, { averageViewers: null })).toBe(0)
    expect(chipLabels({ averageViewers: 40 }, { averageViewers: null })).toEqual([])
  })

  it('counts an empty channel, on either side, as one viewer', () => {
    expect(points({ averageViewers: 1 }, { averageViewers: 0 })).toBe(25)
    expect(points({ averageViewers: 0 }, { averageViewers: 1 })).toBe(25)
  })
})

describe('categories', () => {
  it('scores the share of sightings in a category of yours', () => {
    const categories = [
      { name: 'Hades II', count: 3 },
      { name: 'Just Chatting', count: 1 },
    ]
    expect(points({ categories })).toBe(19)
    expect(scoreCollab({ ...UNKNOWN, categories }, OWN).sharedCategories).toEqual(['Hades II'])
  })

  it('matches names without regard to case or spacing', () => {
    expect(categoryKey('  hades   ii ')).toBe(categoryKey('Hades II'))
    expect(points({ categories: [{ name: 'HADES II', count: 2 }] })).toBe(25)
  })

  it('has nothing to say about unnamed or unshared categories', () => {
    const categories = [
      { name: '', count: 3 },
      { name: 'Tetris', count: 1 },
    ]
    const scored = scoreCollab({ ...UNKNOWN, categories }, { ...OWN, categories: ['', 'Hades II'] })
    expect(scored).toEqual({ score: 0, sharedCategories: [], chips: [] })
  })

  it('counts the chip label by how many are shared', () => {
    expect(chipLabels({ categories: [{ name: 'Hades II', count: 1 }] })).toEqual(['Same category'])
    const two = [
      { name: 'Hades II', count: 1 },
      { name: 'Tetris', count: 1 },
    ]
    expect(chipLabels({ categories: two }, { categories: ['Tetris', 'Hades II'] })).toEqual([
      '2 shared categories',
    ])
  })

  it('lists shared categories most seen first, then by name', () => {
    const categories = [
      { name: 'Tetris', count: 1 },
      { name: 'Chess', count: 1 },
      { name: 'Hades II', count: 4 },
    ]
    const own = { ...OWN, categories: ['Chess', 'Tetris', 'Hades II'] }
    expect(scoreCollab({ ...UNKNOWN, categories }, own).sharedCategories).toEqual([
      'Hades II',
      'Chess',
      'Tetris',
    ])
  })
})

describe('language', () => {
  it('rewards the same language and penalises another', () => {
    expect(points({ language: 'en' })).toBe(15)
    expect(points({ language: 'fr' })).toBe(-15)
    expect(chipLabels({ language: 'en' })).toEqual(['Same language'])
    expect(chipLabels({ language: 'fr' })).toEqual(['Another language'])
  })

  it('leaves an unknown language out, on either side', () => {
    expect(points({ language: '' })).toBe(0)
    expect(points({ language: 'en' }, { language: '' })).toBe(0)
  })

  it('does not call two "other" languages the same', () => {
    expect(points({ language: 'other' }, { language: 'other' })).toBe(0)
    expect(points({ language: 'other' }, { language: 'en' })).toBe(-15)
  })
})

describe('scoreCollab', () => {
  it('adds the factors and lists the strongest chips first with their tone', () => {
    const scored = scoreCollab(
      {
        schedule: { status: 'posted', overlapMs: 6 * HOUR_MS },
        averageViewers: 50,
        categories: [{ name: 'Hades II', count: 2 }],
        language: 'fr',
      },
      OWN,
    )
    expect(scored.score).toBe(75)
    expect(scored.chips).toEqual([
      { tone: 'positive', label: '6 h a week at the same time' },
      { tone: 'positive', label: 'Similar size to you' },
      { tone: 'positive', label: 'Same category' },
      { tone: 'negative', label: 'Another language' },
    ])
  })
})

describe('compareCollabs', () => {
  const base: RankedCollab = { score: 10, sightings: 3, followedAtMs: null, broadcasterId: 'b' }

  it('orders by score, then sightings, then newest follow, then id', () => {
    const rows: readonly RankedCollab[] = [
      { ...base, score: 20, sightings: 0, broadcasterId: 'top' },
      { ...base, sightings: 9, broadcasterId: 'seen' },
      { ...base, followedAtMs: 200, broadcasterId: 'new-follow' },
      { ...base, followedAtMs: 100, broadcasterId: 'old-follow' },
      { ...base, broadcasterId: 'a' },
      { ...base, broadcasterId: 'b' },
    ]
    const ids = rows.map((row) => row.broadcasterId)
    expect(
      [...rows]
        .reverse()
        .sort(compareCollabs)
        .map((row) => row.broadcasterId),
    ).toEqual(ids)
    const shuffled = [3, 0, 5, 1, 4, 2].map((index) => rows[index]).filter((row) => !!row)
    expect(shuffled.sort(compareCollabs).map((row) => row.broadcasterId)).toEqual(ids)
  })

  it('treats a channel as equal to itself', () => {
    expect(compareCollabs(base, base)).toBe(0)
  })
})
