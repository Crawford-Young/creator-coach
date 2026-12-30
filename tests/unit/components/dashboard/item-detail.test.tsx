import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { ItemDetail } from '@/components/dashboard/item-detail'
import {
  ITEM_NOW,
  TWITCH_ITEM,
  TWITCH_ITEM_SERIES,
  YOUTUBE_ITEM,
  YOUTUBE_ITEM_SERIES,
  contentDetail,
} from '../../../fixtures/item-detail'

function chartTable(name: string): HTMLElement {
  return screen.getByRole('table', { name })
}

describe('ItemDetail — header', () => {
  it('heads the page with the item’s title', () => {
    render(<ItemDetail item={YOUTUBE_ITEM} series={[]} range="30d" now={ITEM_NOW} />)

    expect(
      screen.getByRole('heading', { level: 1, name: 'Patch notes explained' }),
    ).toBeInTheDocument()
  })

  it('gives an untitled item the same fallback title the table shows', () => {
    render(
      <ItemDetail
        item={contentDetail({ type: 'clip', title: '  ' })}
        series={[]}
        range="30d"
        now={ITEM_NOW}
      />,
    )

    expect(screen.getByRole('heading', { level: 1, name: 'Untitled Clip' })).toBeInTheDocument()
  })

  it('links back to the content library', () => {
    render(<ItemDetail item={YOUTUBE_ITEM} series={[]} range="30d" now={ITEM_NOW} />)

    expect(screen.getByRole('link', { name: 'Back to content' })).toHaveAttribute(
      'href',
      '/content',
    )
  })

  it('returns to the list as it was filtered and sorted, without the item’s range', () => {
    render(
      <ItemDetail
        item={YOUTUBE_ITEM}
        series={[]}
        range="7d"
        params={new URLSearchParams('platform=youtube&sort=views&dir=asc&range=7d')}
        now={ITEM_NOW}
      />,
    )

    expect(screen.getByRole('link', { name: 'Back to content' })).toHaveAttribute(
      'href',
      '/content?platform=youtube&sort=views&dir=asc',
    )
  })

  it('renders the thumbnail as a decorative image, filling a Twitch size template', () => {
    render(<ItemDetail item={TWITCH_ITEM} series={[]} range="30d" now={ITEM_NOW} />)

    const image = screen.getByRole('presentation')
    expect(image.tagName).toBe('IMG')
    expect(image).toHaveAttribute('alt', '')
    expect(decodeURIComponent(image.getAttribute('src') ?? '')).toContain('thumb0-640x360.jpg')
  })

  it('shows a placeholder, not a broken image, when there is no usable thumbnail', () => {
    render(
      <ItemDetail
        item={contentDetail({ thumbnailUrl: undefined })}
        series={[]}
        range="30d"
        now={ITEM_NOW}
      />,
    )

    expect(screen.queryByRole('presentation')).not.toBeInTheDocument()
    expect(screen.getByTestId('thumbnail-placeholder')).toBeInTheDocument()
  })

  it('names the platform beside its series-colored dot and the type as a readable chip', () => {
    render(<ItemDetail item={TWITCH_ITEM} series={[]} range="30d" now={ITEM_NOW} />)

    expect(screen.getByText('Twitch')).toBeInTheDocument()
    expect(screen.getByTestId('platform-dot').style.backgroundColor).toBe('var(--series-twitch)')
    expect(screen.getByText('VOD')).toBeInTheDocument()
    expect(screen.queryByText('vod')).not.toBeInTheDocument()
  })

  it('shows the publish date as a UTC calendar date with a machine-readable stamp', () => {
    render(<ItemDetail item={YOUTUBE_ITEM} series={[]} range="30d" now={ITEM_NOW} />)

    const published = screen.getByText('Aug 3, 2026')
    expect(published.tagName).toBe('TIME')
    expect(published).toHaveAttribute('datetime', '2026-08-03T09:30:00.000Z')
  })

  it.each([
    ['under an hour as minutes and seconds', 600, '10:00', 'PT600S'],
    ['a short with single-digit seconds', 65, '1:05', 'PT65S'],
    ['an hour or more with hours first', 3723, '1:02:03', 'PT3723S'],
  ])('shows a duration %s', (_label, durationSec, text, stamp) => {
    render(
      <ItemDetail item={contentDetail({ durationSec })} series={[]} range="30d" now={ITEM_NOW} />,
    )

    const duration = screen.getByText(text)
    expect(duration.tagName).toBe('TIME')
    expect(duration).toHaveAttribute('datetime', stamp)
  })

  // A clip synced before its duration was known: say nothing rather than 0:00.
  it('leaves the duration out when the item has none', () => {
    render(
      <ItemDetail
        item={contentDetail({ durationSec: undefined })}
        series={[]}
        range="30d"
        now={ITEM_NOW}
      />,
    )

    expect(screen.queryByText('Duration')).not.toBeInTheDocument()
  })

  it('links out to the item on its platform, in a new tab that says so', () => {
    render(<ItemDetail item={YOUTUBE_ITEM} series={[]} range="30d" now={ITEM_NOW} />)

    const link = screen.getByRole('link', { name: 'Watch on YouTube (opens in a new tab)' })
    expect(link).toHaveAttribute('href', 'https://www.youtube.com/watch?v=abc')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })
})

