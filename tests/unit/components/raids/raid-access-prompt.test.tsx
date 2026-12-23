import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { signIn } from 'next-auth/react'
import { RaidAccessPrompt } from '@/components/raids/raid-access-prompt'

vi.mock('next-auth/react', () => ({ signIn: vi.fn().mockResolvedValue(undefined) }))

beforeEach(() => vi.mocked(signIn).mockClear())

describe('RaidAccessPrompt', () => {
  it.each([
    ['missing_scopes', 'Sign in again to turn on raids'],
    ['no_twitch', 'Sign in with Twitch to turn on raids'],
    ['reauth', 'Your Twitch sign-in expired'],
  ] as const)('explains %s', (status, heading) => {
    render(<RaidAccessPrompt status={status} />)

    expect(screen.getByRole('heading', { level: 1, name: 'Raids & collabs' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: heading })).toBeInTheDocument()
  })

  it.each(['missing_scopes', 'no_twitch', 'reauth'] as const)(
    'signs in with Twitch and comes back to the raids page from %s',
    async (status) => {
      render(<RaidAccessPrompt status={status} />)

      await userEvent.click(screen.getByRole('button', { name: 'Continue with Twitch' }))

      expect(signIn).toHaveBeenCalledExactlyOnceWith('twitch', { redirectTo: '/raids' })
    },
  )
})
