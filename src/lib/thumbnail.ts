// Keep this module import-free (no `@/` aliases): next.config.ts loads it outside the bundler.

/**
 * The CDNs the connectors ingest thumbnails from: YouTube (`i.ytimg.com`) and
 * Twitch VODs and clips (`static-cdn.jtvnw.net`). `next.config.ts` builds its
 * `images.remotePatterns` from this list, so the resolver below and the image
 * optimizer cannot disagree about which hosts are servable — next/image throws
 * at render for an unlisted host.
 */
export const THUMBNAIL_HOSTS = ['i.ytimg.com', 'static-cdn.jtvnw.net'] as const

export interface ThumbnailSize {
  readonly width: number
  readonly height: number
}

// Twitch hands VOD thumbnails over as size templates rather than images:
// `%{width}x%{height}` for VODs, `{width}x{height}` for stream previews.
const WIDTH_PLACEHOLDER = /%?\{width\}/g
const HEIGHT_PLACEHOLDER = /%?\{height\}/g

const ALLOWED_HOSTS: ReadonlySet<string> = new Set(THUMBNAIL_HOSTS)

/**
 * A stored thumbnail URL made safe to hand to next/image, or null when there is
 * nothing renderable: no URL, an empty one (Twitch's in-progress VODs), a
 * non-https or unparseable one, or a host outside the allowlist (Twitch's
 * `vod-secure.twitch.tv` processing placeholder). Null means "show the
 * placeholder", never "throw".
 */
export function resolveThumbnail(url: string | undefined, size: ThumbnailSize): string | null {
  if (url === undefined || url === '') return null

  const filled = url
    .replace(WIDTH_PLACEHOLDER, String(size.width))
    .replace(HEIGHT_PLACEHOLDER, String(size.height))
  if (!URL.canParse(filled)) return null

  const parsed = new URL(filled)
  if (parsed.protocol !== 'https:' || !ALLOWED_HOSTS.has(parsed.hostname)) return null
  return filled
}