describe('ItemDetail — metrics', () => {
  it('marks the active range in its own picker and keeps sibling params on each preset', () => {
    render(
      <ItemDetail
        item={YOUTUBE_ITEM}
        series={YOUTUBE_ITEM_SERIES}
        range="30d"
        params={new URLSearchParams('range=30d&from=table')}
        now={ITEM_NOW}
      />,
    )

    const picker = screen.getByRole('navigation', { name: 'Date range' })
    expect(within(picker).getByRole('link', { name: '30 days' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(within(picker).getByRole('link', { name: '7 days' })).toHaveAttribute(
      'href',
      '?range=7d&from=table',
    )
  })

  it('charts views, likes and comments for a YouTube item from its series', () => {
    render(
      <ItemDetail item={YOUTUBE_ITEM} series={YOUTUBE_ITEM_SERIES} range="7d" now={ITEM_NOW} />,
    )

    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Views',
      'Likes',
      'Comments',
    ])
    expect(within(chartTable('Views')).getByRole('cell', { name: '1,500' })).toBeInTheDocument()
    expect(within(chartTable('Likes')).getByRole('cell', { name: '95' })).toBeInTheDocument()
    expect(within(chartTable('Comments')).getByRole('cell', { name: '12' })).toBeInTheDocument()
  })

  // The chart spans the whole selected range, so a day with no reading is a
  // visible gap, not a day the axis silently skips.
  it('draws the full range axis with gaps for unrecorded days', () => {
    render(
      <ItemDetail item={YOUTUBE_ITEM} series={YOUTUBE_ITEM_SERIES} range="7d" now={ITEM_NOW} />,
    )

    // 7d measured back from Aug 10 12:00 UTC: Aug 3 through Aug 10, eight rows.
    const rows = within(chartTable('Views')).getAllByRole('row')
    expect(rows).toHaveLength(1 + 8)
    expect(
      within(chartTable('Views')).getByRole('rowheader', { name: 'Aug 9' }),
    ).toBeInTheDocument()
  })

  // Twitch reports views for a VOD or clip and nothing else; an always-empty
  // Likes panel would read as "nobody liked it".
  it('charts only views for a Twitch item', () => {
    render(<ItemDetail item={TWITCH_ITEM} series={TWITCH_ITEM_SERIES} range="7d" now={ITEM_NOW} />)

    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Views',
    ])
    expect(within(chartTable('Views')).getByRole('cell', { name: '5,000' })).toBeInTheDocument()
  })

  // A bounded range with nothing in it says nothing about older readings.
  it.each(['7d', '30d', '90d'] as const)(
    'says the %s range holds no readings and that a longer one may',
    (range) => {
      render(<ItemDetail item={YOUTUBE_ITEM} series={[]} range={range} now={ITEM_NOW} />)

      expect(screen.getByText('No readings in this range')).toBeInTheDocument()
      expect(screen.getByText('A longer range may have some.')).toBeInTheDocument()
      expect(screen.queryByText('No metric history yet')).not.toBeInTheDocument()
      expect(screen.queryByRole('table')).not.toBeInTheDocument()
      // The picker stays, so a wider range is one click away.
      expect(screen.getByRole('navigation', { name: 'Date range' })).toBeInTheDocument()
    },
  )

  it('says there is no metric history yet when all time holds no readings', () => {
    render(<ItemDetail item={YOUTUBE_ITEM} series={[]} range="all" now={ITEM_NOW} />)

    expect(screen.getByText('No metric history yet')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Nothing has been recorded for this item yet. Each nightly sync adds a reading.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  // TikTok and Instagram have no series token (P-18) and no connector; an item
  // from one gets the empty state rather than a chart painted in no color.
  it('shows the empty state for a platform with no chart color', () => {
    render(
      <ItemDetail
        item={contentDetail({ platform: 'tiktok' })}
        series={[{ day: '2026-08-10', platform: 'tiktok', metrics: { views: 9 } }]}
        range="7d"
        now={ITEM_NOW}
      />,
    )

    expect(screen.getByText('No readings in this range')).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })
})
