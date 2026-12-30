import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { hydrateRoot, type Root } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { PersonaWizard } from '@/components/onboarding/persona-wizard'
import { writeDraft } from '@/components/onboarding/persona-draft'
import { INITIAL_STATE } from '@/components/onboarding/persona-fields'
import { savePersonaProfile } from '@/lib/actions/persona'
import { toast } from '@/lib/ui'

vi.mock('@/lib/actions/persona', () => ({
  savePersonaProfile: vi.fn(),
}))

function stubMachineTimezone(timeZone: string): void {
  const { resolvedOptions } = Intl.DateTimeFormat.prototype
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(function (
    this: Intl.DateTimeFormat,
  ) {
    return { ...resolvedOptions.call(this), timeZone }
  })
}

const USER = 'user-1'

const SAVED = { ok: true, updatedAt: new Date() } as const
const replace = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }))

vi.mock('@/lib/ui', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ui')>('@/lib/ui')
  return {
    ...actual,
    toast: { success: vi.fn(), error: vi.fn() },
  }
})

const savePersonaProfileMock = vi.mocked(savePersonaProfile)

const toastSuccess = vi.mocked(toast.success)
const toastError = vi.mocked(toast.error)

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

beforeEach(() => {
  sessionStorage.clear()
  replace.mockClear()
  savePersonaProfileMock.mockClear()
  savePersonaProfileMock.mockResolvedValue(SAVED)
  toastSuccess.mockClear()
  toastError.mockClear()
})

type WizardUser = ReturnType<typeof userEvent.setup>

const next = (): HTMLElement => screen.getByRole('button', { name: 'Next' })
const save = (): HTMLElement => screen.getByRole('button', { name: 'Save profile' })

async function completeIdentity(user: WizardUser): Promise<void> {
  await user.type(screen.getByLabelText('Main draw'), 'Honest tutorials')
  await user.type(screen.getByLabelText('Archetype'), ' The Mentor ')
  await user.type(screen.getByLabelText('Audience description'), 'Beginner devs')
  await user.type(screen.getByLabelText('Who it serves'), 'New coders')
  await user.click(next())
}

async function completeVoice(user: WizardUser): Promise<void> {
  await user.type(screen.getByLabelText('Anchor name'), 'Deep Dives')
  await user.type(screen.getByLabelText('Anchor mode'), 'long-form')
  await user.type(screen.getByLabelText('Philosophy statement'), ' Teach with care ')
  await user.click(next())
}

async function completeRhythm(user: WizardUser): Promise<void> {
  await user.type(screen.getByLabelText('Weekly schedule'), 'Mon and Wed')
  await user.type(screen.getByLabelText('Collab availability'), 'Weekends')
  await user.type(screen.getByLabelText('Energy patterns'), 'Mornings best')
  await user.type(screen.getByLabelText('Rest needs'), 'One day off')
  await user.type(screen.getByLabelText('Primary platform'), 'youtube')
  await user.type(screen.getByLabelText('Handle'), ' @mentor ')
}

