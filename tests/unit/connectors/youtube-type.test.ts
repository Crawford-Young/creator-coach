import { describe, expect, it } from 'vitest'
import {
  classifyYoutubeType,
  isLiveOrUpcoming,
  LIVE_OR_UPCOMING_STATES,
  SHORTS_MAX_DURATION_SEC,
} from '@/lib/connectors/youtube-type'

function upload(durationSec: number | undefined): Parameters<typeof classifyYoutubeType>[0] {
  return { durationSec, liveBroadcastContent: 'none', hasLiveStreamingDetails: false }
}

describe('classifyYoutubeType — uploads (duration heuristic)', () => {
  it('pins the shorts ceiling at three minutes', () => {
    expect(SHORTS_MAX_DURATION_SEC).toBe(180)
  })

  it('classifies 179s as a short', () => {
    expect(classifyYoutubeType(upload(179))).toBe('short')
  })

  it('classifies exactly 180s as a short (inclusive ceiling)', () => {
    expect(classifyYoutubeType(upload(180))).toBe('short')
  })

  it('classifies 181s as a video', () => {
    expect(classifyYoutubeType(upload(181))).toBe('video')
  })

  it('classifies a zero duration (P0D, e.g. still processing) as a video, never a short', () => {
    expect(classifyYoutubeType(upload(0))).toBe('video')
  })

  it('classifies an unknown duration as a video', () => {
    expect(classifyYoutubeType(upload(undefined))).toBe('video')
  })

  it('treats an absent liveBroadcastContent as an upload', () => {
    expect(
      classifyYoutubeType({
        durationSec: 45,
        liveBroadcastContent: undefined,
        hasLiveStreamingDetails: false,
      }),
    ).toBe('short')
  })
})

describe('classifyYoutubeType — broadcasts (explicit API signals)', () => {
  it('classifies an upcoming broadcast as a vod', () => {
    expect(
      classifyYoutubeType({
        durationSec: 0,
        liveBroadcastContent: 'upcoming',
        hasLiveStreamingDetails: false,
      }),
    ).toBe('vod')
  })

  it('classifies a live broadcast as a vod', () => {
    expect(
      classifyYoutubeType({
        durationSec: 0,
        liveBroadcastContent: 'live',
        hasLiveStreamingDetails: false,
      }),
    ).toBe('vod')
  })

  it('classifies a finished broadcast of three minutes or less as a vod, never a short', () => {
    expect(
      classifyYoutubeType({
        durationSec: 120,
        liveBroadcastContent: 'none',
        hasLiveStreamingDetails: true,
      }),
    ).toBe('vod')
  })

  it('classifies a finished broadcast longer than three minutes as a vod, never a video', () => {
    expect(
      classifyYoutubeType({
        durationSec: 7200,
        liveBroadcastContent: 'none',
        hasLiveStreamingDetails: true,
      }),
    ).toBe('vod')
  })
})

describe('isLiveOrUpcoming', () => {
  it('pins the in-progress broadcast states', () => {
    expect(LIVE_OR_UPCOMING_STATES).toEqual(['live', 'upcoming'])
  })

  it('is true for live and upcoming', () => {
    expect(isLiveOrUpcoming('live')).toBe(true)
    expect(isLiveOrUpcoming('upcoming')).toBe(true)
  })

  it('is false for none, absent, and unknown values', () => {
    expect(isLiveOrUpcoming('none')).toBe(false)
    expect(isLiveOrUpcoming(undefined)).toBe(false)
    expect(isLiveOrUpcoming('completed')).toBe(false)
  })
})
