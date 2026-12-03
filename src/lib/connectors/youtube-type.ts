import type { ContentItemDoc } from '@/db'

/** YouTube Shorts may be up to three minutes long. */
export const SHORTS_MAX_DURATION_SEC = 180

/** `snippet.liveBroadcastContent` values of a broadcast that has not ended. */
export const LIVE_OR_UPCOMING_STATES = ['live', 'upcoming'] as const

export type YoutubeContentType = Extract<ContentItemDoc['type'], 'video' | 'short' | 'vod'>

/** The type of every YouTube live broadcast, past or present (matches Twitch). */
export const BROADCAST_TYPE: YoutubeContentType = 'vod'

/** The videos.list fields that decide a YouTube item's content type. */
export interface YoutubeTypeSignals {
  readonly durationSec: number | undefined
  /** `snippet.liveBroadcastContent`: `live`, `upcoming` or `none`. */
  readonly liveBroadcastContent: string | undefined
  /** Whether the item carries `liveStreamingDetails` (any broadcast, past or present). */
  readonly hasLiveStreamingDetails: boolean
}

export function isLiveOrUpcoming(liveBroadcastContent: string | undefined): boolean {
  return (LIVE_OR_UPCOMING_STATES as readonly (string | undefined)[]).includes(liveBroadcastContent)
}

/**
 * A live broadcast — upcoming, live, or finished — is a `vod`, matching
 * Twitch's past broadcasts. Broadcasts are detected from the API's explicit
 * signals, never from duration.
 *
 * Every other upload falls to the duration-based Shorts heuristic: the Data
 * API exposes no explicit Shorts flag, so an upload at or under the ceiling is
 * a short. Known limit: a landscape video of three minutes or less
 * misclassifies as a short. A zero duration (`P0D`, e.g. still processing) is
 * never a short.
 */
export function classifyYoutubeType(signals: YoutubeTypeSignals): YoutubeContentType {
  if (signals.hasLiveStreamingDetails || isLiveOrUpcoming(signals.liveBroadcastContent)) {
    return BROADCAST_TYPE
  }
  const { durationSec } = signals
  if (durationSec !== undefined && durationSec > 0 && durationSec <= SHORTS_MAX_DURATION_SEC) {
    return 'short'
  }
  return 'video'
}
