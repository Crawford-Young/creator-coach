import { startTransition, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { RaidsView, type RaidsViewProps } from '@/components/raids/raids-view'
import {
  RAID_ERROR_MESSAGE,
  type RaidActionResult,
  type RaidStartResult,
} from '@/lib/raids/messages'
import {
  LOADED_AT,
  NOVA,
  offlineFinder,
  ORBIT,
  PIXEL,
  raidCandidate,
  readyFinder,
} from '../../../fixtures/raids'

const refresh = vi.hoisted(() => vi.fn())
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
const isServerReachable = vi.hoisted(() => vi.fn<() => Promise<boolean>>())
vi.mock('@/lib/reachable', () => ({ isServerReachable }))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

const OK: RaidActionResult = { ok: true }
const UNREACHABLE = 'Could not reach the server. Try again.'
const QUEUED = { ok: true, startedAt: LOADED_AT } as const
const UNKNOWN_RAID = "A raid is pending on Twitch. This page can't tell which channel it is for."
const UNSURE =
  'Something went wrong. The raid may already be queued. Check your channel on Twitch before you try again.'
const QUEUED_NOVA = 'Raid to Nova is queued. Twitch shows a 90-second countdown.'
const PENDING_WINDOW_MS = 120_000

const startRaid = vi.fn<RaidsViewProps['startRaid']>()
const cancelRaid = vi.fn<RaidsViewProps['cancelRaid']>()
const dontSuggest = vi.fn<RaidsViewProps['dontSuggest']>()
const suggestAgain = vi.fn<RaidsViewProps['suggestAgain']>()

function props(overrides: Partial<RaidsViewProps> = {}): RaidsViewProps {
  return {
    finder: readyFinder(),
    sentences: Promise.resolve({}),
    loadedAt: LOADED_AT,
    startRaid,
    cancelRaid,
    dontSuggest,
    suggestAgain,
    ...overrides,
  }
}

interface Rendered {
  readonly container: HTMLElement
  readonly update: (overrides: Partial<RaidsViewProps>) => Promise<void>
}

// The sentences are read with use(), so every render settles inside act().
async function renderView(overrides: Partial<RaidsViewProps> = {}): Promise<Rendered> {
  const { container, rerender } = await act(async () => render(<RaidsView {...props(overrides)} />))
  return {
    container,
    update: async (next) => {
      await act(async () => rerender(<RaidsView {...props(next)} />))
    },
  }
}

function deferred<T>(): {
  readonly promise: Promise<T>
  readonly resolve: (value: T) => void
  readonly reject: (error: Error) => void
} {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

const button = (name: string): HTMLElement => screen.getByRole('button', { name })
const row = (name: string): HTMLElement => {
  const item = screen.getByRole('link', { name: new RegExp(`^${name}`) }).closest('li')
  if (!item) throw new Error(`No row for ${name}`)
  return item
}
const rowNames = (): string[] =>
  screen.queryAllByRole('listitem').map((item) => within(item).getByRole('link').textContent ?? '')

async function confirmRaid(name: string): Promise<void> {
  await userEvent.click(button(`Raid ${name}`))
  await userEvent.click(await screen.findByRole('button', { name: 'Queue raid' }))
}

beforeEach(() => {
  vi.mocked(toast.error).mockReset()
  refresh.mockReset()
  isServerReachable.mockReset().mockResolvedValue(true)
  startRaid.mockReset().mockResolvedValue(QUEUED)
  cancelRaid.mockReset().mockResolvedValue(OK)
  dontSuggest.mockReset().mockResolvedValue(OK)
  suggestAgain.mockReset().mockResolvedValue(OK)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('RaidsView rows', () => {
  it('lists the channels in the order they were ranked', async () => {
    await renderView()

    expect(rowNames().map((name) => name.replace(/ \(.*/, ''))).toEqual(['Nova', 'Orbit', 'Pixel'])
  })

  it('shows what each channel is doing and how it compares to you', async () => {
    await renderView()
    const nova = within(row('Nova'))

    expect(nova.getByText('Hades II')).toBeInTheDocument()
    expect(nova.getByText('First clear or bust')).toBeInTheDocument()
    expect(nova.getByText('1,204 viewers')).toBeInTheDocument()
    expect(nova.getByText('3 h 12 min live')).toBeInTheDocument()
    expect(nova.getByText('1.2x your size')).toBeInTheDocument()
  })

  it('opens the channel on Twitch in a new tab', async () => {
    await renderView()

    const link = screen.getByRole('link', { name: 'Nova (opens in a new tab)' })
    expect(link).toHaveAttribute('href', 'https://www.twitch.tv/nova_plays')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('falls back to the login when a channel has no display name', async () => {
    await renderView({ finder: readyFinder({ candidates: [raidCandidate({ displayName: '' })] }) })

    expect(button('Raid nova_plays')).toBeInTheDocument()
  })

  it('renders an untrusted title as text', async () => {
    const title = '<img src=x onerror=alert(1)>'
    const { container } = await renderView({
      finder: readyFinder({ candidates: [raidCandidate({ title })] }),
    })

    expect(screen.getByText(title)).toBeInTheDocument()
    expect(container.querySelector('img')).toBeNull()
  })

  it('leaves out a title and a category that are not set', async () => {
    await renderView({
      finder: readyFinder({ candidates: [raidCandidate({ title: '', categoryName: '' })] }),
    })

    const texts = [...row('Nova').querySelectorAll('p, span')].map((element) => element.textContent)
    expect(texts).not.toContain('')
  })

  it('names the direction of each reason, not only its color', async () => {
    await renderView()

    expect(row('Nova')).toHaveTextContent('Plus: Same category')
    expect(row('Orbit')).toHaveTextContent('Minus: Live for 7 h, may end soon')
    expect(within(row('Pixel')).getByText('Live for 12 min').parentElement).toHaveTextContent(
      /^Live for 12 min$/,
    )
  })

  it('shows content labels, and says so only when they could not be read', async () => {
    await renderView()

    expect(within(row('Orbit')).getByText('Mature game')).toBeInTheDocument()
    expect(within(row('Orbit')).getByText('Drugs intoxication')).toBeInTheDocument()
    expect(within(row('Pixel')).getByText('Labels unknown')).toBeInTheDocument()
    expect(within(row('Nova')).queryByText('Labels unknown')).toBeNull()
  })

  it('says how many channels are shown when the list was cut', async () => {
    await renderView({ finder: readyFinder({ poolSize: 1240 }) })

    expect(screen.getByText('Showing 3 of 1,240 live channels.')).toBeInTheDocument()
  })

  it('does not count the channels when all of them are shown', async () => {
    await renderView()

    expect(screen.queryByText(/^Showing/)).toBeNull()
  })
})

describe('RaidsView fit sentences', () => {
  const SIX = Array.from({ length: 6 }, (_, index) =>
    raidCandidate({
      broadcasterId: `60${index}`,
      streamId: `960${index}`,
      displayName: `Channel ${index}`,
    }),
  )

  it('shows the list at once, with a placeholder line on the top five', async () => {
    await renderView({
      finder: readyFinder({ candidates: SIX }),
      sentences: new Promise(() => {}),
    })

    expect(screen.getAllByTestId('fit-pending')).toHaveLength(5)
    expect(within(row('Channel 5')).queryByTestId('fit-pending')).toBeNull()
  })

  it('shows each sentence as text and no line where one is missing', async () => {
    const pending = deferred<Record<string, string>>()
    await renderView({ sentences: pending.promise })

    await act(async () => pending.resolve({ '9501': 'Your crowd likes <b>roguelikes</b>.' }))

    expect(within(row('Nova')).getByText('Your crowd likes <b>roguelikes</b>.')).toBeInTheDocument()
    expect(screen.queryAllByTestId('fit-pending')).toHaveLength(0)
    expect(screen.getAllByTestId('fit-sentence')).toHaveLength(1)
  })

  it('keeps the list when the sentences never arrive', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const pending = deferred<Record<string, string>>()
    await renderView({ sentences: pending.promise })

    await act(async () => pending.reject(new Error('Connection closed.')))

    expect(rowNames()).toHaveLength(3)
    expect(screen.queryAllByTestId('fit-pending')).toHaveLength(0)
    expect(screen.queryByText(/connection closed/i)).toBeNull()
    logged.mockRestore()
  })

  // router.refresh() arrives as a transition, and a transition waits for any
  // boundary that is already on screen.
  it('shows a refreshed list before its sentences are ready', async () => {
    let showNext = (): void => {}
    function Harness(): React.JSX.Element {
      const [current, setCurrent] = useState(props({ sentences: Promise.resolve({ '9501': 'A' }) }))
      showNext = () =>
        setCurrent(
          props({
            finder: readyFinder({ candidates: [NOVA] }),
            loadedAt: '2026-12-20T20:05:00.000Z',
            sentences: new Promise(() => {}),
          }),
        )
      return <RaidsView {...current} />
    }
    await act(async () => render(<Harness />))
    expect(rowNames()).toHaveLength(3)

    await act(async () => startTransition(showNext))

    expect(rowNames()).toHaveLength(1)
    expect(screen.getAllByTestId('fit-pending')).toHaveLength(1)
  })
})

describe('RaidsView states', () => {
  it('says how many viewers you have while live', async () => {
    await renderView()

    expect(screen.getByRole('status')).toHaveTextContent("You're live with 970 viewers.")
  })

  it('offline, lists who is live but blocks every raid and says why', async () => {
    await renderView({ finder: offlineFinder() })

    expect(screen.getByRole('status')).toHaveTextContent('Go live to raid.')
    expect(rowNames()).toHaveLength(2)
    expect(screen.queryByText(/your size/)).toBeNull()
    for (const name of ['Nova', 'Orbit']) {
      expect(button(`Raid ${name}`)).toHaveAttribute('aria-disabled', 'true')
      expect(button(`Raid ${name}`)).toHaveAccessibleDescription(/Go live to raid\./)
    }

    await userEvent.click(button('Raid Nova'))
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('says when only followed channels could be listed', async () => {
    await renderView({ finder: readyFinder({ isPartial: true }) })

    expect(
      screen.getByText('Your category could not be read. Only channels you follow are listed.'),
    ).toBeInTheDocument()
  })

  it.each([
    ['offline', offlineFinder({ candidates: [] }), 'None of the channels you follow are live.'],
    ['live', readyFinder({ candidates: [] }), 'No live channels match right now.'],
    [
      'live without a category read',
      readyFinder({ candidates: [], isPartial: true }),
      'None of the channels you follow are live.',
    ],
  ])('says the list is empty while %s', async (_case, finder, message) => {
    await renderView({ finder })

    expect(screen.getByText(message)).toBeInTheDocument()
    expect(screen.queryByRole('list')).toBeNull()
  })

  it('does not blame Twitch when your saved data could not be read', async () => {
    await renderView({ finder: { status: 'unavailable', cause: 'saved_data' } })

    expect(screen.getByRole('status')).toHaveTextContent(
      'Could not load your saved data for this page. Refresh to try again.',
    )
    expect(screen.getByRole('status')).not.toHaveTextContent('Twitch')
    expect(button('Refresh')).toBeInTheDocument()
  })

  it('says Twitch could not be read, and offers a refresh', async () => {
    await renderView({ finder: { status: 'unavailable' } })

    expect(screen.getByRole('status')).toHaveTextContent('Twitch could not be read. Try a refresh.')
    expect(button('Refresh')).toBeInTheDocument()
    expect(screen.queryByRole('list')).toBeNull()
    expect(screen.queryByText(/channels/)).toBeNull()
  })
})

describe('RaidsView refresh', () => {
  it('asks the server for the page again and clears the last message', async () => {
    startRaid.mockResolvedValue({ ok: false, code: 'rate_limited' })
    await renderView()
    await confirmRaid('Nova')
    expect(await screen.findByText(RAID_ERROR_MESSAGE.rate_limited)).toBeInTheDocument()

    await userEvent.click(button('Refresh'))

    expect(refresh).toHaveBeenCalledOnce()
    expect(screen.queryByText(RAID_ERROR_MESSAGE.rate_limited)).toBeNull()
  })

  it('shows that it is refreshing and ignores a second click', async () => {
    // Next applies the new page in a transition of its own, inside ours.
    const page = deferred<undefined>()
    refresh.mockImplementation(() => startTransition(() => page.promise))
    await renderView()

    await userEvent.click(button('Refresh'))
    const pendingButton = await screen.findByRole('button', { name: 'Refreshing' })
    expect(pendingButton).toHaveAttribute('aria-disabled', 'true')
    expect(pendingButton).toHaveFocus()
    await userEvent.click(pendingButton)
    expect(refresh).toHaveBeenCalledOnce()

    await act(async () => page.resolve(undefined))
    expect(button('Refresh')).toHaveAttribute('aria-disabled', 'false')
  })
})

describe('RaidsView raids', () => {
  it('asks first, naming the channel and its viewers', async () => {
    await renderView()

    await userEvent.click(button('Raid Nova'))

    const dialog = await screen.findByRole('alertdialog', { name: 'Raid Nova?' })
    expect(dialog).toHaveAccessibleDescription(/^Nova has 1,204 viewers\./)
    expect(startRaid).not.toHaveBeenCalled()
  })

  it('sends nothing when you go back, and returns focus to the row', async () => {
    await renderView()
    await userEvent.click(button('Raid Nova'))

    await userEvent.click(await screen.findByRole('button', { name: 'Go back' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(startRaid).not.toHaveBeenCalled()
    expect(button('Raid Nova')).toHaveFocus()
  })

  it('says the raid is queued, never that it happened, and blocks the others', async () => {
    const answer = deferred<RaidStartResult>()
    startRaid.mockReturnValue(answer.promise)
    await renderView()

    await confirmRaid('Nova')

    expect(startRaid).toHaveBeenCalledExactlyOnceWith({ broadcasterId: '501' })
    expect(screen.getByRole('status')).toHaveTextContent('Asking Twitch to raid Nova.')
    expect(button('Raid Orbit')).toHaveAttribute('aria-disabled', 'true')
    expect(screen.queryByRole('button', { name: 'Cancel raid' })).toBeNull()

    await act(async () => answer.resolve(QUEUED))

    expect(screen.getByRole('status')).toHaveTextContent(QUEUED_NOVA)
    expect(screen.queryByText(/raided/i)).toBeNull()
    for (const name of ['Nova', 'Orbit', 'Pixel']) {
      expect(button(`Raid ${name}`)).toHaveAttribute('aria-disabled', 'true')
      expect(button(`Raid ${name}`)).toHaveAccessibleDescription(QUEUED_NOVA)
    }
    expect(button('Cancel raid')).toBeInTheDocument()
  })

  it.each(['rate_limited', 'read_limited', 'not_sent', 'refused', 'target_offline'] as const)(
    'shows the message for %s and lets you raid again',
    async (code) => {
      startRaid.mockResolvedValue({ ok: false, code })
      await renderView()

      await confirmRaid('Nova')

      expect(
        await within(screen.getByRole('status')).findByText(RAID_ERROR_MESSAGE[code]),
      ).toBeVisible()
      expect(button('Raid Nova')).toHaveAttribute('aria-disabled', 'false')
      expect(refresh).not.toHaveBeenCalled()
    },
  )

  // Each of these means the page on screen no longer matches the account: a
  // refresh brings the sign-in prompt or the offline list. For already_raiding it
  // may bring nothing, so that Cancel button does not depend on it (see below).
  it.each(['reauth', 'missing_scopes', 'no_twitch', 'offline', 'already_raiding'] as const)(
    'refreshes after %s, which means the page is out of date',
    async (code) => {
      startRaid.mockResolvedValue({ ok: false, code })
      await renderView()

      await confirmRaid('Nova')

      expect(await screen.findByText(RAID_ERROR_MESSAGE[code])).toBeInTheDocument()
      expect(refresh).toHaveBeenCalledOnce()
    },
  )

  it.each([
    ['fails', async () => ({ ok: false, code: 'failed' }) as const],
    ['is lost', async () => Promise.reject(new Error('No session'))],
  ])('says the raid may be queued, and refreshes, when the start %s', async (_label, answer) => {
    startRaid.mockImplementation(answer)
    await renderView()

    await confirmRaid('Nova')

    expect(await screen.findByText(UNSURE)).toBeInTheDocument()
    expect(screen.queryByText(/no session/i)).toBeNull()
    expect(refresh).toHaveBeenCalledOnce()
    expect(button('Raid Nova')).toHaveAttribute('aria-disabled', 'false')
  })

  describe('after a start that may have been queued', () => {
    const STILL_UNSURE =
      'The raid you tried before may still be queued, so check your channel on Twitch first.'

    async function raidAfterUnsure(
      second: Awaited<ReturnType<RaidsViewProps['startRaid']>>,
      waitMs = 0,
    ): Promise<void> {
      startRaid.mockResolvedValueOnce({ ok: false, code: 'failed' }).mockResolvedValueOnce(second)
      await renderView()
      await confirmRaid('Nova')
      await screen.findByText(UNSURE)
      const now = Date.now()
      const clock = vi.spyOn(Date, 'now').mockReturnValue(now + waitMs)
      await confirmRaid('Orbit')
      clock.mockRestore()
    }

    it.each(['not_sent', 'read_limited', 'target_offline'] as const)(
      'keeps the warning when the next start ends in %s',
      async (code) => {
        await raidAfterUnsure({ ok: false, code })

        expect(await screen.findByText(`${RAID_ERROR_MESSAGE[code]} ${STILL_UNSURE}`)).toBeVisible()
      },
    )

    it('drops the warning once the raid window has passed', async () => {
      await raidAfterUnsure({ ok: false, code: 'not_sent' }, PENDING_WINDOW_MS)

      expect(await screen.findByText(RAID_ERROR_MESSAGE.not_sent)).toBeVisible()
    })

    it.each([
      ['the raid is canceled', OK],
      ['Twitch has no raid to cancel', { ok: false, code: 'no_pending_raid' }],
    ] as const)('drops the warning when %s', async (_label, answer) => {
      startRaid
        .mockResolvedValueOnce({ ok: false, code: 'failed' })
        .mockResolvedValueOnce({ ok: false, code: 'not_sent' })
      cancelRaid.mockResolvedValueOnce(answer)
      const { update } = await renderView()
      await confirmRaid('Nova')
      const pendingRaid = { toBroadcasterId: '501', toLogin: 'nova_plays', startedAt: LOADED_AT }
      await update({ finder: readyFinder({ pendingRaid }) })
      await userEvent.click(button('Cancel raid'))
      await waitFor(() => expect(button('Raid Orbit')).toHaveAttribute('aria-disabled', 'false'))
      await confirmRaid('Orbit')

      expect(await screen.findByText(RAID_ERROR_MESSAGE.not_sent)).toBeVisible()
    })

    it.each([
      ['Twitch says which raid it has', { ok: false, code: 'already_raiding' }],
      ['the next raid is queued', QUEUED],
    ] as const)('drops the warning when %s', async (_label, second) => {
      await raidAfterUnsure(second)
      await userEvent.click(await screen.findByRole('button', { name: 'Cancel raid' }))
      startRaid.mockResolvedValueOnce({ ok: false, code: 'not_sent' })
      await waitFor(() => expect(button('Raid Nova')).toHaveAttribute('aria-disabled', 'false'))
      await confirmRaid('Nova')

      expect(await screen.findByText(RAID_ERROR_MESSAGE.not_sent)).toBeVisible()
    })
  })

  it('sends one request for a double click', async () => {
    startRaid.mockReturnValue(new Promise(() => undefined))
    await renderView()
    await userEvent.click(button('Raid Nova'))
    const confirm = await screen.findByRole('button', { name: 'Queue raid' })
    await act(async () => {
      confirm.click()
      confirm.click()
    })
    expect(startRaid).toHaveBeenCalledOnce()
  })

  it('offers the sign-in on the page when Twitch refuses the sign-in', async () => {
    startRaid.mockResolvedValue({ ok: false, code: 'reauth' })
    await renderView()
    expect(screen.queryByRole('button', { name: 'Continue with Twitch' })).toBeNull()
    await confirmRaid('Nova')
    expect(await screen.findByRole('button', { name: 'Continue with Twitch' })).toBeVisible()
  })

  describe('when Twitch already has a raid this page does not know', () => {
    beforeEach(() => startRaid.mockResolvedValue({ ok: false, code: 'already_raiding' }))

    it('offers a Cancel that works, and blocks the list until then', async () => {
      const { update } = await renderView()
      await confirmRaid('Nova')
      expect(await screen.findByText(UNKNOWN_RAID)).toBeInTheDocument()
      await update({ finder: readyFinder({ pendingRaid: null }) })
      expect(button('Raid Nova')).toHaveAttribute('aria-disabled', 'true')

      await userEvent.click(button('Cancel raid'))

      expect(cancelRaid).toHaveBeenCalledOnce()
      expect(await screen.findByText('Raid canceled.')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Cancel raid' })).toBeNull()
      expect(button('Raid Nova')).toHaveAttribute('aria-disabled', 'false')
    })

    it('drops it once the raid window has passed', async () => {
      await renderView()
      await userEvent.click(button('Raid Nova'))
      const confirm = await screen.findByRole('button', { name: 'Queue raid' })
      vi.useFakeTimers()
      await act(async () => confirm.click())
      expect(button('Cancel raid')).toBeVisible()
      await act(async () => vi.advanceTimersByTime(PENDING_WINDOW_MS))
      expect(screen.queryByRole('button', { name: 'Cancel raid' })).toBeNull()
    })
  })

  it('clears an old message when you try again', async () => {
    startRaid.mockResolvedValueOnce({ ok: false, code: 'target_offline' })
    await renderView()
    await confirmRaid('Nova')
    await screen.findByText(RAID_ERROR_MESSAGE.target_offline)

    await confirmRaid('Orbit')

    expect(screen.getByRole('status')).toHaveTextContent(/^Raid to Orbit is queued\./)
    expect(screen.queryByText(RAID_ERROR_MESSAGE.target_offline)).toBeNull()
  })
})

describe('RaidsView pending raid', () => {
  const pendingRaid = {
    toBroadcasterId: '501',
    toLogin: 'nova_plays',
    startedAt: '2026-12-20T19:59:30.000Z',
  }

  it('shows the same line after a reload', async () => {
    vi.setSystemTime(LOADED_AT)
    await renderView({ finder: readyFinder({ pendingRaid }) })

    expect(screen.getByRole('status')).toHaveTextContent(QUEUED_NOVA)
    expect(button('Raid Orbit')).toHaveAttribute('aria-disabled', 'true')
  })

  it('uses the login for a channel that is no longer listed', async () => {
    vi.setSystemTime(LOADED_AT)
    await renderView({ finder: readyFinder({ candidates: [ORBIT], pendingRaid }) })

    expect(screen.getByRole('status')).toHaveTextContent('Raid to nova_plays is queued.')
  })

  it('drops the line once the raid window has passed', async () => {
    vi.useFakeTimers({ now: Date.parse(LOADED_AT) })
    await renderView({ finder: readyFinder({ pendingRaid }) })
    button('Cancel raid').focus()

    await act(async () => vi.advanceTimersByTime(PENDING_WINDOW_MS - 31_000))
    expect(screen.getByRole('status')).toHaveTextContent(QUEUED_NOVA)

    await act(async () => vi.advanceTimersByTime(1_000))
    expect(screen.queryByText(QUEUED_NOVA)).toBeNull()
    expect(button('Raid Orbit')).toHaveAttribute('aria-disabled', 'false')
    expect(button('Refresh')).toHaveFocus()
  })

  it('leaves focus alone when the line expires while you are elsewhere', async () => {
    vi.useFakeTimers({ now: Date.parse(LOADED_AT) })
    await renderView({ finder: readyFinder({ pendingRaid }) })
    button("Don't suggest Orbit").focus()

    await act(async () => vi.advanceTimersByTime(PENDING_WINDOW_MS))

    expect(button("Don't suggest Orbit")).toHaveFocus()
  })

  it('expires a raid queued on this page too, even after a refresh repeats it', async () => {
    vi.useFakeTimers({ now: Date.parse(LOADED_AT) })
    const { update } = await renderView()
    fireEvent.click(button('Raid Nova'))
    await act(async () => fireEvent.click(button('Queue raid')))
    expect(screen.getByRole('status')).toHaveTextContent(QUEUED_NOVA)

    await update({
      finder: readyFinder({ pendingRaid: { ...pendingRaid, startedAt: LOADED_AT } }),
      loadedAt: '2026-12-20T20:00:20.000Z',
    })
    expect(screen.getAllByText(QUEUED_NOVA)).toHaveLength(1)

    await act(async () => vi.advanceTimersByTime(PENDING_WINDOW_MS))
    expect(screen.queryByText(QUEUED_NOVA)).toBeNull()
  })

  it('keeps a queued raid cancelable when a refresh cannot read Twitch', async () => {
    const { update } = await renderView()
    await confirmRaid('Nova')

    await update({ finder: { status: 'unavailable' } })

    expect(screen.getByRole('status')).toHaveTextContent(QUEUED_NOVA)
    expect(button('Cancel raid')).toBeInTheDocument()
  })

  it('cancels once, however often it is clicked, and frees the list', async () => {
    const answer = deferred<RaidActionResult>()
    cancelRaid.mockReturnValue(answer.promise)
    await renderView()
    await confirmRaid('Nova')

    await userEvent.click(button('Cancel raid'))
    expect(button('Canceling')).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('status')).toHaveTextContent(
      'Asking Twitch to cancel the raid to Nova.',
    )
    await userEvent.click(button('Canceling'))
    expect(cancelRaid).toHaveBeenCalledOnce()

    await act(async () => answer.resolve(OK))

    expect(screen.getByRole('status')).toHaveTextContent('Raid to Nova canceled.')
    expect(screen.queryByRole('button', { name: 'Cancel raid' })).toBeNull()
    expect(button('Raid Orbit')).toHaveAttribute('aria-disabled', 'false')
    expect(button('Refresh')).toHaveFocus()
  })

  it('says it is canceling a raid it cannot name', async () => {
    startRaid.mockResolvedValue({ ok: false, code: 'already_raiding' })
    cancelRaid.mockReturnValue(new Promise(() => {}))
    await renderView()
    await confirmRaid('Nova')

    await userEvent.click(button('Cancel raid'))

    expect(screen.getByRole('status')).toHaveTextContent('Asking Twitch to cancel the raid.')
    expect(screen.getByRole('status')).not.toHaveTextContent(UNKNOWN_RAID)
  })

  it('stays canceled when an older page still lists the raid, until you raid them again', async () => {
    vi.setSystemTime(LOADED_AT)
    await renderView({ finder: readyFinder({ pendingRaid }) })

    await userEvent.click(button('Cancel raid'))
    expect(screen.queryByText(QUEUED_NOVA)).toBeNull()

    await confirmRaid('Nova')
    expect(screen.getByRole('status')).toHaveTextContent(QUEUED_NOVA)
  })

  it('keeps the raid and shows why when Twitch will not cancel it', async () => {
    cancelRaid.mockResolvedValue({ ok: false, code: 'rate_limited' })
    await renderView()
    await confirmRaid('Nova')

    await userEvent.click(button('Cancel raid'))

    expect(await screen.findByText(RAID_ERROR_MESSAGE.rate_limited)).toBeInTheDocument()
    expect(screen.getByText(QUEUED_NOVA)).toBeInTheDocument()
    expect(button('Cancel raid')).toHaveAttribute('aria-disabled', 'false')
  })

  it('keeps the raid when the cancel request itself fails', async () => {
    cancelRaid.mockRejectedValue(new Error('socket hang up'))
    await renderView()
    await confirmRaid('Nova')

    await userEvent.click(button('Cancel raid'))

    expect(await screen.findByText(UNREACHABLE)).toBeInTheDocument()
    expect(button('Cancel raid')).toBeInTheDocument()
  })

  it('drops the line when Twitch says there is nothing left to cancel', async () => {
    cancelRaid.mockResolvedValue({ ok: false, code: 'no_pending_raid' })
    await renderView()
    await confirmRaid('Nova')

    await userEvent.click(button('Cancel raid'))

    expect(await screen.findByText(RAID_ERROR_MESSAGE.no_pending_raid)).toBeInTheDocument()
    expect(screen.queryByText(QUEUED_NOVA)).toBeNull()
  })
})

describe('RaidsView with the server out of reach', () => {
  const NOT_REFRESHED =
    'Could not reach the server, so this page was not refreshed. Check your connection, then try again.'

  beforeEach(() => {
    isServerReachable.mockResolvedValue(false)
  })

  it('does not refresh, says why and keeps the list', async () => {
    await renderView()

    await userEvent.click(button('Refresh'))

    expect(await screen.findByText(NOT_REFRESHED)).toBeInTheDocument()
    expect(refresh).not.toHaveBeenCalled()
    expect(await screen.findByRole('button', { name: 'Refresh' })).toHaveAttribute(
      'aria-disabled',
      'false',
    )
    expect(button('Raid Nova')).toBeInTheDocument()
  })

  it('keeps the warning about an unanswered raid instead of refreshing', async () => {
    startRaid.mockRejectedValue(new Error('offline'))
    await renderView()

    await confirmRaid('Nova')

    expect(refresh).not.toHaveBeenCalled()
    expect(screen.getByRole('status')).toHaveTextContent(UNSURE)
    expect(screen.getByRole('status')).not.toHaveTextContent(NOT_REFRESHED)
  })

  it('keeps the warning about an unanswered raid when an earlier Refresh fails late', async () => {
    const reachable = deferred<boolean>()
    isServerReachable.mockReturnValue(reachable.promise)
    startRaid.mockRejectedValue(new Error('offline'))
    await renderView()
    await userEvent.click(button('Refresh'))
    await confirmRaid('Nova')
    expect(screen.getByRole('status')).toHaveTextContent(UNSURE)

    await act(async () => reachable.resolve(false))

    expect(screen.getByRole('status')).toHaveTextContent(UNSURE)
    expect(screen.getByRole('status')).not.toHaveTextContent(NOT_REFRESHED)
  })
})

describe("RaidsView don't suggest", () => {
  it('takes the row away at once and moves focus to the next one', async () => {
    dontSuggest.mockReturnValue(new Promise(() => {}))
    await renderView()

    await userEvent.click(button("Don't suggest Orbit"))

    expect(dontSuggest).toHaveBeenCalledExactlyOnceWith({ broadcasterId: '502' })
    expect(rowNames()).toHaveLength(2)
    expect(button("Don't suggest Pixel")).toHaveFocus()
  })

  it('moves focus to the row above when the last row goes', async () => {
    await renderView()

    await userEvent.click(button("Don't suggest Pixel"))

    expect(button("Don't suggest Orbit")).toHaveFocus()
    expect(screen.getByRole('status')).toHaveTextContent('Pixel will not be suggested again.')
  })

  it('says it is removing them until the server agrees', async () => {
    const answer = deferred<RaidActionResult>()
    dontSuggest.mockReturnValue(answer.promise)
    await renderView()

    await userEvent.click(button("Don't suggest Orbit"))

    expect(screen.getByRole('status')).toHaveTextContent('Removing Orbit from your suggestions…')
    expect(screen.queryByText(/will not be suggested again/)).toBeNull()

    await act(async () => answer.resolve(OK))

    expect(screen.getByRole('status')).toHaveTextContent('Orbit will not be suggested again.')
    expect(screen.queryByText(/^Removing/)).toBeNull()
  })

  it('does not talk over a newer message when the server agrees late', async () => {
    const answer = deferred<RaidActionResult>()
    dontSuggest.mockReturnValueOnce(answer.promise)
    startRaid.mockResolvedValue({ ok: false, code: 'target_offline' })
    await renderView()

    await userEvent.click(button("Don't suggest Orbit"))
    await confirmRaid('Nova')
    await act(async () => answer.resolve(OK))

    expect(screen.getByRole('status')).toHaveTextContent(RAID_ERROR_MESSAGE.target_offline)
    expect(screen.queryByText(/will not be suggested again/)).toBeNull()
  })

  it('moves focus to Refresh when no row is left, and says the list is used up', async () => {
    await renderView({ finder: readyFinder({ candidates: [NOVA], poolSize: 140 }) })

    await userEvent.click(button("Don't suggest Nova"))

    expect(button('Refresh')).toHaveFocus()
    expect(screen.getByText('No channels left on this list.')).toBeInTheDocument()
    expect(screen.queryByText(/^Showing/)).toBeNull()
  })

  it('keeps the count in step with the rows', async () => {
    await renderView({ finder: readyFinder({ poolSize: 140 }) })

    await userEvent.click(button("Don't suggest Nova"))

    expect(screen.getByText('Showing 2 of 139 live channels.')).toBeInTheDocument()
  })

  it.each([
    ['refused', RAID_ERROR_MESSAGE.failed, async () => ({ ok: false, code: 'failed' }) as const],
    ['lost', UNREACHABLE, async () => Promise.reject(new Error('offline'))],
  ])('puts the row back where it was when the request is %s', async (_case, reason, action) => {
    dontSuggest.mockImplementation(action)
    await renderView()

    await userEvent.click(button("Don't suggest Orbit"))

    expect(await screen.findByText(`Orbit is back on the list. ${reason}`)).toBeInTheDocument()
    expect(rowNames().map((name) => name.replace(/ \(.*/, ''))).toEqual(['Nova', 'Orbit', 'Pixel'])
  })

  it('offers the way back in, and no refresh, when the session has ended', async () => {
    dontSuggest.mockResolvedValue({ ok: false, code: 'signed_out' })
    await renderView()

    await userEvent.click(button("Don't suggest Orbit"))

    expect(screen.getByRole('status')).toHaveTextContent(
      `Orbit is back on the list. ${RAID_ERROR_MESSAGE.signed_out}`,
    )
    expect(button('Continue with Twitch')).toBeInTheDocument()
    expect(refresh).not.toHaveBeenCalled()
  })

  it('keeps the sentences on the ranked top five when a row above goes', async () => {
    const candidates = Array.from({ length: 6 }, (_, index) =>
      raidCandidate({
        broadcasterId: `60${index}`,
        streamId: `960${index}`,
        displayName: `Channel ${index}`,
      }),
    )
    await renderView({ finder: readyFinder({ candidates }), sentences: new Promise(() => {}) })

    await userEvent.click(button("Don't suggest Channel 0"))

    expect(screen.getAllByTestId('fit-pending')).toHaveLength(4)
  })

  it('leaves the other rows alone', async () => {
    await renderView({ finder: readyFinder({ candidates: [NOVA, ORBIT, PIXEL] }) })

    await userEvent.click(button("Don't suggest Nova"))
    await userEvent.click(button("Don't suggest Orbit"))

    expect(rowNames().map((name) => name.replace(/ \(.*/, ''))).toEqual(['Pixel'])
  })
})

describe('RaidsView undo', () => {
  const UNDO_ORBIT = 'Undo: suggest Orbit again'
  const ALL = ['Nova', 'Orbit', 'Pixel']
  const names = (): string[] => rowNames().map((name) => name.replace(/ \(.*/, ''))
  const status = (): HTMLElement => screen.getByRole('status')
  const noUndo = (): void => expect(screen.queryByRole('button', { name: /^Undo/ })).toBeNull()

  async function hideOrbit(overrides: Partial<RaidsViewProps> = {}): Promise<Rendered> {
    const rendered = await renderView(overrides)
    await userEvent.click(button("Don't suggest Orbit"))
    return rendered
  }

  it('is offered only once the server has agreed to hide the channel', async () => {
    const answer = deferred<RaidActionResult>()
    dontSuggest.mockReturnValue(answer.promise)
    await hideOrbit()
    noUndo()

    await act(async () => answer.resolve(OK))

    expect(button(UNDO_ORBIT)).toHaveTextContent(/^Undo$/)
  })

  it('brings the channel back to its place only once the server confirms', async () => {
    const answer = deferred<RaidActionResult>()
    suggestAgain.mockReturnValue(answer.promise)
    await hideOrbit()

    await userEvent.click(button(UNDO_ORBIT))

    expect(suggestAgain).toHaveBeenCalledExactlyOnceWith({ broadcasterId: '502' })
    expect(status()).toHaveTextContent('Putting Orbit back…')
    expect(names()).toEqual(['Nova', 'Pixel'])
    expect(button(UNDO_ORBIT)).toHaveAttribute('aria-disabled', 'true')
    expect(button(UNDO_ORBIT)).toHaveFocus()

    await act(async () => answer.resolve(OK))

    expect(status()).toHaveTextContent('Orbit can be suggested again.')
    expect(names()).toEqual(ALL)
    noUndo()
    expect(button("Don't suggest Orbit")).toHaveFocus()
    expect(refresh).not.toHaveBeenCalled()
  })

  it('asks once for a double click', async () => {
    suggestAgain.mockReturnValue(new Promise(() => {}))
    await hideOrbit()
    const undo = button(UNDO_ORBIT)

    act(() => {
      undo.click()
      undo.click()
    })
    await userEvent.click(button(UNDO_ORBIT))

    expect(suggestAgain).toHaveBeenCalledOnce()
  })

  it.each([
    ['refused', RAID_ERROR_MESSAGE.failed, async () => ({ ok: false, code: 'failed' }) as const],
    ['lost', UNREACHABLE, async () => Promise.reject(new Error('offline'))],
  ])('keeps the channel hidden and Undo ready when %s', async (_case, reason, action) => {
    suggestAgain.mockImplementationOnce(action)
    await hideOrbit()

    await userEvent.click(button(UNDO_ORBIT))

    expect(status()).toHaveTextContent(`Orbit could not be put back. ${reason}`)
    expect(names()).toEqual(['Nova', 'Pixel'])
    expect(button(UNDO_ORBIT)).toHaveFocus()
    expect(screen.queryByRole('button', { name: 'Continue with Twitch' })).toBeNull()

    await userEvent.click(button(UNDO_ORBIT))

    expect(names()).toEqual(ALL)
  })

  it('offers the way back in when the session has ended', async () => {
    suggestAgain.mockResolvedValue({ ok: false, code: 'signed_out' })
    await hideOrbit()

    await userEvent.click(button(UNDO_ORBIT))

    expect(status()).toHaveTextContent(RAID_ERROR_MESSAGE.signed_out)
    expect(button('Continue with Twitch')).toBeInTheDocument()
    expect(button(UNDO_ORBIT)).toHaveAttribute('aria-disabled', 'false')
  })

  it('goes when another message takes its place', async () => {
    dontSuggest.mockResolvedValueOnce(OK).mockReturnValue(new Promise(() => {}))
    await hideOrbit()

    await userEvent.click(button("Don't suggest Pixel"))

    noUndo()
  })

  it('sends focus to Refresh when an older answer takes Undo away', async () => {
    const raid = deferred<RaidStartResult>()
    startRaid.mockReturnValue(raid.promise)
    await renderView()
    await confirmRaid('Nova')
    await userEvent.click(button("Don't suggest Orbit"))
    button(UNDO_ORBIT).focus()

    await act(async () => raid.resolve({ ok: false, code: 'target_offline' }))

    noUndo()
    expect(button('Refresh')).toHaveFocus()
  })

  it('is not taken away by an older removal that fails late', async () => {
    const first = deferred<RaidActionResult>()
    dontSuggest.mockReturnValueOnce(first.promise)
    await renderView()
    await userEvent.click(button("Don't suggest Nova"))
    await userEvent.click(button("Don't suggest Orbit"))

    await act(async () => first.resolve({ ok: false, code: 'failed' }))

    expect(status()).toHaveTextContent('Orbit will not be suggested again.')
    expect(button(UNDO_ORBIT)).toBeInTheDocument()
    expect(names()).toEqual(['Nova', 'Pixel'])
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      `Nova is back on the list. ${RAID_ERROR_MESSAGE.failed}`,
    )
  })

  it('is offered for a newer removal after an older one failed', async () => {
    const [first, second] = [deferred<RaidActionResult>(), deferred<RaidActionResult>()]
    dontSuggest.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    await renderView()
    await userEvent.click(button("Don't suggest Nova"))
    await userEvent.click(button("Don't suggest Orbit"))

    await act(async () => first.resolve({ ok: false, code: 'failed' }))
    await act(async () => second.resolve(OK))

    expect(status()).toHaveTextContent('Orbit will not be suggested again.')
    expect(button(UNDO_ORBIT)).toBeInTheDocument()
    expect(toast.error).toHaveBeenCalledOnce()
  })

  it('does not talk over a newer message, or move focus, when it answers late', async () => {
    const answer = deferred<RaidActionResult>()
    suggestAgain.mockReturnValue(answer.promise)
    await hideOrbit()
    await userEvent.click(button(UNDO_ORBIT))
    dontSuggest.mockReturnValue(new Promise(() => {}))
    await userEvent.click(button("Don't suggest Nova"))

    await act(async () => answer.resolve(OK))

    expect(status()).toHaveTextContent('Removing Nova from your suggestions…')
    expect(names()).toEqual(['Orbit', 'Pixel'])
    expect(button("Don't suggest Pixel")).toHaveFocus()
  })

  it('does not talk over a newer message when it fails late', async () => {
    const answer = deferred<RaidActionResult>()
    suggestAgain.mockReturnValue(answer.promise)
    await hideOrbit()
    await userEvent.click(button(UNDO_ORBIT))
    await userEvent.click(button("Don't suggest Nova"))

    await act(async () => answer.resolve({ ok: false, code: 'failed' }))

    expect(status()).toHaveTextContent('Nova will not be suggested again.')
    expect(names()).toEqual(['Pixel'])
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      `Orbit could not be put back. ${RAID_ERROR_MESSAGE.failed}`,
      {
        action: { label: 'Undo', onClick: expect.any(Function) },
        duration: Infinity,
        closeButton: true,
      },
    )
  })

  it('can be tried again from the message of one that failed late', async () => {
    const answer = deferred<RaidActionResult>()
    suggestAgain.mockReturnValueOnce(answer.promise)
    await hideOrbit()
    await userEvent.click(button(UNDO_ORBIT))
    await userEvent.click(button("Don't suggest Nova"))
    await act(async () => answer.resolve({ ok: false, code: 'failed' }))
    const options = vi.mocked(toast.error).mock.lastCall?.[1]

    await act(async () => (options?.action as unknown as { onClick: () => void }).onClick())

    expect(names()).toEqual(['Orbit', 'Pixel'])
    expect(status()).toHaveTextContent('Orbit can be suggested again.')
  })

  it('reads the list again after a Refresh that was already on its way', async () => {
    const reachable = deferred<boolean>()
    isServerReachable.mockReturnValueOnce(reachable.promise)
    const answer = deferred<RaidActionResult>()
    suggestAgain.mockReturnValue(answer.promise)
    await hideOrbit()
    await userEvent.click(button(UNDO_ORBIT))
    await userEvent.click(button('Refresh'))

    await act(async () => answer.resolve(OK))
    await act(async () => reachable.resolve(true))

    expect(names()).toEqual(ALL)
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it('still says it failed when a Refresh cleared the message meanwhile', async () => {
    const answer = deferred<RaidActionResult>()
    suggestAgain.mockReturnValue(answer.promise)
    await hideOrbit()
    await userEvent.click(button(UNDO_ORBIT))
    await userEvent.click(button('Refresh'))

    await act(async () => answer.resolve({ ok: false, code: 'failed' }))

    expect(status()).toHaveTextContent('Orbit could not be put back.')
    expect(button(UNDO_ORBIT)).toBeInTheDocument()
  })

  it('can be followed by hiding the same channel again', async () => {
    await hideOrbit()
    await userEvent.click(button(UNDO_ORBIT))

    await userEvent.click(button("Don't suggest Orbit"))

    expect(names()).toEqual(['Nova', 'Pixel'])
    expect(status()).toHaveTextContent('Orbit will not be suggested again.')
    expect(dontSuggest).toHaveBeenCalledTimes(2)
    expect(button(UNDO_ORBIT)).toHaveAttribute('aria-disabled', 'false')
  })

  it('reads the list again when a refresh in between left the channel out', async () => {
    const answer = deferred<RaidActionResult>()
    suggestAgain.mockReturnValue(answer.promise)
    const { update } = await hideOrbit()
    await userEvent.click(button(UNDO_ORBIT))
    await update({ finder: readyFinder({ candidates: [NOVA, PIXEL] }) })

    await act(async () => answer.resolve(OK))

    expect(refresh).toHaveBeenCalledOnce()
    expect(button('Refresh')).toHaveFocus()
  })
})

describe('RaidsView pending raid clocks', () => {
  const raidAt = (startedAt: string): RaidsViewProps['finder'] =>
    readyFinder({ pendingRaid: { toBroadcasterId: '501', toLogin: 'nova', startedAt } })
  const later = (ms: number): string => new Date(Date.parse(LOADED_AT) + ms).toISOString()

  it('keeps Cancel when the device clock runs ahead of the server', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(Date.parse(LOADED_AT) + 10 * PENDING_WINDOW_MS)
    await renderView({ finder: raidAt(LOADED_AT) })
    await act(async () => vi.advanceTimersByTime(PENDING_WINDOW_MS - 1))
    expect(button('Cancel raid')).toBeVisible()
    await act(async () => vi.advanceTimersByTime(1))
    expect(screen.queryByRole('button', { name: 'Cancel raid' })).toBeNull()
  })

  it('shows a new raid to a channel whose last raid was canceled', async () => {
    const { update } = await renderView({ finder: raidAt(LOADED_AT) })
    await userEvent.click(button('Cancel raid'))
    expect(screen.queryByRole('button', { name: 'Cancel raid' })).toBeNull()
    await update({ finder: raidAt(later(30_000)), loadedAt: later(31_000) })
    expect(button('Cancel raid')).toBeVisible()
  })
})
