import type { ContentRow } from '@/lib/metrics/content-list'

export function contentRow(overrides: Partial<ContentRow> = {}): ContentRow {
  return {
    id: '64b000000000000000000001',
    platform: 'twitch',
    type: 'vod',
    title: 'Ranked grind, day 40',
    publishedAt: new Date('2026-08-01T18:00:00.000Z'),
    url: 'https://www.twitch.tv/videos/1',
    metrics: {},
    ...overrides,
  }
}

export const TWITCH_VOD: ContentRow = contentRow({
  thumbnailUrl:
    'https://static-cdn.jtvnw.net/cf_vods/d2nvs31859zcd8/abc/thumb/thumb0-%{width}x%{height}.jpg',
  metrics: { views: 1234 },
})

export const YOUTUBE_VIDEO: ContentRow = contentRow({
  id: '64b000000000000000000002',
  platform: 'youtube',
  type: 'video',
  title: 'Patch notes explained',
  publishedAt: new Date('2026-08-03T09:30:00.000Z'),
  url: 'https://www.youtube.com/watch?v=abc',
  thumbnailUrl: 'https://i.ytimg.com/vi/abc/hqdefault.jpg',
  durationSec: 600,
  metrics: { views: 98765, likes: 4321, comments: 210 },
})

export const UNTITLED_CLIP: ContentRow = contentRow({
  id: '64b000000000000000000003',
  type: 'clip',
  title: '',
  publishedAt: new Date('2026-08-02T21:00:00.000Z'),
  url: 'https://clips.twitch.tv/x',
})

export const CONTENT_ROWS: readonly ContentRow[] = [YOUTUBE_VIDEO, UNTITLED_CLIP, TWITCH_VOD]