describe('PersonaWizard', () => {
  it('opens on the first of three chapters without taking focus', () => {
    render(<PersonaWizard userId={USER} />)
    expect(screen.getByText('Chapter 1 of 3')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Identity and draw' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Audience' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull()
    expect(document.body).toHaveFocus()
  })

  it('ties each error to its field, focuses the first, and clears it on typing', async () => {
    const user = userEvent.setup()
    render(<PersonaWizard userId={USER} />)
    await user.type(screen.getByLabelText('Main draw'), 'Honest tutorials')
    await user.type(screen.getByLabelText('Who it serves'), '   ')

    await user.click(next())

    const archetype = screen.getByLabelText('Archetype')
    expect(archetype).toHaveFocus()
    expect(archetype).toBeInvalid()
    expect(archetype).toHaveAccessibleDescription(
      'Archetype is required For example mentor, competitor or host.',
    )
    expect(screen.getByLabelText('Main draw')).toBeValid()
    expect(screen.getByLabelText('Who it serves')).toHaveAccessibleDescription(
      'Who it serves is required',
    )
    expect(screen.getByText('Chapter 1 of 3')).toBeInTheDocument()

    await user.type(archetype, 'T')
    expect(archetype).toBeValid()
    expect(archetype).toHaveAccessibleDescription('For example mentor, competitor or host.')
  })

  it('moves focus to the new chapter and keeps answers when going back', async () => {
    const user = userEvent.setup()
    render(<PersonaWizard userId={USER} />)
    await completeIdentity(user)

    expect(screen.getByRole('heading', { name: 'Voice and pillars' })).toHaveFocus()

    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('heading', { name: 'Identity and draw' })).toHaveFocus()
    expect(screen.getByLabelText('Archetype')).toHaveValue(' The Mentor ')
  })

  it('advances on Enter and fills the preview while typing', async () => {
    const user = userEvent.setup()
    render(<PersonaWizard userId={USER} />)
    const preview = within(screen.getByRole('region', { name: 'Persona preview' }))
    await completeIdentity(user)
    expect(preview.getByText('The Mentor')).toBeInTheDocument()

    await user.type(screen.getByLabelText('Anchor name'), 'Deep Dives{Enter}')
    expect(screen.getByLabelText('Anchor mode')).toHaveFocus()
    expect(preview.getByText('Deep Dives')).toBeInTheDocument()
  })

  it.each(['11', '-1', '2.5', ''])('rejects %o on the wildcard dial', async (value) => {
    const user = userEvent.setup()
    render(<PersonaWizard userId={USER} />)
    await completeIdentity(user)
    const dial = screen.getByLabelText('Wildcard dial')
    await user.clear(dial)
    if (value) await user.type(dial, value)
    await completeVoice(user)

    expect(dial).toBeInvalid()
    expect(dial).toHaveFocus()
    expect(screen.getByText('Wildcard dial must be a whole number from 0 to 10')).toBeVisible()
  })

  it('saves every answer in the shape of the profile', async () => {
    const user = userEvent.setup()
    render(<PersonaWizard userId={USER} />)
    await completeIdentity(user)

    await user.type(screen.getByLabelText(/^Rotation/), 'news, tips,')
    await user.type(screen.getByLabelText(/^Tone words/), 'warm, direct')
    await user.type(
      screen.getByLabelText(/^Sample lines/),
      'Slowly, now{Enter}{Enter}Let us dig in',
    )
    await user.type(screen.getByLabelText(/^Dos/), 'be kind, always{Enter}say thanks')
    await user.type(screen.getByLabelText(/^Don'ts/), 'be vague, ever{Enter}rush')
    const dial = screen.getByLabelText('Wildcard dial')
    await user.clear(dial)
    await user.type(dial, '7')
    await user.type(screen.getByLabelText(/^Values/), 'craft, honesty')
    await completeVoice(user)

    await user.type(screen.getByLabelText(/^Burnout triggers/), 'crunch, noise')
    await user.type(screen.getByLabelText(/^Clip targets/), 'tiktok, shorts')
    await completeRhythm(user)
    await user.click(save())

    expect(savePersonaProfileMock).toHaveBeenCalledTimes(1)
    expect(savePersonaProfileMock).toHaveBeenCalledWith(
      {
        identity: { mainDraw: 'Honest tutorials', archetype: 'The Mentor' },
        audience: { description: 'Beginner devs', servesWho: 'New coders' },
        contentPillars: {
          anchor: { name: 'Deep Dives', mode: 'long-form' },
          rotation: ['news', 'tips'],
        },
        voice: {
          toneWords: ['warm', 'direct'],
          sampleLines: ['Slowly, now', 'Let us dig in'],
          dos: ['be kind, always', 'say thanks'],
          donts: ['be vague, ever', 'rush'],
          wildcardDial: 7,
        },
        philosophy: { values: ['craft', 'honesty'], statement: 'Teach with care' },
        constraints: {
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          weeklySchedule: 'Mon and Wed',
          collabAvailability: 'Weekends',
        },
        sustainability: {
          energyPatterns: 'Mornings best',
          burnoutTriggers: ['crunch', 'noise'],
          restNeeds: 'One day off',
        },
        platforms: {
          primary: { type: 'youtube', handle: '@mentor' },
          clipTargets: ['tiktok', 'shorts'],
        },
      },
      USER,
      null,
    )
    expect(toastSuccess).toHaveBeenCalledWith('Persona profile saved')
    expect(replace).toHaveBeenCalledWith('/')
  })

  it('suggests the timezone on its own chapter and keeps one that was picked', async () => {
    const user = userEvent.setup()
    render(<PersonaWizard userId={USER} />)
    const timezoneName = Intl.DateTimeFormat().resolvedOptions().timeZone
    await completeIdentity(user)
    const preview = within(screen.getByRole('region', { name: 'Persona preview' }))
    expect(preview.queryByText(timezoneName)).toBeNull()
    await completeVoice(user)
    expect(preview.getByText(timezoneName)).toBeInTheDocument()
    await user.selectOptions(screen.getByLabelText('Timezone'), 'Europe/London')

    await user.click(screen.getByRole('button', { name: 'Back' }))
    await user.click(next())
    expect(screen.getByLabelText('Timezone')).toHaveValue('Europe/London')
  })

  it.each(['Etc/Unknown', '+01:00'])(
    'asks for a timezone when the machine says %s',
    async (zone) => {
      stubMachineTimezone(zone)
      const user = userEvent.setup()
      render(<PersonaWizard userId={USER} />)
      await completeIdentity(user)
      await completeVoice(user)
      expect(screen.getByLabelText('Timezone')).toHaveValue('')

      await completeRhythm(user)
      await user.click(save())
      expect(screen.getByLabelText('Timezone')).toHaveFocus()
      expect(screen.getByText('Timezone is required')).toBeVisible()
      expect(savePersonaProfileMock).not.toHaveBeenCalled()
    },
  )

  it('leaves the errors of a chapter behind when going back', async () => {
    const user = userEvent.setup()
    render(<PersonaWizard userId={USER} />)
    await completeIdentity(user)
    await user.click(next())
    expect(screen.getByText('Anchor name is required')).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Back' }))
    await user.click(next())
    expect(screen.getByLabelText('Anchor name')).toBeValid()
  })

  it('does not save an incomplete last chapter', async () => {
    const user = userEvent.setup()
    render(<PersonaWizard userId={USER} />)
    await completeIdentity(user)
    await completeVoice(user)
    await completeRhythm(user)
    await user.clear(screen.getByLabelText('Handle'))
    await user.click(save())

    expect(savePersonaProfileMock).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Handle')).toHaveFocus()
  })

  it('locks the form while saving, keeps focus, and frees it when the save fails', async () => {
    let fail: (error: Error) => void = () => undefined
    savePersonaProfileMock.mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = reject
      }),
    )
    const user = userEvent.setup()
    render(<PersonaWizard userId={USER} />)
    await completeIdentity(user)
    await completeVoice(user)
    await completeRhythm(user)
    await user.click(save())

    const saving = screen.getByRole('button', { name: 'Saving…' })
    expect(saving).toHaveAttribute('aria-disabled', 'true')
    expect(saving).toHaveFocus()
    await user.click(saving)
    expect(savePersonaProfileMock).toHaveBeenCalledTimes(1)
    const back = screen.getByRole('button', { name: 'Back' })
    expect(back).toHaveAttribute('aria-disabled', 'true')
    await user.click(back)
    expect(screen.getByText('Chapter 3 of 3')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Rest needs'), ' and more')
    expect(screen.getByLabelText('Rest needs')).toHaveValue('One day off')
    saving.focus()

    fail(new Error('save failed'))
    const freed = await screen.findByRole('button', { name: 'Save profile' })
    expect(freed).toHaveAttribute('aria-disabled', 'false')
    expect(freed).toHaveFocus()
    expect(toastError).toHaveBeenCalledWith('Could not save your persona profile')
    expect(toastSuccess).not.toHaveBeenCalled()
    expect(replace).not.toHaveBeenCalled()
  })
})

