import type { ContentType } from '@/db'

/**
 * The one human-readable name per content type — the table's type chip, the
 * filter links and the untitled fallback all index into this rather than
 * printing the stored enum ('vod', 'short').
 */
export const CONTENT_TYPE_LABEL: Readonly<Record<ContentType, string>> = {
  video: 'Video',
  short: 'Short',
  vod: 'VOD',
  clip: 'Clip',
  stream: 'Stream',
}

/**
 * The title to show for a content item. Platforms allow an empty title (a
 * Twitch clip can be saved without one), and a blank cell — or a link with no
 * accessible name — is worse than saying what the item is.
 */
export function contentTitle(title: string, type: ContentType): string {
  const trimmed = title.trim()
  return trimmed === '' ? `Untitled ${CONTENT_TYPE_LABEL[type]}` : trimmed
}
