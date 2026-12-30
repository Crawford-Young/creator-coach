import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { CollabFrame } from '@/components/collab/collab-frame'
import { CollabSkeleton } from '@/components/collab/collab-skeleton'
import { CollabView, type CollabViewProps } from '@/components/collab/collab-view'
import { collabPick, LOADED_AT, readyCollab } from '../../../fixtures/collab'

const refresh = vi.hoisted(() => vi.fn())
vi.mock('@/lib/reachable', () => ({ isServerReachable: async () => true }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

const PLAIN_NOVA =
  'Hi Nova! We both stream Hades II, and I think our communities would get along. Would you be up for a collab sometime?'

let user: UserEvent

// The sentences are read with use(), so every render settles inside act().
async function renderView(overrides: Partial<CollabViewProps> = {}): Promise<void> {
  const props: CollabViewProps = {
    finder: readyCollab(),
    sentences: Promise.resolve({}),
    intros: Promise.resolve({}),
    loadedAt: LOADED_AT,
    ...overrides,
  }
  await act(async () => render(<CollabView {...props} />))
}

function row(name: string): HTMLElement {
  const item = screen.getByRole('link', { name: new RegExp(`^${name}`) }).closest('li')
  if (!item) throw new Error(`No row for ${name}`)
  return item
}

async function copyIntro(name = 'Nova'): Promise<void> {
  await user.click(screen.getByRole('button', { name: `Copy intro for ${name}` }))
}

beforeEach(() => {
  refresh.mockReset()
  user = userEvent.setup()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('CollabView: a pick', () => {
  it('shows when you overlap, how big they are and what you share', async () => {
    await renderView({ sentences: Promise.resolve({ '501': 'Your regulars like roguelikes.' }) })
    const nova = row('Nova')
    expect(nova).toHaveTextContent('Both live Tue 7–10 pm, Thu 8–11 pm')
    expect(nova).toHaveTextContent('48 viewers on average')
    expect(nova).toHaveTextContent('Seen 6 times')
    expect(nova).toHaveTextContent('Both stream Hades II')
    expect(nova).toHaveTextContent('Your regulars like roguelikes.')
    expect(nova).toHaveTextContent('Plus: Similar size to you')
    expect(nova).toHaveTextContent('You follow them')
    expect(within(nova).getByRole('link')).toHaveAttribute(
      'href',
      'https://www.twitch.tv/nova_plays',
    )
  })

  it('leaves out what is not known, and falls back to the login', async () => {
    await renderView()
    const pixel = row('pixel')
    expect(pixel).toHaveTextContent('1 viewer on average')
    expect(pixel).toHaveTextContent('Seen 1 time')
    expect(pixel).not.toHaveTextContent('Both stream')
    expect(pixel).not.toHaveTextContent('You follow them')
  })

  it.each([
    [{ status: 'none' }, 'No schedule posted'],
    [{ status: 'no_overlap' }, 'No shared hours in the week from tomorrow'],
    [{ status: 'unreadable' }, 'Their schedule could not be read'],
    [{ status: 'posted' }, 'They have a schedule on Twitch'],
  ] as const)('says %o as "%s"', async (schedule, text) => {
    await renderView({ finder: readyCollab({ picks: [collabPick({ schedule })] }) })
    expect(row('Nova')).toHaveTextContent(text)
  })

  it('says so when a channel was never seen live', async () => {
    const pick = collabPick({ averageViewers: null, sightings: 0 })
    await renderView({ finder: readyCollab({ picks: [pick] }) })
    expect(row('Nova')).toHaveTextContent('Not seen live yet')
  })
})

describe('CollabView: above the list', () => {
  it.each([
    [{ status: 'twitch' }, 'Your hours come from your Twitch schedule.'],
    [
      { status: 'persona', windows: ['Tue 7–10 pm', 'Fri 8–11 pm'] },
      'Your hours come from your profile: Tue 7–10 pm, Fri 8–11 pm.',
    ],
    [{ status: 'missing' }, 'Add a Twitch schedule to see overlap.'],
    [
      { status: 'unreadable' },
      'Your Twitch schedule could not be read, so overlap is not shown. Refresh to try again.',
    ],
    [
      { status: 'profile_unreadable' },
      'Your hours could not be read from your profile just now, so overlap is not shown. Refresh in a minute to try again.',
    ],
  ] as const)('says where your hours come from: %o', async (ownHours, text) => {
    await renderView({ finder: readyCollab({ ownHours }) })
    expect(screen.getByText(text)).toBeInTheDocument()
    expect(screen.getByText('Times are in Europe/London.')).toBeInTheDocument()
  })

  it.each([
    [{ status: 'twitch' }, 'Narnia', `We don't recognize your time zone "Narnia"`],
    [{ status: 'missing' }, 'Narnia', `We don't recognize your time zone "Narnia"`],
    // Nothing was left of it that could be shown.
    [{ status: 'missing' }, '', "We don't recognize your time zone"],
  ] as const)(
    'says when times are in UTC for want of a known zone: %o, "%s"',
    async (ownHours, unknownTimeZone, text) => {
      await renderView({ finder: readyCollab({ ownHours, unknownTimeZone, timeZone: 'UTC' }) })
      expect(screen.getByText(`${text}, so times are in UTC.`)).toBeInTheDocument()
      expect(screen.queryByText(/^Times are in/)).toBeNull()
    },
  )

  it('says when it is still learning, and only then', async () => {
    await renderView({ finder: readyCollab({ isLearning: true }) })
    expect(screen.getByText(/^Still learning/)).toHaveTextContent('only channels you follow')
  })

  it('says it is still learning when there is nothing to list yet, too', async () => {
    await renderView({ finder: readyCollab({ picks: [], poolSize: 0, isLearning: true }) })
    expect(screen.getByText(/^Still learning/)).toHaveTextContent('only channels you follow')
    expect(screen.getByText(/^No channels to suggest yet/)).toBeInTheDocument()
  })

  it('does not assume an empty list means you follow nobody', async () => {
    await renderView({ finder: readyCollab({ picks: [], poolSize: 0 }) })
    expect(
      screen.getByText(
        "No channels to suggest yet. Channels you follow on Twitch show up here after a refresh, unless you set them to Don't suggest.",
      ),
    ).toBeInTheDocument()
  })

  it('does not blame Twitch when your saved data could not be read', async () => {
    await renderView({ finder: { status: 'unavailable', cause: 'saved_data' } })
    expect(
      screen.getByText('Could not load your saved data for this page. Refresh to try again.'),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Twitch/)).toBeNull()
  })

  it('says how many channels the list was cut from', async () => {
    await renderView({ finder: readyCollab({ poolSize: 1240 }) })
    expect(screen.getByText('Showing the best 2 of 1,240 channels.')).toBeInTheDocument()
    expect(screen.queryByText(/^Still learning/)).toBeNull()
  })

  it.each([
    [readyCollab({ picks: [], poolSize: 0 }), /^No channels to suggest yet/],
    [{ status: 'unavailable' } as const, /^Could not load channels from Twitch/],
  ])('explains an empty page', async (finder, text) => {
    await renderView({ finder })
    expect(screen.getByText(text)).toBeInTheDocument()
    expect(screen.queryByRole('list')).toBeNull()
  })
})

describe('CollabView: a refused sign-in', () => {
  it('offers the same new sign-in as the raid tab, under the one page heading', async () => {
    const view = (
      <CollabFrame>
        <CollabView
          finder={{ status: 'reauth' }}
          sentences={Promise.resolve({})}
          intros={Promise.resolve({})}
          loadedAt={LOADED_AT}
        />
      </CollabFrame>
    )
    await act(async () => render(view))
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
      'Your Twitch sign-in expired',
    )
    expect(screen.getByRole('button', { name: 'Continue with Twitch' })).toBeInTheDocument()
    expect(screen.queryByText(/^Could not load/)).toBeNull()
  })
})

describe('Copy intro', () => {
  it('copies the draft in your voice, and says and shows what was copied', async () => {
    await renderView({ intros: Promise.resolve({ '501': 'Hey Nova, squad night?' }) })
    await copyIntro()

    expect(await navigator.clipboard.readText()).toBe('Hey Nova, squad night?')
    expect(within(row('Nova')).getByRole('status')).toHaveTextContent(
      'Intro copied. Paste it into a message to Nova.',
    )
    expect(screen.getByRole('textbox', { name: 'Intro for Nova' })).toHaveValue(
      'Hey Nova, squad night?',
    )
    expect(within(row('pixel')).getByRole('status')).toBeEmptyDOMElement()
  })

  it('empties the message first, so the same one is announced again', async () => {
    await renderView()
    await copyIntro()
    const status = within(row('Nova')).getByRole('status')
    expect(status).toHaveTextContent(/^Intro copied\./)

    let finish: () => void = () => undefined
    vi.spyOn(navigator.clipboard, 'writeText').mockReturnValue(
      new Promise((resolve) => (finish = resolve)),
    )
    await copyIntro()
    expect(status).toBeEmptyDOMElement()
    await act(async () => finish())
    expect(status).toHaveTextContent(/^Intro copied\./)
  })

  it('copies a plain intro when there is no draft', async () => {
    await renderView()
    await copyIntro()
    expect(await navigator.clipboard.readText()).toBe(PLAIN_NOVA)
    expect(within(row('Nova')).getByRole('status')).toHaveTextContent(/^Intro copied\./)
  })

  it('works before the draft is ready, and says a better one is coming', async () => {
    let finish: (intros: Record<string, string>) => void = () => undefined
    const intros = new Promise<Record<string, string>>((resolve) => (finish = resolve))
    await renderView({ intros })
    await copyIntro()
    expect(await navigator.clipboard.readText()).toBe(PLAIN_NOVA)
    expect(within(row('Nova')).getByRole('status')).toHaveTextContent(
      'Plain intro copied. One in your own voice is still being written.',
    )

    await act(async () => finish({ '501': 'Hey Nova!' }))
    // What was copied stays on screen until the next click.
    expect(screen.getByRole('textbox')).toHaveValue(PLAIN_NOVA)
    await copyIntro()
    expect(await navigator.clipboard.readText()).toBe('Hey Nova!')
  })

  it('stops waiting when the drafts never arrive', async () => {
    const intros = Promise.reject(new Error('connection closed'))
    // Unlike React's own, a native promise nobody reads yet fails the run.
    intros.catch(() => undefined)
    await renderView({ intros })
    await copyIntro()
    expect(within(row('Nova')).getByRole('status')).toHaveTextContent(/^Intro copied\./)
  })

  it('shows the text to copy by hand when the clipboard is refused', async () => {
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new DOMException('no'))
    await renderView()
    await copyIntro()

    expect(within(row('Nova')).getByRole('status')).toHaveTextContent(
      'Your browser did not allow copying. Select the text below and copy it.',
    )
    const box = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Intro for Nova' })
    expect(box).toHaveValue(PLAIN_NOVA)
    await user.click(box)
    expect(box.selectionEnd - box.selectionStart).toBe(PLAIN_NOVA.length)
  })
})

describe('CollabFrame', () => {
  it('keeps the heading, the tabs and Refresh up while the list loads', async () => {
    render(
      <CollabFrame>
        <CollabSkeleton />
      </CollabFrame>,
    )
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Raids & collabs')
    expect(screen.getByRole('link', { current: 'page' })).toHaveTextContent('Collab')
    expect(screen.getByRole('status')).toHaveTextContent('Loading channels')

    await user.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
  })
})
