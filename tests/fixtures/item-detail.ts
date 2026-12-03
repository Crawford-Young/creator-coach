import type { ContentDetail } from '@/lib/metrics/content-item'
import type { DayMetrics } from '@/lib/metrics/query'

/** Fixed instant so every day axis derived from it is stable across runs. */
export const ITEM_NOW = Date.UTC(2026, 7, 10, 12)

export function contentDetail(overrides: Partial<ContentDetail> = {}): ContentDetail {
  return {
    id: '64b000000000000000000002',
    platform: 'youtube',
    type: 'video',
    externalId: 'abc',
    title: 'Patch notes explained',
    publishedAt: new Date('2026-08-03T09:30:00.000Z'),
    url: 'https://www.youtube.com/watch?v=abc',
    thumbnailUrl: 'https://i.ytimg.com/vi/abc/hqdefault.jpg',
    durationSec: 600,
    ...overrides,
  }
}

export const YOUTUBE_ITEM: ContentDetail = contentDetail()

export const TWITCH_ITEM: ContentDetail = contentDetail({
  id: '64b000000000000000000001',
  platform: 'twitch',
  type: 'vod',
  externalId: '1',
  title: 'Ranked grind, day 40',
  url: 'https://www.twitch.tv/videos/1',
  thumbnailUrl:
    'https://static-cdn.jtvnw.net/cf_vods/d2nvs31859zcd8/abc/thumb/thumb0-%{width}x%{height}.jpg',
  durationSec: 3723,
})

// Two readings with a gap day between them, inside every preset window.
export const YOUTUBE_ITEM_SERIES: readonly DayMetrics[] = [
  { day: '2026-08-08', platform: 'youtube', metrics: { views: 1200, likes: 80, comments: 12 } },
  { day: '2026-08-10', platform: 'youtube', metrics: { views: 1500, likes: 95, comments: 14 } },
]

// Twitch writes `views` only for an item (twitch.ts syncMetrics).
export const TWITCH_ITEM_SERIES: readonly DayMetrics[] = [
  { day: '2026-08-09', platform: 'twitch', metrics: { views: 5000 } },
]
