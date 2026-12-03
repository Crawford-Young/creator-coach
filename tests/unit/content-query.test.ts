import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  CONTENT_PATH,
  clearFiltersHref,
  DEFAULT_CONTENT_QUERY,
  filterHref,
  hasFilters,
  parseContentQuery,
  sortHref,
} from '@/lib/content-query'

function params(query: string): URLSearchParams {
  return new URLSearchParams(query)
}

describe('parseContentQuery', () => {
  it('defaults to newest first with no filters', () => {
    expect(parseContentQuery(params(''))).toEqual({ sort: 'publishedAt', dir: 'desc' })
    expect(DEFAULT_CONTENT_QUERY).toEqual({ sort: 'publishedAt', dir: 'desc' })
  })

  it('reads a whitelisted sort, a direction and both filters', () => {
    expect(parseContentQuery(params('sort=views&dir=asc&platform=youtube&type=short'))).toEqual({
      sort: 'views',
      dir: 'asc',
      platform: 'youtube',
      type: 'short',
    })
  })

  it('falls back per field: an unknown sort column or direction gets the default', () => {
    expect(parseContentQuery(params('sort=raw.secret&dir=sideways'))).toEqual({
      sort: 'publishedAt',
      dir: 'desc',
    })
    expect(parseContentQuery(params('sort=$where&dir=asc'))).toEqual({
      sort: 'publishedAt',
      dir: 'asc',
    })
  })

  it('drops an unknown platform or type filter rather than erroring', () => {
    expect(parseContentQuery(params('platform=myspace&type=podcast'))).toEqual({
      sort: 'publishedAt',
      dir: 'desc',
    })
  })

  it('drops a known platform or type that no connector ingests, as it drops an unknown one', () => {
    expect(parseContentQuery(params('platform=tiktok&type=stream'))).toEqual({
      sort: 'publishedAt',
      dir: 'desc',
    })
    expect(parseContentQuery(params('platform=instagram&type=clip'))).toEqual({
      sort: 'publishedAt',
      dir: 'desc',
      type: 'clip',
    })
  })
})

describe('sortHref', () => {
  it('flips the direction when the column is already the active sort', () => {
    expect(sortHref('views', { sort: 'views', dir: 'desc' })).toBe(
      `${CONTENT_PATH}?sort=views&dir=asc`,
    )
    expect(sortHref('views', { sort: 'views', dir: 'asc' })).toBe(
      `${CONTENT_PATH}?sort=views&dir=desc`,
    )
  })

  // Biggest-first is what a creator scanning numbers wants; A-to-Z for titles.
  it('starts a newly chosen column in its natural direction', () => {
    expect(sortHref('likes', DEFAULT_CONTENT_QUERY)).toBe(`${CONTENT_PATH}?sort=likes&dir=desc`)
    expect(sortHref('title', DEFAULT_CONTENT_QUERY)).toBe(`${CONTENT_PATH}?sort=title&dir=asc`)
  })

  it('keeps the active filters and any sibling params', () => {
    const current = params('platform=twitch&type=clip&range=30d')
    expect(sortHref('comments', parseContentQuery(current), current)).toBe(
      `${CONTENT_PATH}?platform=twitch&type=clip&range=30d&sort=comments&dir=desc`,
    )
  })

  it('does not mutate the caller’s params', () => {
    const current = params('platform=twitch')
    sortHref('views', DEFAULT_CONTENT_QUERY, current)
    expect(current.toString()).toBe('platform=twitch')
  })
})

describe('filterHref', () => {
  it('sets a filter and keeps the sort', () => {
    expect(filterHref('platform', 'youtube', params('sort=views&dir=asc'))).toBe(
      `${CONTENT_PATH}?sort=views&dir=asc&platform=youtube`,
    )
  })

  it('removes the filter when the value is undefined', () => {
    expect(filterHref('type', undefined, params('type=vod&sort=views'))).toBe(
      `${CONTENT_PATH}?sort=views`,
    )
  })

  it('yields the bare path when nothing is left', () => {
    expect(filterHref('platform', undefined, params('platform=twitch'))).toBe(CONTENT_PATH)
    expect(filterHref('platform', undefined)).toBe(CONTENT_PATH)
  })
})

describe('clearFiltersHref', () => {
  it('drops both filters and keeps the sort', () => {
    expect(clearFiltersHref(params('platform=twitch&type=clip&sort=views&dir=asc'))).toBe(
      `${CONTENT_PATH}?sort=views&dir=asc`,
    )
  })
})

describe('hasFilters', () => {
  it('is true only when a platform or type filter is set', () => {
    expect(hasFilters(DEFAULT_CONTENT_QUERY)).toBe(false)
    expect(hasFilters({ ...DEFAULT_CONTENT_QUERY, platform: 'twitch' })).toBe(true)
    expect(hasFilters({ ...DEFAULT_CONTENT_QUERY, type: 'vod' })).toBe(true)
  })
})

describe('content-query module purity', () => {
  // The table and its filter links import these values; a value import that
  // reaches @/db would drag the mongodb driver into any client consumer.
  const ALLOWED_IMPORTS = ['zod', '@/lib/vocab', '@/db']

  it('imports nothing outside the pure allowlist, and @/db only as a type', () => {
    const source = readFileSync(path.join(process.cwd(), 'src/lib/content-query.ts'), 'utf8')
    const specifiers = [...source.matchAll(/from '([^']+)'/g)].map((match) => match[1])

    expect(specifiers.length).toBeGreaterThan(0)
    for (const specifier of specifiers) {
      expect(ALLOWED_IMPORTS).toContain(specifier)
    }
    expect(source).not.toMatch(/^import \{[^}]*\} from '@\/db'/m)
  })
})
