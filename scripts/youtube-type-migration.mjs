// The two updates behind `just migrate-youtube-types`, split from the runner
// so tests drive them against a scratch collection. Mirrors
// classifyYoutubeType (src/lib/connectors/youtube-type.ts) — duplicated
// deliberately so the script runs without the Next.js toolchain; a unit test
// pins the constants to src.

export const SHORTS_MAX_DURATION_SEC = 180
export const LIVE_OR_UPCOMING_STATES = ['live', 'upcoming']

// A stored payload shows a broadcast when it carries liveStreamingDetails or
// a live/upcoming liveBroadcastContent.
const BROADCAST_FILTER = {
  $or: [
    { 'raw.liveStreamingDetails': { $exists: true } },
    { 'raw.snippet.liveBroadcastContent': { $in: LIVE_OR_UPCOMING_STATES } },
  ],
}

/**
 * @typedef {{ matched: number, modified: number }} UpdateCounts
 * @typedef {{ vod: UpdateCounts, shorts: UpdateCounts }} MigrationCounts
 */

/** @param {import('mongodb').UpdateResult} result @returns {UpdateCounts} */
function counts(result) {
  return { matched: result.matchedCount, modified: result.modifiedCount }
}

/**
 * Idempotent: (1) any YouTube row whose stored raw shows a broadcast and is
 * not yet 'vod' becomes 'vod', including rows an earlier shorts-only run set
 * to 'short'; (2) any non-broadcast YouTube 'video' of 1-180 s becomes 'short'.
 * @param {import('mongodb').Collection} contentItems
 * @returns {Promise<MigrationCounts>}
 */
export async function migrateYoutubeTypes(contentItems) {
  const vod = await contentItems.updateMany(
    { platform: 'youtube', type: { $ne: 'vod' }, ...BROADCAST_FILTER },
    { $set: { type: 'vod' } },
  )
  // Runs second on purpose: every broadcast is already 'vod' by now, so
  // `type: 'video'` alone keeps broadcasts out of the shorts update.
  const shorts = await contentItems.updateMany(
    { platform: 'youtube', type: 'video', durationSec: { $gt: 0, $lte: SHORTS_MAX_DURATION_SEC } },
    { $set: { type: 'short' } },
  )
  return { vod: counts(vod), shorts: counts(shorts) }
}
