import { describe, expect, it } from 'vitest'
import { CONTENT_TYPES, INGESTED_CONTENT_TYPES, INGESTED_PLATFORMS, PLATFORMS } from '@/lib/vocab'
import { CONTENT_TYPE_LABEL, contentTitle } from '@/lib/content-labels'
import { PLATFORM_LABEL } from '@/lib/platform-labels'
import { CONNECTORS } from '@/lib/ingest/run-daily'

describe('runtime vocabulary', () => {
  // The label maps are typed Record<Union, string>, so the compiler already
  // forces them to be exhaustive. The runtime lists only `satisfies` the union
  // — a missing member would compile — so they are checked against the maps.
  it('lists every platform the label map names, and nothing else', () => {
    expect([...PLATFORMS].sort()).toEqual(Object.keys(PLATFORM_LABEL).sort())
  })

  it('lists every content type the label map names, and nothing else', () => {
    expect([...CONTENT_TYPES].sort()).toEqual(Object.keys(CONTENT_TYPE_LABEL).sort())
  })
})

describe('ingested vocabulary', () => {
  // Read off the daily ingest's own routing map, so registering a connector
  // without listing its platform (or the reverse) fails here.
  it('names the platforms with a content connector', () => {
    expect([...INGESTED_PLATFORMS].sort()).toEqual(Object.keys(CONNECTORS).sort())
  })

  // What the connectors write today: twitch.ts stores vods and clips,
  // youtube-type.ts classifies uploads as videos or shorts.

  it('names the content types a connector writes, leaving out stream', () => {
    expect(INGESTED_CONTENT_TYPES).toEqual(['video', 'short', 'vod', 'clip'])
  })
})

describe('CONTENT_TYPE_LABEL', () => {
  it('names each content type for people rather than echoing the enum', () => {
    expect(CONTENT_TYPE_LABEL).toEqual({
      video: 'Video',
      short: 'Short',
      vod: 'VOD',
      clip: 'Clip',
      stream: 'Stream',
    })
  })
})

describe('contentTitle', () => {
  it('keeps a real title as written', () => {
    expect(contentTitle('Ranked grind, day 40', 'vod')).toBe('Ranked grind, day 40')
  })

  it('falls back to the type when the title is empty', () => {
    expect(contentTitle('', 'clip')).toBe('Untitled Clip')
  })

  it('treats a whitespace-only title as empty', () => {
    expect(contentTitle('   \n', 'vod')).toBe('Untitled VOD')
  })

  it('trims surrounding whitespace from a real title', () => {
    expect(contentTitle('  Patch notes  ', 'video')).toBe('Patch notes')
  })
})
