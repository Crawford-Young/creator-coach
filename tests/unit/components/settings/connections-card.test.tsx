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

    expect(screen.getByRole('alert')).toHaveTextContent('Could not connect YouTube. Try again.')
    expect(window.location.search).toBe('')
    expect((await axe(container)).violations).toEqual([])
  })

  it('says so when Google came back with another channel', () => {
    render(<ConnectionsCard accounts={[TWITCH]} youtubeLinkError="different_channel" />)

    expect(screen.getByRole('alert')).toHaveTextContent('a different YouTube channel')
  })
})
