import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { ItemDetail } from '@/components/dashboard/item-detail'
import type { DayMetrics } from '@/lib/metrics/query'

// Fixed dates — never Date.now() — so story output never drifts.
const NOW = Date.UTC(2026, 7, 10, 12)
const DAYS: readonly DayMetrics[] = [4, 5, 6, 7, 8, 9, 10].map((day, index) => ({
  day: `2026-08-${String(day).padStart(2, '0')}`,
  platform: 'youtube',
  metrics: { views: 1200 + index * 180, likes: 60 + index * 9, comments: 4 + index * 2 },
}))

const meta: Meta<typeof ItemDetail> = {
  title: 'Dashboard/ItemDetail',
  component: ItemDetail,
  args: {
    item: {
      externalId: 'abc',
      platform: 'youtube',
      type: 'video',
      title: 'Patch notes explained',
      publishedAt: new Date('2026-08-03T09:30:00.000Z'),
      url: 'https://www.youtube.com/watch?v=abc',
      durationSec: 600,
    },
    range: '7d',
    now: NOW,
  },
}

export default meta

type Story = StoryObj<typeof meta>

/** Three charts: the last has no neighbour, so it takes the whole row. */
export const YouTubeVideo: Story = { args: { series: DAYS } }

export const NoHistory: Story = { args: { series: [] } }
