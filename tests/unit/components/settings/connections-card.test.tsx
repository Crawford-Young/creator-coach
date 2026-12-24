import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'jest-axe'
import { signIn } from 'next-auth/react'
import { ConnectionsCard } from '@/components/settings/connections-card'
import type { PlatformAccountSummary } from '@/lib/platform-accounts'

vi.mock('next-auth/react', () => ({
  getProviders: vi.fn().mockResolvedValue({}),
  signIn: vi.fn(),
}))

const TWITCH: PlatformAccountSummary = {
  id: '1',
  platform: 'twitch',
  handle: 'yak_live',
  status: 'active',
}
const YOUTUBE: PlatformAccountSummary = {
  id: '2',
  platform: 'youtube',
  handle: 'Yak Clips',
  status: 'active',
}

function row(platform: string): HTMLElement {
  return screen
    .getAllByRole('listitem')
    .find((item) => within(item).queryByText(platform) !== null) as HTMLElement
}

describe('ConnectionsCard', () => {
  it('offers to connect YouTube while only Twitch is linked', () => {
    render(<ConnectionsCard accounts={[TWITCH]} youtubeLinkError={undefined} />)

    expect(within(row('YouTube')).getByText('Not connected')).toBeInTheDocument()
    expect(within(row('YouTube')).getByRole('link', { name: 'Connect YouTube' })).toHaveAttribute(
      'href',
      '/api/connections/google/start',
    )
  })

  it('names each linked account, and gives a healthy Twitch link no button', () => {
    render(<ConnectionsCard accounts={[TWITCH, YOUTUBE]} youtubeLinkError={undefined} />)

    expect(within(row('Twitch')).getByText('yak_live')).toBeInTheDocument()
    expect(within(row('Twitch')).queryByRole('button')).not.toBeInTheDocument()
    expect(within(row('YouTube')).getByText('Yak Clips')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Reconnect YouTube' })).toBeInTheDocument()
    expect(screen.queryByText('Access expired')).not.toBeInTheDocument()
  })

  it('says which access expired and how to renew it', () => {
    render(
      <ConnectionsCard
        accounts={[{ ...TWITCH, status: 'reauth_required' }, YOUTUBE]}
        youtubeLinkError={undefined}
      />,
    )

    expect(within(row('Twitch')).getByText('Access expired')).toBeInTheDocument()
    expect(within(row('Twitch')).getByRole('button', { name: 'Reconnect Twitch' })).toBeEnabled()
    expect(within(row('YouTube')).queryByText('Access expired')).not.toBeInTheDocument()
  })

  it('offers Twitch too when no account is linked', () => {
    render(<ConnectionsCard accounts={[]} youtubeLinkError={undefined} />)

    expect(screen.getByRole('button', { name: 'Connect Twitch' })).toBeInTheDocument()
  })

  it('comes back to settings after Twitch', async () => {
    render(<ConnectionsCard accounts={[]} youtubeLinkError={undefined} />)
    await userEvent.click(screen.getByRole('button', { name: 'Connect Twitch' }))
    expect(signIn).toHaveBeenCalledWith('twitch', { redirectTo: '/settings' })
  })

  it('reports a failed YouTube link once', async () => {
    window.history.replaceState(null, '', '/settings?googleLinkError=1')
    const { container } = render(<ConnectionsCard accounts={[TWITCH]} youtubeLinkError="1" />)

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Could not connect YouTube. Try again with the Google account that owns your channel, and allow everything Google asks for.',
    )
    expect(window.location.search).toBe('')
    expect((await axe(container)).violations).toEqual([])
  })

  it('gives the general message for a code it does not know, and never shows the code', () => {
    render(<ConnectionsCard accounts={[TWITCH]} youtubeLinkError="anything else" />)

    expect(screen.getByRole('alert')).toHaveTextContent(
      /^Could not connect YouTube\. Try again with/,
    )
    expect(screen.queryByText(/anything else/)).toBeNull()
  })

  it.each([
    [
      'different_channel',
      'That is a different YouTube channel from the one connected here. Choose the connected channel and try again.',
    ],
    [
      'channel_taken',
      'That YouTube channel is already connected to another Creator Coach account, so nothing changed. Sign in with that account to see its numbers, or connect a different channel.',
    ],
    ['our_side', 'Could not connect YouTube because of a problem on our side. Try again later.'],
  ])('says what happened and what to do for %s', (flag, message) => {
    render(<ConnectionsCard accounts={[TWITCH]} youtubeLinkError={flag} />)

    expect(screen.getByRole('alert')).toHaveTextContent(message)
  })
})
