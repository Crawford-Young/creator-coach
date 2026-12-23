import type { CollabPick, ReadyCollabFinder } from '@/lib/collab/finder'

export const LOADED_AT = '2026-01-14T12:00:00.000Z'

export function collabPick(overrides: Partial<CollabPick> = {}): CollabPick {
  return {
    broadcasterId: '501',
    login: 'nova_plays',
    displayName: 'Nova',
    isFollowed: true,
    sightings: 6,
    averageViewers: 48.4,
    sharedCategories: ['Hades II'],
    schedule: { status: 'overlap', windows: ['Tue 7–10 pm', 'Thu 8–11 pm'] },
    chips: [
      { tone: 'positive', label: '6 h a week at the same time' },
      { tone: 'positive', label: 'Similar size to you' },
    ],
    ...overrides,
  }
}

export const NOVA = collabPick()

export const PIXEL = collabPick({
  broadcasterId: '502',
  login: 'pixel',
  displayName: '',
  isFollowed: false,
  sightings: 1,
  averageViewers: 1,
  sharedCategories: [],
  schedule: { status: 'none' },
  chips: [{ tone: 'negative', label: 'Another language' }],
})

export function readyCollab(overrides: Partial<ReadyCollabFinder> = {}): ReadyCollabFinder {
  return {
    status: 'ready',
    isLearning: false,
    picks: [NOVA, PIXEL],
    poolSize: 2,
    timeZone: 'Europe/London',
    unknownTimeZone: null,
    ownHours: { status: 'twitch' },
    ...overrides,
  }
}

/** One stream of a Helix schedule, in the provider's own field names. */
export function scheduleSegment(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'segment',
    start_time: '2026-01-20T19:00:00Z',
    end_time: '2026-01-20T22:00:00Z',
    title: 'weekly',
    canceled_until: null,
    category: null,
    is_recurring: true,
    ...overrides,
  }
}
