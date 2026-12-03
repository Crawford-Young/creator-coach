import { describe, expect, it } from 'vitest'
import { hasSeriesColor, platformColor } from '@/components/ui/chart/series-color'

describe('hasSeriesColor', () => {
  it.each(['twitch', 'youtube'] as const)(
    'is true for %s, which has a series token',
    (platform) => {
      expect(hasSeriesColor(platform)).toBe(true)
    },
  )

  it.each(['tiktok', 'instagram'] as const)('is false for %s, which has none yet', (platform) => {
    expect(hasSeriesColor(platform)).toBe(false)
  })
})

describe('platformColor', () => {
  it('reads a charted platform’s own series token', () => {
    expect(platformColor('twitch')).toBe('var(--series-twitch)')
    expect(platformColor('youtube')).toBe('var(--series-youtube)')
  })

  // P-18: an undefined custom property paints nothing, so a platform with no
  // token gets the neutral text color rather than `var(--series-tiktok)`.
  it('falls back to the neutral text color for a platform with no token', () => {
    expect(platformColor('tiktok')).toBe('var(--muted-foreground)')
  })
})
