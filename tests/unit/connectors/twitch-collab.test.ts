// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHelixSession } from '@/lib/connectors/twitch'
import {
  getChannelProfiles,
  getFollowedChannels,
  getSchedule,
  type StreamPlan,
} from '@/lib/connectors/twitch-collab'
import { reportError } from '@/lib/report-error'
import { scheduleSegment } from '../../fixtures/collab'
import { seedTwitchAccount, stubHelix, type HelixStub } from '../../fixtures/helix'

vi.mock('@/lib/report-error', () => ({ reportError: vi.fn() }))

const HIDDEN = '\u{202E}a\u{0007}b\u{E0000}'
const SHOWN = 'a b'

let helix: HelixStub

beforeEach(() => {
  vi.mocked(reportError).mockClear()
  helix = stubHelix()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('getFollowedChannels', () => {
  it('reads every page of the channels you follow', async () => {
    const account = await seedTwitchAccount()
    helix.on('GET /channels/followed', ({ query }) => {
      const isFirst = query.get('after') === null
      const id = isFirst ? '501' : '502'
      return {
        body: {
          total: 2,
          data: [
            {
              broadcaster_id: id,
              broadcaster_login: `login${id}`,
              broadcaster_name: `Name${id}`,
              followed_at: '2026-01-02T03:04:05Z',
            },
          ],
          pagination: isFirst ? { cursor: 'next' } : {},
        },
      }
    })

    const followed = await getFollowedChannels(account, createHelixSession(account))

    expect(followed).toEqual(
      ['501', '502'].map((id) => ({
        broadcasterId: id,
        login: `login${id}`,
        displayName: `Name${id}`,
        followedAtMs: Date.parse('2026-01-02T03:04:05Z'),
      })),
    )
    const [first] = helix.callsTo('GET /channels/followed')
    expect(first?.query.get('user_id')).toBe(account.externalId)
    expect(first?.query.get('first')).toBe('100')
  })

  it('drops characters that hide or reorder text from the name', async () => {
    const account = await seedTwitchAccount()
    helix.on('GET /channels/followed', () => ({
      body: {
        data: [
          {
            broadcaster_id: '501',
            broadcaster_login: 'nova',
            broadcaster_name: HIDDEN,
            followed_at: '2026-01-02T03:04:05Z',
          },
        ],
      },
    }))
    const followed = await getFollowedChannels(account, createHelixSession(account))
    expect(followed[0]?.displayName).toBe(SHOWN)
  })

  it('stops after 20 pages', async () => {
    const account = await seedTwitchAccount()
    helix.on('GET /channels/followed', () => ({
      body: { data: [], pagination: { cursor: 'more' } },
    }))

    await getFollowedChannels(account, createHelixSession(account))

    expect(helix.callsTo('GET /channels/followed')).toHaveLength(20)
  })
})

describe('getChannelProfiles', () => {
  it('reads what each channel says about itself, by id', async () => {
    const account = await seedTwitchAccount()
    helix.on('GET /channels', () => ({
      body: {
        data: [
          {
            broadcaster_id: '501',
            broadcaster_login: 'nova',
            broadcaster_name: 'Nova',
            broadcaster_language: 'en',
            game_name: 'Hades II',
            title: 'ranked',
            tags: ['Cozy'],
          },
          { broadcaster_id: '502' },
        ],
      },
    }))

    const profiles = await getChannelProfiles(account, ['501', '502'], createHelixSession(account))

    expect([...profiles]).toEqual([
      [
        '501',
        {
          login: 'nova',
          displayName: 'Nova',
          language: 'en',
          categoryName: 'Hades II',
          title: 'ranked',
          tags: ['Cozy'],
        },
      ],
    ])
    expect(helix.callsTo('GET /channels')[0]?.query.getAll('broadcaster_id')).toEqual([
      '501',
      '502',
    ])
    expect(reportError).toHaveBeenCalledOnce()
  })

  it('drops characters that hide or reorder text, and tags with nothing else', async () => {
    const account = await seedTwitchAccount()
    helix.on('GET /channels', () => ({
      body: {
        data: [
          {
            broadcaster_id: '501',
            broadcaster_login: 'nova',
            broadcaster_name: HIDDEN,
            broadcaster_language: 'en',
            game_name: HIDDEN,
            title: HIDDEN,
            tags: [HIDDEN, '\u{E0001}'],
          },
        ],
      },
    }))
    const profiles = await getChannelProfiles(account, ['501'], createHelixSession(account))
    expect(profiles.get('501')).toEqual({
      login: 'nova',
      displayName: SHOWN,
      language: 'en',
      categoryName: SHOWN,
      title: SHOWN,
      tags: [SHOWN],
    })
  })

  it('asks nothing for no channels', async () => {
    const account = await seedTwitchAccount()
    expect((await getChannelProfiles(account, [], createHelixSession(account))).size).toBe(0)
    expect(helix.calls).toEqual([])
  })
})

describe('getSchedule', () => {
  async function read(body: unknown, status = 200): Promise<StreamPlan[] | null> {
    const account = await seedTwitchAccount()
    helix.on('GET /schedule', () => ({ status, body }))
    return getSchedule(account, '501', createHelixSession(account))
  }

  it('reads one page of planned streams', async () => {
    const segments = [
      scheduleSegment({ category: { id: '1', name: 'Hades II' } }),
      scheduleSegment({ start_time: '2026-01-21T19:00:00Z', end_time: '2026-01-21T20:00:00Z' }),
    ]
    expect(await read({ data: { segments, vacation: null } })).toEqual([
      {
        startMs: Date.parse('2026-01-20T19:00:00Z'),
        endMs: Date.parse('2026-01-20T22:00:00Z'),
        categoryName: 'Hades II',
      },
      {
        startMs: Date.parse('2026-01-21T19:00:00Z'),
        endMs: Date.parse('2026-01-21T20:00:00Z'),
        categoryName: '',
      },
    ])
    const [call] = helix.callsTo('GET /schedule')
    expect(Object.fromEntries(call?.query ?? [])).toEqual({ broadcaster_id: '501', first: '25' })
  })

  it('reads a 404, or no streams on it, as no schedule', async () => {
    expect(await read({ message: 'not found' }, 404)).toBeNull()
    expect(await read({ data: { segments: null, vacation: null } })).toBeNull()
    expect(await read({ data: { segments: [] } })).toBeNull()
  })

  it('drops characters that hide or reorder text from a category', async () => {
    const segments = [scheduleSegment({ category: { id: '1', name: HIDDEN } })]
    expect((await read({ data: { segments } }))?.[0]?.categoryName).toBe(SHOWN)
  })

  it('gives up on a slow answer long before the session does', async () => {
    const own = new AbortController()
    const makeTimeout = AbortSignal.timeout.bind(AbortSignal)
    const timeout = vi
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation((ms) => (ms === 4_000 ? own.signal : makeTimeout(ms)))
    helix.on('GET /schedule', ({ signal }) => {
      own.abort(new DOMException('', 'TimeoutError'))
      signal!.throwIfAborted()
      return { body: {} }
    })
    const account = await seedTwitchAccount()
    const session = createHelixSession(account)
    await expect(getSchedule(account, '501', session)).rejects.toMatchObject({
      name: 'TimeoutError',
    })
    expect(timeout.mock.calls.filter(([ms]) => ms === 4_000)).toHaveLength(1)
  })

  it('keeps streams that end before a vacation starts or start after it', async () => {
    const segments = [
      scheduleSegment(),
      scheduleSegment({ start_time: '2026-01-25T19:00:00Z', end_time: '2026-01-25T22:00:00Z' }),
      scheduleSegment({ start_time: '2026-01-28T19:00:00Z', end_time: '2026-01-28T22:00:00Z' }),
    ]
    const vacation = { start_time: '2026-01-24T00:00:00Z', end_time: '2026-01-28T00:00:00Z' }
    const plans = await read({ data: { segments, vacation } })
    expect(plans?.map(({ startMs }) => new Date(startMs).toISOString())).toEqual([
      '2026-01-20T19:00:00.000Z',
      '2026-01-28T19:00:00.000Z',
    ])
  })

  it('leaves out canceled streams and those during a vacation', async () => {
    const segments = [
      scheduleSegment({ canceled_until: '2026-01-20T22:00:00Z' }),
      scheduleSegment({ start_time: '2026-01-25T19:00:00Z', end_time: '2026-01-25T22:00:00Z' }),
    ]
    const vacation = { start_time: '2026-01-24T00:00:00Z', end_time: '2026-01-28T00:00:00Z' }
    // Posted, but nothing on: not the same as no schedule.
    expect(await read({ data: { segments, vacation } })).toEqual([])
  })

  it('skips a malformed stream, and fails when every one is', async () => {
    const good = scheduleSegment()
    expect(await read({ data: { segments: [{ start_time: 'soon' }, good] } })).toHaveLength(1)
    expect(reportError).toHaveBeenCalledOnce()
    await expect(read({ data: { segments: [{ start_time: 'soon' }] } })).rejects.toThrow(
      'no readable stream',
    )
  })

  it('fails on any other error, without waiting out a rate limit', async () => {
    await expect(read({}, 500)).rejects.toMatchObject({ status: 500 })
    helix.calls.length = 0
    await expect(read({}, 429)).rejects.toThrow()
    expect(helix.callsTo('GET /schedule')).toHaveLength(1)
  })
})
