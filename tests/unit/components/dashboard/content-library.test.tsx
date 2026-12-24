import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { ContentLibrary } from '@/components/dashboard/content-library'
import { CONTENT_LIST_LIMIT, DEFAULT_CONTENT_QUERY, parseContentQuery } from '@/lib/content-query'
import { CONTENT_ROWS } from '../../../fixtures/content'

describe('ContentLibrary', () => {
  it('heads the surface and shows the table when there are rows', () => {
    render(<ContentLibrary rows={CONTENT_ROWS} query={DEFAULT_CONTENT_QUERY} />)

    expect(screen.getByRole('heading', { level: 1, name: 'Content' })).toBeInTheDocument()
    expect(screen.getByRole('table')).toBeInTheDocument()
  })

  describe('filters', () => {
    it('offers each ingested platform plus an all option, marking the active one', () => {
      render(
        <ContentLibrary
          rows={CONTENT_ROWS}
          query={{ ...DEFAULT_CONTENT_QUERY, platform: 'twitch' }}
        />,
      )

      const nav = screen.getByRole('navigation', { name: 'Filter by platform' })
      const links = within(nav).getAllByRole('link')
      expect(links.map((link) => link.textContent)).toEqual(['All platforms', 'Twitch', 'YouTube'])
      expect(within(nav).getByRole('link', { name: 'Twitch' })).toHaveAttribute(
        'aria-current',
        'page',
      )
      expect(within(nav).getByRole('link', { name: 'All platforms' })).not.toHaveAttribute(
        'aria-current',
      )
    })

    it('offers only the content types a connector writes, by label, plus an all option', () => {
      render(<ContentLibrary rows={CONTENT_ROWS} query={DEFAULT_CONTENT_QUERY} />)

      const nav = screen.getByRole('navigation', { name: 'Filter by type' })
      expect(
        within(nav)
          .getAllByRole('link')
          .map((link) => link.textContent),
      ).toEqual(['All types', 'Video', 'Short', 'VOD', 'Clip'])
      expect(within(nav).getByRole('link', { name: 'All types' })).toHaveAttribute(
        'aria-current',
        'page',
      )
    })

    it('marks the all options current when the URL names a platform or type not offered', () => {
      const params = new URLSearchParams('platform=tiktok&type=stream')
      render(<ContentLibrary rows={[]} query={parseContentQuery(params)} params={params} />)

      const platforms = screen.getByRole('navigation', { name: 'Filter by platform' })
      expect(within(platforms).getByRole('link', { name: 'All platforms' })).toHaveAttribute(
        'aria-current',
        'page',
      )
      const types = screen.getByRole('navigation', { name: 'Filter by type' })
      expect(within(types).getByRole('link', { name: 'All types' })).toHaveAttribute(
        'aria-current',
        'page',
      )
      expect(screen.getByText(/no content synced yet/i)).toBeInTheDocument()
    })

    it('builds filter links that keep the sort and the other filter', () => {
      const params = new URLSearchParams('sort=views&dir=asc&type=clip')
      render(
        <ContentLibrary
          rows={CONTENT_ROWS}
          query={{ sort: 'views', dir: 'asc', type: 'clip' }}
          params={params}
        />,
      )

      const platforms = screen.getByRole('navigation', { name: 'Filter by platform' })
      expect(within(platforms).getByRole('link', { name: 'YouTube' })).toHaveAttribute(
        'href',
        '/content?sort=views&dir=asc&type=clip&platform=youtube',
      )
      const types = screen.getByRole('navigation', { name: 'Filter by type' })
      expect(within(types).getByRole('link', { name: 'All types' })).toHaveAttribute(
        'href',
        '/content?sort=views&dir=asc',
      )
    })
  })

  describe('empty states', () => {
    it('explains an empty library without offering to clear filters', () => {
      render(<ContentLibrary rows={[]} query={DEFAULT_CONTENT_QUERY} />)

      expect(screen.queryByRole('table')).not.toBeInTheDocument()
      expect(screen.getByText(/no content synced yet/i)).toBeInTheDocument()
      expect(screen.queryByRole('link', { name: 'Clear filters' })).not.toBeInTheDocument()
    })

    it('offers a way back when the filters match nothing', () => {
      const params = new URLSearchParams('platform=youtube&type=short&sort=views&dir=desc')
      render(
        <ContentLibrary
          rows={[]}
          query={{ platform: 'youtube', type: 'short', sort: 'views', dir: 'desc' }}
          params={params}
        />,
      )

      expect(screen.queryByRole('table')).not.toBeInTheDocument()
      expect(screen.getByText(/nothing matches these filters/i)).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Clear filters' })).toHaveAttribute(
        'href',
        '/content?sort=views&dir=desc',
      )
    })
  })

  // listContent reads at most CONTENT_LIST_LIMIT items (#82); when it had to
  // leave older ones out, the surface says so rather than posing as complete.
  describe('bounded list', () => {
    it('says only the newest items are shown when the list was truncated', () => {
      render(<ContentLibrary rows={CONTENT_ROWS} query={DEFAULT_CONTENT_QUERY} truncated />)

      expect(
        screen.getByText(
          `Showing the ${CONTENT_LIST_LIMIT} most recently published items. Sorting ranks only these; filter by platform or type to reach older ones.`,
        ),
      ).toBeInTheDocument()
    })

    // Offering the filter that is already on would be advice that changes nothing.
    it.each([
      ['platform', { platform: 'youtube' }, 'items. Sorting ranks only these; filter by type to'],
      ['type', { type: 'clip' }, 'items. Sorting ranks only these; filter by platform to'],
      ['platform and type', { platform: 'twitch', type: 'clip' }, 'matches. Sorting ranks only'],
    ] as const)('suggests only filters still open when %s is set', (_set, filters, text) => {
      render(
        <ContentLibrary
          rows={CONTENT_ROWS}
          query={{ ...DEFAULT_CONTENT_QUERY, ...filters }}
          truncated
        />,
      )

      expect(
        screen.getByText(`Showing the ${CONTENT_LIST_LIMIT} most recently published ${text}`, {
          exact: false,
        }),
      ).toBeInTheDocument()
    })

    it('says nothing about a bound when the whole library is listed', () => {
      render(<ContentLibrary rows={CONTENT_ROWS} query={DEFAULT_CONTENT_QUERY} />)

      expect(screen.queryByText(/most recently published items/)).not.toBeInTheDocument()
    })
  })
})
