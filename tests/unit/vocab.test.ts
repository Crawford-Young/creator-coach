import { describe, expect, it } from 'vitest'
import { CONTENT_TYPES, PLATFORMS } from '@/lib/vocab'
import { CONTENT_TYPE_LABEL, contentTitle } from '@/lib/content-labels'
import { PLATFORM_LABEL } from '@/lib/platform-labels'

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