/** A reload: the page goes and comes back, and only the tab's storage is left. */
function reload(unmount: () => void, userId = USER): () => void {
  unmount()
  return render(<PersonaWizard userId={userId} />).unmount
}

function refuse(): never {
  throw new DOMException('blocked', 'SecurityError')
}

describe('PersonaWizard draft', () => {
  it('keeps the answers and the chapter through a reload, without moving focus', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<PersonaWizard userId={USER} />)
    await completeIdentity(user)
    await user.type(screen.getByLabelText('Anchor name'), 'Deep Dives')

    reload(unmount)

    expect(screen.getByText('Chapter 2 of 3')).toBeInTheDocument()
    expect(screen.getByLabelText('Anchor name')).toHaveValue('Deep Dives')
    expect(document.body).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByLabelText('Main draw')).toHaveValue('Honest tutorials')
    expect(screen.getByRole('heading', { name: 'Identity and draw' })).toHaveFocus()
  })

  it('keeps an answer typed on the first chapter', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<PersonaWizard userId={USER} />)
    await user.type(screen.getByLabelText('Main draw'), 'Honest tutorials')

    reload(unmount)

    expect(screen.getByLabelText('Main draw')).toHaveValue('Honest tutorials')
  })

  it('keeps a step back made after a restore', async () => {
    const user = userEvent.setup()
    const first = render(<PersonaWizard userId={USER} />)
    await completeIdentity(user)
    const unmount = reload(first.unmount)
    await user.click(screen.getByRole('button', { name: 'Back' }))

    reload(unmount)

    expect(screen.getByText('Chapter 1 of 3')).toBeInTheDocument()
  })

  it('restores under Strict Mode, which runs effects twice', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<PersonaWizard userId={USER} />)
    await completeIdentity(user)
    unmount()

    render(<PersonaWizard userId={USER} />, { wrapper: StrictMode })

    expect(screen.getByText('Chapter 2 of 3')).toBeInTheDocument()
    expect(document.body).toHaveFocus()
  })

  it('restores after hydrating the server markup, with no mismatch', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<PersonaWizard userId={USER} />)
    await completeIdentity(user)
    unmount()
    const container = document.body.appendChild(document.createElement('div'))
    // The server has no storage, so its markup is the empty first chapter.
    vi.stubGlobal('sessionStorage', undefined)
    container.innerHTML = renderToString(<PersonaWizard userId={USER} />)
    vi.unstubAllGlobals()
    expect(container).toHaveTextContent('Chapter 1 of 3')

    const onRecoverableError = vi.fn()
    let root: Root | undefined
    await act(async () => {
      root = hydrateRoot(container, <PersonaWizard userId={USER} />, { onRecoverableError })
    })

    expect(onRecoverableError).not.toHaveBeenCalled()
    expect(container).toHaveTextContent('Chapter 2 of 3')
    expect(document.body).toHaveFocus()
    act(() => root?.unmount())
  })

  it('takes no answers until it can keep them', () => {
    const container = document.body.appendChild(document.createElement('div'))
    container.innerHTML = renderToString(<PersonaWizard userId={USER} />)

    expect(within(container).getByLabelText('Main draw')).toBeDisabled()
    expect(within(container).getByRole('button', { name: 'Next' })).toBeDisabled()
    container.remove()

    render(<PersonaWizard userId={USER} />)

    expect(screen.getByLabelText('Main draw')).toBeEnabled()
    expect(next()).toBeEnabled()
  })

  it('shows another account in the same tab nothing', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<PersonaWizard userId={USER} />)
    await completeIdentity(user)

    reload(unmount, 'user-2')

    expect(screen.getByText('Chapter 1 of 3')).toBeInTheDocument()
    expect(screen.getByLabelText('Main draw')).toHaveValue('')
  })

  it('writes nothing for an untouched form', () => {
    render(<PersonaWizard userId={USER} />)

    expect(sessionStorage).toHaveLength(0)
  })

  it('keeps a restored answer that was then erased erased', async () => {
    writeDraft(USER, { chapterIndex: 0, state: { ...INITIAL_STATE, mainDraw: 'x' } })
    const user = userEvent.setup()
    const { unmount } = render(<PersonaWizard userId={USER} />)
    expect(screen.getByLabelText('Main draw')).toHaveValue('x')
    await user.clear(screen.getByLabelText('Main draw'))

    reload(unmount)

    expect(screen.getByLabelText('Main draw')).toHaveValue('')
  })

  it('ignores a draft it cannot read', () => {
    sessionStorage.setItem(`creator-coach:persona-draft:${USER}`, '{"chapterIndex":9}')

    render(<PersonaWizard userId={USER} />)

    expect(screen.getByText('Chapter 1 of 3')).toBeInTheDocument()
  })

  it('works when storage refuses every call', async () => {
    vi.stubGlobal('sessionStorage', { getItem: refuse, setItem: refuse, removeItem: refuse })
    const user = userEvent.setup()
    render(<PersonaWizard userId={USER} />)
    await completeIdentity(user)
    await completeVoice(user)
    await completeRhythm(user)
    await user.click(save())

    expect(replace).toHaveBeenCalledWith('/')
  })

  it('drops the draft once the save succeeds, and not before', async () => {
    let finish: () => void = () => undefined
    savePersonaProfileMock.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve(SAVED)
      }),
    )
    const user = userEvent.setup()
    render(<PersonaWizard userId={USER} />)
    await completeIdentity(user)
    await completeVoice(user)
    await completeRhythm(user)
    await user.click(save())
    expect(sessionStorage).toHaveLength(1)

    await act(async () => finish())

    expect(sessionStorage).toHaveLength(0)
  })

  it('says so and keeps the draft when another account is signed in now', async () => {
    savePersonaProfileMock.mockResolvedValueOnce({ ok: false, message: 'A different account' })
    const user = userEvent.setup()
    render(<PersonaWizard userId={USER} />)
    await completeIdentity(user)
    await completeVoice(user)
    await completeRhythm(user)
    await user.click(save())

    expect(toastError).toHaveBeenCalledExactlyOnceWith('A different account')
    expect(toastSuccess).not.toHaveBeenCalled()
    expect(replace).not.toHaveBeenCalled()
    expect(save()).toHaveAttribute('aria-disabled', 'false')
    expect(sessionStorage).toHaveLength(1)
  })

  it('keeps the draft when the save fails', async () => {
    savePersonaProfileMock.mockRejectedValueOnce(new Error('save failed'))
    const user = userEvent.setup()
    const { unmount } = render(<PersonaWizard userId={USER} />)
    await completeIdentity(user)
    await completeVoice(user)
    await completeRhythm(user)
    await user.click(save())
    expect(toastError).toHaveBeenCalled()

    reload(unmount)

    expect(screen.getByText('Chapter 3 of 3')).toBeInTheDocument()
    expect(screen.getByLabelText('Handle')).toHaveValue(' @mentor ')
  })
})
