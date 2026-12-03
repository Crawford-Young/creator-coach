import type { ContentItemDoc } from '@/db'

/** YouTube Shorts may be up to three minutes long. */
export const SHORTS_MAX_DURATION_SEC = 180

/**
 * Duration-based Shorts heuristic: the Data API exposes no explicit Shorts
 * flag, so an upload at or under the ceiling is a short. Known limit: a
 * landscape video of three minutes or less misclassifies as a short.
 * A zero duration is not a short: YouTube reports `P0D` for live and upcoming
 * broadcasts, and `$setOnInsert` would freeze that first classification.
 */
export function classifyYoutubeType(
  durationSec: number | undefined,
): Extract<ContentItemDoc['type'], 'video' | 'short'> {
  if (durationSec !== undefined && durationSec > 0 && durationSec <= SHORTS_MAX_DURATION_SEC) {
    return 'short'
  }
  return 'video'
}
