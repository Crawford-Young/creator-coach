import { describe, expect, it } from 'vitest'
import { resolveThumbnail, THUMBNAIL_HOSTS } from '@/lib/thumbnail'

const SIZE = { width: 192, height: 108 }

describe('resolveThumbnail', () => {
  it('passes a YouTube thumbnail through unchanged', () => {
    const url = 'https://i.ytimg.com/vi/abc123/hqdefault.jpg'
    expect(resolveThumbnail(url, SIZE)).toBe(url)
  })

  it('fills a Twitch VOD %{width}x%{height} template with the requested size', () => {
    expect(
      resolveThumbnail(
        'https://static-cdn.jtvnw.net/cf_vods/d2nvs31859zcd8/abc/thumb/thumb0-%{width}x%{height}.jpg',
        SIZE,
      ),
    ).toBe('https://static-cdn.jtvnw.net/cf_vods/d2nvs31859zcd8/abc/thumb/thumb0-192x108.jpg')
  })

  it('fills the brace-only {width}x{height} template form too', () => {
    expect(
      resolveThumbnail(
        'https://static-cdn.jtvnw.net/previews-ttv/live_user_x-{width}x{height}.jpg',
        SIZE,
      ),
    ).toBe('https://static-cdn.jtvnw.net/previews-ttv/live_user_x-192x108.jpg')
  })

  it('returns null for a missing or empty URL (an in-progress Twitch VOD has "")', () => {
    expect(resolveThumbnail(undefined, SIZE)).toBeNull()
    expect(resolveThumbnail('', SIZE)).toBeNull()
  })

  // next/image throws at render for a host next.config.ts does not list, which
  // would take the whole table down for one odd row.
  it('returns null for a host outside the allowlist', () => {
    expect(
      resolveThumbnail(
        'https://vod-secure.twitch.tv/_404/404_processing_%{width}x%{height}.png',
        SIZE,
      ),
    ).toBeNull()
  })

  it('returns null for a non-https URL on an allowed host', () => {
    expect(resolveThumbnail('http://i.ytimg.com/vi/abc/hqdefault.jpg', SIZE)).toBeNull()
  })

  it('returns null for a string that is not a URL', () => {
    expect(resolveThumbnail('not a url', SIZE)).toBeNull()
  })

  it('allowlists exactly the two CDNs the connectors ingest from', () => {
    expect(THUMBNAIL_HOSTS).toEqual(['i.ytimg.com', 'static-cdn.jtvnw.net'])
  })
})
