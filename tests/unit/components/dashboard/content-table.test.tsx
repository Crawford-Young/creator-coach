import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { ContentTable } from '@/components/dashboard/content-table'
import { DEFAULT_CONTENT_QUERY } from '@/lib/content-query'
import {
  CONTENT_ROWS,
  TWITCH_VOD,
  UNTITLED_CLIP,
  YOUTUBE_VIDEO,
  contentRow,
} from '../../../fixtures/content'

function rowFor(name: string): HTMLElement {
  const link = screen.getByRole('link', { name })
  const row = link.closest('tr')
  if (row === null) throw new Error(`no table row holds the "${name}" link`)
  return row
}

function dotColor(row: HTMLElement): string {
  return within(row).getByTestId('platform-dot').style.backgroundColor
}

describe('ContentTable', () => {
  it('renders one body row per item, in the order given', () => {
    render(<ContentTable rows={CONTENT_ROWS} query={DEFAULT_CONTENT_QUERY} />)

    const [, ...bodyRows] = screen.getAllByRole('row')
    expect(bodyRows).toHaveLength(3)
    expect(within(bodyRows[0]!).getByRole('link')).toHaveTextContent('Patch notes explained')
    expect(within(bodyRows[2]!).getByRole('link')).toHaveTextContent('Ranked grind, day 40')
  })

  // Navigation is a real link in the title cell, not a row onClick: keyboard
  // and screen-reader users reach it, and it needs no hit-testing to work.
  it('links each title to the item’s drill-down page', () => {
    render(<ContentTable rows={[YOUTUBE_VIDEO]} query={DEFAULT_CONTENT_QUERY} />)

    expect(screen.getByRole('link', { name: 'Patch notes explained' })).toHaveAttribute(
      'href',
      `/content/${YOUTUBE_VIDEO.id}`,
    )
  })

  it('passes the list’s filters and sort on to the item page', () => {
    render(
      <ContentTable
        rows={[YOUTUBE_VIDEO]}
        query={DEFAULT_CONTENT_QUERY}
        params={new URLSearchParams('platform=youtube&sort=views&dir=asc')}
      />,
    )

    expect(screen.getByRole('link', { name: 'Patch notes explained' })).toHaveAttribute(
      'href',
      `/content/${YOUTUBE_VIDEO.id}?platform=youtube&sort=views&dir=asc`,
    )
  })

  it('gives an untitled item a fallback title instead of a blank link', () => {
    render(<ContentTable rows={[UNTITLED_CLIP]} query={DEFAULT_CONTENT_QUERY} />)

    expect(screen.getByRole('link', { name: 'Untitled Clip' })).toHaveAttribute(
      'href',
      `/content/${UNTITLED_CLIP.id}`,
    )
  })

  it('shows the type as a readable label, not the stored enum', () => {
    render(<ContentTable rows={[TWITCH_VOD, YOUTUBE_VIDEO]} query={DEFAULT_CONTENT_QUERY} />)

    expect(within(rowFor('Ranked grind, day 40')).getByText('VOD')).toBeInTheDocument()
    expect(within(rowFor('Ranked grind, day 40')).queryByText('vod')).not.toBeInTheDocument()
    expect(within(rowFor('Patch notes explained')).getByText('Video')).toBeInTheDocument()
  })

  it('names the platform beside a dot in that platform’s series color', () => {
    render(<ContentTable rows={[TWITCH_VOD, YOUTUBE_VIDEO]} query={DEFAULT_CONTENT_QUERY} />)

    const twitchRow = rowFor('Ranked grind, day 40')
    expect(within(twitchRow).getByText('Twitch')).toBeInTheDocument()
    // The inline declaration, not computed style: happy-dom resolves no custom
    // properties, so a computed read of a var() is always empty.
    expect(dotColor(twitchRow)).toBe('var(--series-twitch)')
    expect(dotColor(rowFor('Patch notes explained'))).toBe('var(--series-youtube)')
  })

  // TikTok and Instagram have no series token yet (P-18), and an undefined
  // custom property silently paints nothing.
  it('falls back to a neutral dot for a platform with no series color', () => {
    render(
      <ContentTable
        rows={[contentRow({ platform: 'tiktok', title: 'Dance' })]}
        query={DEFAULT_CONTENT_QUERY}
      />,
    )

    expect(dotColor(rowFor('Dance'))).toBe('var(--muted-foreground)')
  })

  it('renders a resolved thumbnail as a decorative image beside the title', () => {
    render(<ContentTable rows={[TWITCH_VOD]} query={DEFAULT_CONTENT_QUERY} />)

    const image = within(rowFor('Ranked grind, day 40')).getByRole('presentation')
    expect(image.tagName).toBe('IMG')
    expect(image).toHaveAttribute('alt', '')
    // The Twitch size template was filled before next/image saw the URL.
    expect(decodeURIComponent(image.getAttribute('src') ?? '')).toContain('thumb0-320x180.jpg')
  })

  it('shows a placeholder, not a broken image, when there is no usable thumbnail', () => {
    render(<ContentTable rows={[UNTITLED_CLIP]} query={DEFAULT_CONTENT_QUERY} />)

    const row = rowFor('Untitled Clip')
    expect(within(row).queryByRole('presentation')).not.toBeInTheDocument()
    expect(within(row).getByTestId('thumbnail-placeholder')).toBeInTheDocument()
  })

  it('formats the publish date as a UTC calendar date in a machine-readable <time>', () => {
    render(<ContentTable rows={[YOUTUBE_VIDEO]} query={DEFAULT_CONTENT_QUERY} />)

    const time = within(rowFor('Patch notes explained')).getByText('Aug 3, 2026')
    expect(time.tagName).toBe('TIME')
    expect(time).toHaveAttribute('dateTime', '2026-08-03T09:30:00.000Z')
  })

  it('formats measured metrics and marks unmeasured ones as no data', () => {
    render(<ContentTable rows={[YOUTUBE_VIDEO, TWITCH_VOD]} query={DEFAULT_CONTENT_QUERY} />)

    const youtube = rowFor('Patch notes explained')
    expect(within(youtube).getByText('98,765')).toBeInTheDocument()
    expect(within(youtube).getByText('4,321')).toBeInTheDocument()
    expect(within(youtube).getByText('210')).toBeInTheDocument()

    const twitch = rowFor('Ranked grind, day 40')
    expect(within(twitch).getByText('1,234')).toBeInTheDocument()
    // Likes and comments: Twitch reports neither — unknown, not zero.
    expect(within(twitch).getAllByText('No data')).toHaveLength(2)
    expect(within(twitch).queryByText('0')).not.toBeInTheDocument()
  })

  describe('sortable headers', () => {
    it('marks only the active column with aria-sort', () => {
      render(<ContentTable rows={CONTENT_ROWS} query={{ sort: 'views', dir: 'desc' }} />)

      expect(screen.getByRole('columnheader', { name: /views/i })).toHaveAttribute(
        'aria-sort',
        'descending',
      )
      expect(screen.getByRole('columnheader', { name: /published/i })).not.toHaveAttribute(
        'aria-sort',
      )
    })

    it('flips the direction on the active column’s link', () => {
      render(<ContentTable rows={CONTENT_ROWS} query={{ sort: 'views', dir: 'desc' }} />)

      expect(screen.getByRole('link', { name: 'Views' })).toHaveAttribute(
        'href',
        '/content?sort=views&dir=asc',
      )
    })

    it('reports ascending and flips back to descending', () => {
      render(<ContentTable rows={CONTENT_ROWS} query={{ sort: 'title', dir: 'asc' }} />)

      expect(screen.getByRole('columnheader', { name: /title/i })).toHaveAttribute(
        'aria-sort',
        'ascending',
      )
      expect(screen.getByRole('link', { name: 'Title' })).toHaveAttribute(
        'href',
        '/content?sort=title&dir=desc',
      )
    })

    it('starts inactive columns in their natural direction', () => {
      render(<ContentTable rows={CONTENT_ROWS} query={DEFAULT_CONTENT_QUERY} />)

      expect(screen.getByRole('link', { name: 'Likes' })).toHaveAttribute(
        'href',
        '/content?sort=likes&dir=desc',
      )
      expect(screen.getByRole('link', { name: 'Comments' })).toHaveAttribute(
        'href',
        '/content?sort=comments&dir=desc',
      )
      expect(screen.getByRole('link', { name: 'Published' })).toHaveAttribute(
        'href',
        '/content?sort=publishedAt&dir=asc',
      )
    })

    it('keeps the active filters in every sort link', () => {
      const params = new URLSearchParams('platform=youtube')
      render(
        <ContentTable
          rows={CONTENT_ROWS}
          query={{ ...DEFAULT_CONTENT_QUERY, platform: 'youtube' }}
          params={params}
        />,
      )

      expect(screen.getByRole('link', { name: 'Views' })).toHaveAttribute(
        'href',
        '/content?platform=youtube&sort=views&dir=desc',
      )
    })

    // Platform and type sit under the title: filterable above the table, never sortable.
    it('offers sorting on the title, the date and the metrics only', () => {
      render(<ContentTable rows={CONTENT_ROWS} query={DEFAULT_CONTENT_QUERY} />)

      const headers = screen.getAllByRole('columnheader')
      expect(headers.map((header) => header.textContent)).toEqual([
        'Title',
        'Published',
        'Views',
        'Likes',
        'Comments',
      ])
      for (const header of headers) expect(within(header).getByRole('link')).toBeInTheDocument()
    })
  })
})
