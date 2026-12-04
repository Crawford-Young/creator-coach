import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { ContentLibrary } from '@/components/dashboard/content-library'
import { DEFAULT_CONTENT_QUERY } from '@/lib/content-query'
import type { ContentRow } from '@/lib/metrics/content-list'

// Fixed dates — never Date.now() — so story output never drifts.
const ROWS: readonly ContentRow[] = [
  {
    id: '64b000000000000000000002',
    platform: 'youtube',
    type: 'video',
    title: 'Patch notes explained',
    publishedAt: new Date('2026-08-03T09:30:00.000Z'),
    url: 'https://www.youtube.com/watch?v=abc',
    durationSec: 600,
    metrics: { views: 98765, likes: 4321, comments: 210 },
  },
  {
    id: '64b000000000000000000003',
    platform: 'twitch',
    type: 'clip',
    title: '',
    publishedAt: new Date('2026-08-02T21:00:00.000Z'),
    url: 'https://clips.twitch.tv/x',
    metrics: { views: 87 },
  },
  {
    id: '64b000000000000000000001',
    platform: 'twitch',
    type: 'vod',
    title: 'Ranked grind, day 40',
    publishedAt: new Date('2026-08-01T18:00:00.000Z'),
    url: 'https://www.twitch.tv/videos/1',
    metrics: { views: 1234 },
  },
]

const meta: Meta<typeof ContentLibrary> = {
  title: 'Dashboard/ContentLibrary',
  component: ContentLibrary,
}

export default meta

type Story = StoryObj<typeof meta>

/** Newest first, the default; no thumbnails, so every row shows the placeholder. */
export const Populated: Story = {
  args: { rows: ROWS, query: DEFAULT_CONTENT_QUERY },
}

/** The component renders rows in the order given; listContent owns sorting. */
export const SortedByViews: Story = {
  args: {
    rows: [...ROWS].sort((a, b) => (b.metrics.views ?? 0) - (a.metrics.views ?? 0)),
    query: { sort: 'views', dir: 'desc' },
  },
}

/** The library outgrew CONTENT_LIST_LIMIT; only the newest items were read. */
export const Truncated: Story = {
  args: { rows: ROWS, query: DEFAULT_CONTENT_QUERY, truncated: true },
}

export const EmptyLibrary: Story = {
  args: { rows: [], query: DEFAULT_CONTENT_QUERY },
}

export const NothingMatchesFilters: Story = {
  args: {
    rows: [],
    query: { ...DEFAULT_CONTENT_QUERY, platform: 'youtube', type: 'short' },
    params: new URLSearchParams('platform=youtube&type=short'),
  },
}
