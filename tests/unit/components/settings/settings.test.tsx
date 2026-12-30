import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderToString } from 'react-dom/server'
import { Settings } from '@/components/settings/settings'
import { assembleProfile, toFormState } from '@/components/onboarding/persona-fields'
import type { PersonaProfile } from '@/lib/persona/schema'

const { savePersonaProfile, refresh, signOut, toast } = vi.hoisted(() => ({
  savePersonaProfile: vi.fn(),
  refresh: vi.fn(),
  signOut: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock('@/lib/actions/persona', () => ({ savePersonaProfile }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
vi.mock('next-auth/react', () => ({
  getCsrfToken: vi.fn().mockResolvedValue('token'),
  signIn: vi.fn(),
  signOut,
}))
vi.mock('@/lib/ui', async () => ({
  ...(await vi.importActual<typeof import('@/lib/ui')>('@/lib/ui')),
  toast,
}))

const USER = 'user-1'
const OPENED_AT = new Date('2026-01-01T00:00:00.000Z')
const SAVED_AT = new Date('2026-01-02T00:00:00.000Z')
const SAVED = { ok: true, updatedAt: SAVED_AT } as const

const PROFILE: PersonaProfile = {
  identity: { mainDraw: 'Honest tutorials', archetype: 'The Mentor' },
  contentPillars: {
    anchor: { name: 'Deep Dives', mode: 'long-form' },
    rotation: ['Reviews', 'Q&A'],
  },
  voice: {
    toneWords: ['calm', 'dry'],
    sampleLines: ['Right, from the top.', 'Good, now again.'],
    dos: ['Explain why', 'Show the mistake'],
    donts: ['Rush'],
    wildcardDial: 6,
  },
  philosophy: { values: ['care', 'craft'], statement: 'Teach with care' },
  audience: { description: 'Beginner devs', servesWho: 'New coders' },
  constraints: {
    timezone: 'BST',
    weeklySchedule: 'Mon and Wed',
    collabAvailability: 'Weekends',
  },
  sustainability: {
    energyPatterns: 'Mornings best',
    burnoutTriggers: ['Late nights', 'No breaks'],
    restNeeds: 'One day off',
  },
  platforms: { primary: { type: 'twitch', handle: 'yak_live' }, clipTargets: ['tiktok', 'shorts'] },
}

function renderSettings(): ReturnType<typeof userEvent.setup> {
  render(
    <Settings
      accounts={[]}
      profile={PROFILE}
      updatedAt={OPENED_AT}
      userId={USER}
      youtubeLinkError={undefined}
    />,
  )
  return userEvent.setup()
}

const save = (): HTMLElement => screen.getByRole('button', { name: 'Save profile' })

beforeEach(() => {
  vi.clearAllMocks()
  savePersonaProfile.mockResolvedValue(SAVED)
})

afterEach(() => {
  document.body.replaceChildren()
})

describe('Settings', () => {
  it('takes no persona edits until it can keep them', () => {
    const container = document.body.appendChild(document.createElement('div'))
    container.innerHTML = renderToString(
      <Settings
        accounts={[]}
        profile={PROFILE}
        updatedAt={OPENED_AT}
        userId={USER}
        youtubeLinkError={undefined}
      />,
    )

    expect(within(container).getByLabelText('Main draw')).toBeDisabled()
    expect(within(container).getByRole('button', { name: 'Save profile' })).toBeDisabled()
  })

  it('survives a round trip through the form unchanged', () => {
    expect(assembleProfile(toFormState(PROFILE))).toEqual(PROFILE)
  })

  it('links to the legal pages', () => {
    renderSettings()
    const legal = within(screen.getByRole('navigation', { name: 'Legal' }))

    expect(legal.getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy')
    expect(legal.getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms')
  })

  it('shows every chapter of the saved persona at once', () => {
    renderSettings()

    expect(screen.getByLabelText('Archetype')).toHaveValue('The Mentor')
    expect(screen.getByLabelText('Anchor name')).toHaveValue('Deep Dives')
    expect(screen.getByLabelText('Timezone')).toHaveValue('BST')
    expect(screen.getByLabelText('Weekly schedule')).toHaveValue('Mon and Wed')
  })

  it('saves an edit and keeps the rest', async () => {
    const user = renderSettings()

    const archetype = screen.getByLabelText('Archetype')
    expect(screen.queryByText('Unsaved changes')).toBeNull()
    await user.clear(archetype)
    expect(screen.getByText('Unsaved changes')).toBeVisible()
    await user.type(archetype, 'The Guide')
    await user.click(save())

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Persona profile saved'))
    expect(savePersonaProfile).toHaveBeenCalledExactlyOnceWith(
      {
        ...PROFILE,
        identity: { ...PROFILE.identity, archetype: 'The Guide' },
      },
      USER,
      OPENED_AT,
    )
    expect(refresh).toHaveBeenCalledOnce()
    expect(save()).toHaveFocus()
    expect(screen.queryByText('Unsaved changes')).toBeNull()
  })

  it('saves twice in a row, the second time on top of the first', async () => {
    const user = renderSettings()

    await user.type(screen.getByLabelText('Archetype'), ' II')
    await user.click(save())
    await waitFor(() => expect(save()).toHaveAttribute('aria-disabled', 'false'))
    await user.type(screen.getByLabelText('Archetype'), 'I')
    await user.click(save())

    expect(savePersonaProfile).toHaveBeenLastCalledWith(expect.anything(), USER, SAVED_AT)
  })

  it('keeps the version it was opened with after a refusal', async () => {
    savePersonaProfile.mockResolvedValueOnce({ ok: false, message: 'Changed elsewhere' })
    const user = renderSettings()

    await user.type(screen.getByLabelText('Archetype'), ' II')
    await user.click(save())
    await waitFor(() => expect(save()).toHaveAttribute('aria-disabled', 'false'))
    await user.click(save())

    expect(screen.getByLabelText('Archetype')).toHaveValue('The Mentor II')
    expect(savePersonaProfile).toHaveBeenLastCalledWith(expect.anything(), USER, OPENED_AT)
  })

  it('stops at the first empty answer, whichever chapter it is in', async () => {
    const user = renderSettings()

    await user.clear(screen.getByLabelText('Rest needs'))
    await user.clear(screen.getByLabelText('Anchor name'))
    await user.click(save())

    expect(savePersonaProfile).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Anchor name')).toHaveFocus()
    expect(screen.getByLabelText('Rest needs')).toBeInvalid()

    await user.type(screen.getByLabelText('Rest needs'), 'Sundays')
    expect(screen.getByLabelText('Rest needs')).toBeValid()
  })

  it('keeps the edit on screen when saving fails', async () => {
    savePersonaProfile.mockRejectedValueOnce(new Error('offline'))
    const user = renderSettings()

    await user.type(screen.getByLabelText('Archetype'), ' II')
    await user.click(save())

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Could not save your persona profile'),
    )
    expect(screen.getByLabelText('Archetype')).toHaveValue('The Mentor II')
    expect(refresh).not.toHaveBeenCalled()
    expect(save()).toHaveFocus()
    expect(screen.getByText('Unsaved changes')).toBeVisible()
  })

  it('says so and keeps the edit when another account is signed in now', async () => {
    savePersonaProfile.mockResolvedValueOnce({ ok: false, message: 'A different account' })
    const user = renderSettings()

    await user.type(screen.getByLabelText('Archetype'), ' II')
    await user.click(save())

    await waitFor(() => expect(toast.error).toHaveBeenCalledExactlyOnceWith('A different account'))
    expect(toast.success).not.toHaveBeenCalled()
    expect(refresh).not.toHaveBeenCalled()
    expect(screen.getByText('Unsaved changes')).toBeVisible()
    expect(save()).toHaveAttribute('aria-disabled', 'false')
  })

  it('starts over with the answers of the account that is signed in now', () => {
    const settings = (userId: string, profile: PersonaProfile): React.JSX.Element => (
      <Settings
        accounts={[]}
        profile={profile}
        updatedAt={OPENED_AT}
        userId={userId}
        youtubeLinkError={undefined}
      />
    )
    const { rerender } = render(settings(USER, PROFILE))

    rerender(
      settings('user-2', { ...PROFILE, identity: { mainDraw: 'Speed', archetype: 'The Racer' } }),
    )

    expect(screen.getByLabelText('Archetype')).toHaveValue('The Racer')
  })

  it('holds the form still while a save runs', async () => {
    let finish: (result: typeof SAVED) => void = () => undefined
    savePersonaProfile.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
    const user = renderSettings()
    const archetype = screen.getByLabelText('Archetype')
    await user.type(archetype, ' II')
    await user.click(save())

    const saving = screen.getByRole('button', { name: 'Saving…' })
    expect(saving).toHaveAttribute('aria-disabled', 'true')
    await user.click(saving)
    await user.type(archetype, 'I')
    expect(archetype).toHaveValue('The Mentor II')
    expect(savePersonaProfile).toHaveBeenCalledOnce()

    finish(SAVED)
    await waitFor(() => expect(save()).toHaveAttribute('aria-disabled', 'false'))
    await user.type(archetype, 'I')
    expect(archetype).toHaveValue('The Mentor III')
  })

  it('signs out from the page, the only way on a phone', async () => {
    const user = renderSettings()

    const account = screen.getByRole('region', { name: 'Account' })
    await user.click(within(account).getByRole('button', { name: 'Sign out' }))

    expect(signOut).toHaveBeenCalledWith({ redirectTo: '/signin' })
  })
})
