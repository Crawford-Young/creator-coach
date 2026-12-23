import type { RaidCandidate, ReadyRaidFinder } from '@/lib/raids/finder'

export const LOADED_AT = '2026-12-20T20:00:00.000Z'

export function raidCandidate(overrides: Partial<RaidCandidate> = {}): RaidCandidate {
  return {
    broadcasterId: '501',
    streamId: '9501',
    login: 'nova_plays',
    displayName: 'Nova',
    categoryName: 'Hades II',
    title: 'First clear or bust',
    tags: ['English'],
    viewers: 1204,
    startedAt: '2026-12-20T16:48:00.000Z',
    sizeRatio: 1.24,
    chips: [
      { kind: 'category', tone: 'positive', label: 'Same category' },
      { kind: 'size', tone: 'positive', label: 'Similar size to you' },
    ],
    labels: [],
    score: 105,
    ...overrides,
  }
}

export const NOVA: RaidCandidate = raidCandidate()

export const ORBIT: RaidCandidate = raidCandidate({
  broadcasterId: '502',
  streamId: '9502',
  login: 'orbit',
  displayName: 'Orbit',
  categoryName: 'Just Chatting',
  title: 'Late night chat',
  viewers: 300,
  sizeRatio: 0.31,
  startedAt: '2026-12-20T12:30:00.000Z',
  chips: [
    { kind: 'followed', tone: 'positive', label: 'You follow them' },
    { kind: 'uptime', tone: 'negative', label: 'Live for 7 h, may end soon' },
  ],
  labels: ['MatureGame', 'DrugsIntoxication'],
  score: 60,
})

export const PIXEL: RaidCandidate = raidCandidate({
  broadcasterId: '503',
  streamId: '9503',
  login: 'pixel',
  displayName: 'Pixel',
  title: '',
  viewers: 1,
  sizeRatio: 0,
  startedAt: '2026-12-20T19:48:00.000Z',
  chips: [
    { kind: 'size', tone: 'negative', label: 'Almost no viewers' },
    { kind: 'uptime', tone: 'neutral', label: 'Live for 12 min' },
  ],
  labels: null,
  score: 40,
})

export function readyFinder(overrides: Partial<ReadyRaidFinder> = {}): ReadyRaidFinder {
  const candidates = overrides.candidates ?? [NOVA, ORBIT, PIXEL]
  return {
    status: 'ready',
    ownViewers: 970,
    candidates,
    poolSize: candidates.length,
    isPartial: false,
    pendingRaid: null,
    ...overrides,
  }
}

/** The same channels as they look while you are offline: nothing is sized against you. */
export function offlineFinder(overrides: Partial<ReadyRaidFinder> = {}): ReadyRaidFinder {
  return readyFinder({
    ownViewers: null,
    candidates: [NOVA, ORBIT].map((candidate) => ({ ...candidate, sizeRatio: null })),
    ...overrides,
  })
}
