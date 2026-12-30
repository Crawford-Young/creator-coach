import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { ContentLibrary } from '@/components/dashboard/content-library'
import {
  CONTENT_LIST_LIMIT,
  DEFAULT_CONTENT_QUERY,
  MAX_CONTENT_PAGE,
  parseContentQuery,
} from '@/lib/content-query'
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

  // listContent reads one window of CONTENT_LIST_LIMIT items (#82); when the
  // library needs more, the surface says which one rather than posing as complete.
  describe('bounded list', () => {
    const ranked = 'Sorting ranks only these.'

    function pager(): HTMLElement | null {
      return screen.queryByRole('navigation', { name: 'Content pages' })
    }

    function renderPage(page: number, truncated: boolean, search = ''): void {
      const params = new URLSearchParams(search)
      if (page > 1) params.set('page', String(page))
      render(
        <ContentLibrary
          rows={CONTENT_ROWS}
          query={parseContentQuery(params)}
          params={params}
          truncated={truncated}
        />,
      )
    }

    it.each(['', 'platform=youtube', 'type=clip', 'platform=twitch&type=clip'])(
      'says only the newest items are shown on page 1 (%j)',
      (search) => {
        renderPage(1, true, search)

        expect(
          screen.getByText(
            `Showing the ${CONTENT_LIST_LIMIT} most recently published items. ${ranked}`,
          ),
        ).toBeInTheDocument()
      },
    )

    it('says which items a later page shows', () => {
      renderPage(3, true)

      const last = (2 * CONTENT_LIST_LIMIT + CONTENT_ROWS.length).toLocaleString('en-US')
      expect(
        screen.getByText(`Showing items 1,001 to ${last}, newest first. ${ranked}`),
      ).toBeInTheDocument()
    })

    it('links only to older items from page 1, keeping filters and sort', () => {
      renderPage(1, true, 'type=clip&sort=views&dir=asc')

      const links = within(pager() as HTMLElement).getAllByRole('link')
      expect(links.map((link) => link.textContent)).toEqual(['Older items'])
      expect(links[0]).toHaveAttribute('href', '/content?type=clip&sort=views&dir=asc&page=2')
    })

    it('links both ways from a middle page, leaving page 1 out of the link', () => {
      renderPage(2, true)

      expect(screen.getByRole('link', { name: 'Newer items' })).toHaveAttribute('href', '/content')
      expect(screen.getByRole('link', { name: 'Older items' })).toHaveAttribute(
        'href',
        '/content?page=3',
      )
    })

    it('links only to newer items from the last page', () => {
      renderPage(3, false)

      expect(screen.getByRole('link', { name: 'Newer items' })).toHaveAttribute(
        'href',
        '/content?page=2',
      )
      expect(screen.queryByRole('link', { name: 'Older items' })).not.toBeInTheDocument()
    })

    it('offers no older page past the last one the URL accepts', () => {
      renderPage(MAX_CONTENT_PAGE, true)

      expect(screen.queryByRole('link', { name: 'Older items' })).not.toBeInTheDocument()
    })

    it('says nothing about a bound when the whole library is listed', () => {
      renderPage(1, false)

      expect(screen.queryByText(ranked, { exact: false })).not.toBeInTheDocument()
      expect(pager()).not.toBeInTheDocument()
    })

    it.each(['page=4&sort=views&dir=asc', 'page=4&type=clip&sort=views&dir=asc'])(
      'says a page past the end holds nothing and links to the newest (%j)',
      (search) => {
        const params = new URLSearchParams(search)
        render(<ContentLibrary rows={[]} query={parseContentQuery(params)} params={params} />)

        expect(screen.getByText('There are no items this far back')).toBeInTheDocument()
        expect(screen.queryByText(/no content synced yet/i)).not.toBeInTheDocument()
        expect(screen.queryByText(/nothing matches/i)).not.toBeInTheDocument()
        expect(screen.queryByText(ranked, { exact: false })).not.toBeInTheDocument()
        expect(pager()).not.toBeInTheDocument()
        params.delete('page')
        expect(screen.getByRole('link', { name: 'Go to the newest items' })).toHaveAttribute(
          'href',
          `/content?${params.toString()}`,
        )
      },
    )

    it('links to the newest items from a past-end page rendered without params', () => {
      render(<ContentLibrary rows={[]} query={{ ...DEFAULT_CONTENT_QUERY, page: 2 }} />)

      expect(screen.getByRole('link', { name: 'Go to the newest items' })).toHaveAttribute(
        'href',
        '/content',
      )
    })
  })
})
