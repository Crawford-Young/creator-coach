import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  CONTENT_PATH,
  MAX_CONTENT_PAGE,
  clearFiltersHref,
  itemHref,
  listHref,
  pageHref,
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

describe('parseContentQuery page', () => {
  it('reads a positive whole page number up to the bound', () => {
    expect(parseContentQuery(params('page=2')).page).toBe(2)
    expect(parseContentQuery(params(`page=${MAX_CONTENT_PAGE}`)).page).toBe(MAX_CONTENT_PAGE)
  })

  // Page 1 is the default, so the query leaves it out like an unset filter.
  it.each([
    '',
    '1',
    '0',
    '-2',
    '2.5',
    '1e2',
    '0x10',
    ' 3',
    '02',
    'two',
    String(MAX_CONTENT_PAGE + 1),
    '9'.repeat(400),
  ])('reads %j as page 1', (value) => {
    const query = parseContentQuery(new URLSearchParams({ page: value }))

    expect(query).toEqual(DEFAULT_CONTENT_QUERY)
  })
})

describe('pageHref', () => {
  it('sets the page, keeping the filters and sort', () => {
    expect(pageHref(3, params('type=vod&sort=views&dir=asc&page=2'))).toBe(
      `${CONTENT_PATH}?type=vod&sort=views&dir=asc&page=3`,
    )
  })

  it('leaves page 1 out', () => {
    expect(pageHref(1, params('type=vod&page=2'))).toBe(`${CONTENT_PATH}?type=vod`)
    expect(pageHref(1)).toBe(CONTENT_PATH)
  })
})

describe('the page across the other links', () => {
  it('goes back to page 1 when a filter changes or is cleared', () => {
    const current = params('platform=twitch&sort=views&page=3')

    expect(filterHref('type', 'vod', current)).toBe(
      `${CONTENT_PATH}?platform=twitch&sort=views&type=vod`,
    )
    expect(filterHref('platform', undefined, current)).toBe(`${CONTENT_PATH}?sort=views`)
    expect(clearFiltersHref(current)).toBe(`${CONTENT_PATH}?sort=views`)
  })

  it('keeps the page when the sort changes', () => {
    expect(sortHref('views', DEFAULT_CONTENT_QUERY, params('page=3'))).toBe(
      `${CONTENT_PATH}?page=3&sort=views&dir=desc`,
    )
  })

  it('never writes page=1', () => {
    const current = params('page=1')

    expect(sortHref('views', DEFAULT_CONTENT_QUERY, current)).toBe(
      `${CONTENT_PATH}?sort=views&dir=desc`,
    )
    expect(listHref(current)).toBe(CONTENT_PATH)
    expect(itemHref('64b000000000000000000001', current)).toBe('/content/64b000000000000000000001')
  })

  it('carries the page to an item and back', () => {
    const ID = '64b000000000000000000001'

    expect(itemHref(ID, params('page=2'))).toBe(`/content/${ID}?page=2`)
    expect(listHref(params('page=2&range=7d'))).toBe(`${CONTENT_PATH}?page=2`)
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

describe('the way to an item and back', () => {
  const list = 'platform=youtube&type=video&sort=views&dir=asc'
  const ID = '64b000000000000000000001'

  it('carries the list’s filters and sort to the item page', () => {
    expect(itemHref(ID, params(list))).toBe(`/content/${ID}?${list}`)
  })

  it('carries them back, leaving the item page’s own params behind', () => {
    expect(listHref(params(`${list}&range=7d`))).toBe(`/content?${list}`)
  })

  it('adds no query when there is nothing to carry', () => {
    expect(itemHref(ID)).toBe(`/content/${ID}`)
    expect(itemHref(ID, params('range=7d&utm=x'))).toBe(`/content/${ID}`)
    expect(listHref()).toBe('/content')
  })

  // A junk value travels as typed, where parseContentQuery ignores it; it can
  // only ever be a value in a query string on these two paths.
  it('keeps junk values encoded inside the query', () => {
    const junk = new URLSearchParams({ sort: '../x?y#z', platform: '' })

    expect(listHref(junk)).toBe('/content?platform=&sort=..%2Fx%3Fy%23z')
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
