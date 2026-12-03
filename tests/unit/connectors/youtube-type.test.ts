import { describe, expect, it } from 'vitest'
import { classifyYoutubeType, SHORTS_MAX_DURATION_SEC } from '@/lib/connectors/youtube-type'

describe('classifyYoutubeType', () => {
  it('pins the shorts ceiling at three minutes', () => {
    expect(SHORTS_MAX_DURATION_SEC).toBe(180)
  })

  it('classifies 179s as a short', () => {
    expect(classifyYoutubeType(179)).toBe('short')
  })

  it('classifies exactly 180s as a short (inclusive ceiling)', () => {
    expect(classifyYoutubeType(180)).toBe('short')
  })

  it('classifies 181s as a video', () => {
    expect(classifyYoutubeType(181)).toBe('video')
  })

  it('classifies a zero duration (live or upcoming broadcast, P0D) as a video', () => {
    expect(classifyYoutubeType(0)).toBe('video')
  })

  it('classifies an unknown duration as a video', () => {
    expect(classifyYoutubeType(undefined)).toBe('video')
  })
})
