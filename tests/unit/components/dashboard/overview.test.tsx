import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { DashboardOverview } from '@/components/dashboard/overview'
import type { DayMetrics } from '@/lib/metrics/query'
import {
  OFFLINE,
  OVERVIEW_NOW,
  OVERVIEW_SERIES,
  TWITCH_ACCOUNT,
  YOUTUBE_ACCOUNT,
} from '../../../fixtures/dashboard'

vi.mock('next-auth/react', () => ({ signIn: vi.fn().mockResolvedValue(undefined) }))

describe('DashboardOverview', () => {
  it('heads the surface and reflects the active range in the picker', () => {
    render(
      <DashboardOverview
        range="7d"
        accounts={[TWITCH_ACCOUNT]}
        series={OVERVIEW_SERIES}
        live={OFFLINE}
        now={OVERVIEW_NOW}
      />,
    )

    expect(screen.getByRole('heading', { level: 1, name: 'Overview' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '7 days' })).toHaveAttribute('aria-current', 'page')
  })

  it('renders one card per linked platform', () => {
    render(
      <DashboardOverview
        range="7d"
        accounts={[TWITCH_ACCOUNT, YOUTUBE_ACCOUNT]}
        series={OVERVIEW_SERIES}
        live={OFFLINE}
        now={OVERVIEW_NOW}
      />,
    )

    expect(screen.getByRole('heading', { name: 'Twitch' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'YouTube' })).toBeInTheDocument()
    // Scoped to the cards region: the same figure also appears in the audience
    // chart's visually-hidden data table, which is the chart's own a11y contract.
    const platforms = screen.getByRole('region', { name: 'Platforms' })
    expect(within(platforms).getByText('1,120')).toBeInTheDocument()
  })

  it('renders the audience overlay plus the two YouTube trend charts', () => {
    render(
      <DashboardOverview
        range="7d"
        accounts={[TWITCH_ACCOUNT, YOUTUBE_ACCOUNT]}
        series={OVERVIEW_SERIES}
        live={OFFLINE}
        now={OVERVIEW_NOW}
      />,
    )

    expect(screen.getByRole('heading', { name: 'Followers & subscribers' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Views' })).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: 'Watch time (minutes per day)' }),
    ).toBeInTheDocument()
  })

  // Twitch read today and YouTube's nightly reading is still missing.
  it('compares seven days on both cards when only one platform has read today', () => {
    const readings = (platform: 'twitch' | 'youtube', newestDay: number): DayMetrics[] =>
      Array.from({ length: 8 }, (_, index) => ({
        day: `2026-08-${String(newestDay - 7 + index).padStart(2, '0')}`,
        platform,
        metrics: { subscribers: 100 + index, watchTimeMin: 10 + index },
      }))

    render(
      <DashboardOverview
        range="7d"
        accounts={[TWITCH_ACCOUNT, YOUTUBE_ACCOUNT]}
        series={[...readings('youtube', 9), ...readings('twitch', 10)]}
        live={OFFLINE}
        now={OVERVIEW_NOW}
      />,
    )

    const platforms = within(screen.getByRole('region', { name: 'Platforms' }))
    expect(
      platforms.getAllByTestId('metric-trend-subscribers').map((trend) => trend.textContent),
    ).toEqual(['+7 in range', '+7 in range'])
    // Seven days of watch time, without the day they are compared with.
    expect(platforms.getByText('98')).toBeInTheDocument()
    const watchTime = screen.getByRole('table', { name: /watch time/i })
    const days = within(watchTime).getAllByRole('rowheader')
    expect(days).toHaveLength(7)
    expect([days[0].textContent, days.at(-1)?.textContent]).toEqual(['Aug 3', 'Aug 9'])
  })

  // YouTube was linked today and has nothing yet; Twitch's last reading is Aug 9.
  it('adds no empty day to a shared chart for a platform without readings', () => {
    render(
      <DashboardOverview
        range="7d"
        accounts={[TWITCH_ACCOUNT, YOUTUBE_ACCOUNT]}
        series={Array.from({ length: 8 }, (_, index) => ({
          day: `2026-08-${String(2 + index).padStart(2, '0')}`,
          platform: 'twitch' as const,
          metrics: { followers: 100 + index },
        }))}
        live={OFFLINE}
        now={OVERVIEW_NOW}
      />,
    )

    const followers = screen.getByRole('table', { name: /followers & subscribers/i })
    const days = within(followers).getAllByRole('rowheader')
    expect([days[0].textContent, days.at(-1)?.textContent]).toEqual(['Aug 2', 'Aug 9'])
  })

  // Linking YouTube fills in its past watch time; its first nightly reading is still to come.
  it('adds no empty day for a platform that only has its past daily values', () => {
    const series = Array.from({ length: 8 }, (_, index): DayMetrics[] => {
      const day = `2026-08-${String(2 + index).padStart(2, '0')}`
      return [
        { day, platform: 'twitch', metrics: { followers: 100 + index } },
        { day, platform: 'youtube', metrics: { watchTimeMinutes: 14 } },
      ]
    }).flat()
    render(
      <DashboardOverview
        range="7d"
        accounts={[TWITCH_ACCOUNT, YOUTUBE_ACCOUNT]}
        series={series}
        live={OFFLINE}
        now={OVERVIEW_NOW}
      />,
    )

    const followers = screen.getByRole('table', { name: /followers & subscribers/i })
    const days = within(followers).getAllByRole('rowheader')
    expect([days[0].textContent, days.at(-1)?.textContent]).toEqual(['Aug 2', 'Aug 9'])
  })

  it('surfaces the reauth banner above the cards', () => {
    render(
      <DashboardOverview
        range="7d"
        accounts={[{ ...TWITCH_ACCOUNT, status: 'reauth_required' }]}
        series={OVERVIEW_SERIES}
        live={OFFLINE}
        now={OVERVIEW_NOW}
      />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent('Twitch access for nightowl expired.')
    expect(screen.getByRole('heading', { name: 'Twitch' })).toBeInTheDocument()
  })

  it('sends a creator with nothing linked to settings', () => {
    render(
      <DashboardOverview range="7d" accounts={[]} series={[]} live={OFFLINE} now={OVERVIEW_NOW} />,
    )

    expect(screen.getByText('No platforms linked yet')).toBeInTheDocument()
    expect(
      screen.getByText('Link your Twitch or YouTube account to start seeing your numbers here.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /link a platform/i })).toHaveAttribute(
      'href',
      '/settings',
    )
    expect(screen.queryByRole('heading', { name: 'Twitch' })).not.toBeInTheDocument()
  })

  it.each([
    ['with numbers', OVERVIEW_SERIES],
    ['without numbers yet', []],
  ])('offers to add YouTube next to a Twitch channel %s', (_label, series) => {
    render(
      <DashboardOverview
        range="7d"
        accounts={[TWITCH_ACCOUNT]}
        series={series}
        live={OFFLINE}
        now={OVERVIEW_NOW}
      />,
    )

    expect(screen.getByRole('heading', { name: 'Add your YouTube channel' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Connect YouTube' })).toHaveAttribute(
      'href',
      '/api/connections/google/start',
    )
  })

  it.each([
    ['with numbers', OVERVIEW_SERIES],
    ['without numbers yet', []],
  ])('stops offering YouTube once a channel is connected, %s', (_label, series) => {
    render(
      <DashboardOverview
        range="7d"
        accounts={[TWITCH_ACCOUNT, YOUTUBE_ACCOUNT]}
        series={series}
        live={OFFLINE}
        now={OVERVIEW_NOW}
      />,
    )

    expect(screen.queryByRole('link', { name: 'Connect YouTube' })).not.toBeInTheDocument()
  })

  // An empty series can mean "just connected" OR "picked a range that predates
  // the outage" — the copy has to be true of both, since the component cannot
  // tell them apart without a second query.
  it('tells a linked creator with no snapshots in range when to come back', () => {
    render(
      <DashboardOverview
        range="7d"
        accounts={[TWITCH_ACCOUNT]}
        series={[]}
        live={OFFLINE}
        now={OVERVIEW_NOW}
      />,
    )

    expect(screen.getByText('No data for this range yet')).toBeInTheDocument()
    expect(
      screen.getByText(
        'If you just connected an account, its first numbers can take until tomorrow to show up.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Twitch' })).not.toBeInTheDocument()
  })

  // The reauth banner is the one thing that must survive an empty dashboard —
  // an expired link is very often WHY there is no data.
  it('still shows the reauth banner when there are no snapshots', () => {
    render(
      <DashboardOverview
        range="7d"
        accounts={[{ ...TWITCH_ACCOUNT, status: 'reauth_required' }]}
        series={[]}
        live={OFFLINE}
        now={OVERVIEW_NOW}
      />,
    )

    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.getByText('No data for this range yet')).toBeInTheDocument()
  })

  // Twitch linked, but only YouTube reported inside this range. The page-level
  // empty state is unreachable here — the series is not empty — so the silence
  // has to be stated on the card that has nothing to show.
  it('gives a linked platform with no in-range readings its own empty card', () => {
    render(
      <DashboardOverview
        range="7d"
        accounts={[TWITCH_ACCOUNT, YOUTUBE_ACCOUNT]}
        series={OVERVIEW_SERIES.filter((day) => day.platform === 'youtube')}
        live={OFFLINE}
        now={OVERVIEW_NOW}
      />,
    )

    expect(screen.getByText('No Twitch data for this range yet.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'YouTube' })).toBeInTheDocument()
    expect(screen.queryByText('No YouTube data for this range yet.')).not.toBeInTheDocument()
  })

  it('badges a live Twitch channel', () => {
    render(
      <DashboardOverview
        range="7d"
        accounts={[TWITCH_ACCOUNT]}
        series={OVERVIEW_SERIES}
        live={{ twitch: { live: true, ccv: 342 } }}
        now={OVERVIEW_NOW}
      />,
    )

    expect(screen.getByText(/live/i)).toHaveTextContent('Live, 342 watching')
  })

  // The all-time axis has no arithmetic boundary — it starts at the earliest day
  // the series carries, so the chart still has to draw.
  it('renders charts for the all-time range', () => {
    render(
      <DashboardOverview
        range="all"
        accounts={[TWITCH_ACCOUNT]}
        series={OVERVIEW_SERIES}
        live={OFFLINE}
        now={OVERVIEW_NOW}
      />,
    )

    expect(screen.getByRole('heading', { name: 'Followers & subscribers' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'All time' })).toHaveAttribute('aria-current', 'page')
  })
})
