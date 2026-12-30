// @vitest-environment node
import { Collection, MongoServerError, ObjectId } from 'mongodb'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { collections, type ChannelSightingDoc, type PlatformAccountDoc } from '@/db'
import { loadCollabTab, type CollabFinder, type ReadyCollabFinder } from '@/lib/collab/finder'
import type { WeeklySlot } from '@/lib/collab/overlap'
import { loadRaidAccess } from '@/lib/raids/access'
import { scheduleSegment } from '../../fixtures/collab'
import {
  seedTwitchAccount,
  shortenRefreshTimeout,
  stubHelix,
  UNDECIDED_REFRESHES,
  type HelixCall,
  type HelixReply,
  type HelixStub,
} from '../../fixtures/helix'
import { validPersonaProfile } from '../../fixtures/persona-profile'

const reportError = vi.hoisted(() => vi.fn())
const writeDrafts = vi.hoisted(() => vi.fn())
const askClaude = vi.hoisted(() => {
  // Read when the module loads.
  vi.stubEnv('ANTHROPIC_API_KEY', 'test-anthropic-key')
  return vi.fn()
})
vi.mock('@/lib/report-error', () => ({ reportError }))
vi.mock('@/lib/collab/drafts', () => ({ writeDrafts }))
vi.mock('@/lib/claude', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/claude')>()),
  askClaude,
}))

// Wed 14 Jan 2026, so the planned week is Thu 15 to Wed 21.
const NOW = new Date('2026-01-14T12:00:00Z')
const DAY_MS = 86_400_000
const NO_DRAFTS = { sentences: {}, intros: {} }

let helix: HelixStub
let account: PlatformAccountDoc
/** By broadcaster id. A missing one answers 404: no schedule posted. */
let schedules: Map<string, unknown[]>
let profiles: Map<string, Record<string, unknown>>
let followed: string[]

function profileOf(id: string): Record<string, unknown> {
  return {
    broadcaster_id: id,
    broadcaster_login: `login${id}`,
    broadcaster_name: `Name${id}`,
    broadcaster_language: 'en',
    game_name: 'Just Chatting',
    title: `title ${id}`,
    tags: ['Cozy'],
    ...profiles.get(id),
  }
}

async function see(
  id: string,
  count: number,
  overrides: Partial<Pick<ChannelSightingDoc, 'viewers' | 'categoryName' | 'language'>> = {},
): Promise<void> {
  await collections().channelSightings.insertMany(
    Array.from({ length: count }, (_, index) => ({
      seenAt: new Date(NOW.getTime() - (index + 1) * DAY_MS),
      meta: { creatorId: account.creatorId, broadcasterId: id },
      login: `login${id}`,
      gameId: '1',
      categoryName: 'Hades II',
      viewers: 40,
      language: 'en',
      ...overrides,
    })),
  )
}

/** Two weeks of history, from a channel too rarely seen to be suggested itself. */
async function finishLearning(): Promise<void> {
  await collections().channelSightings.insertOne({
    seenAt: new Date(NOW.getTime() - 20 * DAY_MS),
    meta: { creatorId: account.creatorId, broadcasterId: '999' },
    login: 'once',
    gameId: '1',
    categoryName: 'Hades II',
    viewers: 40,
    language: 'en',
  })
}

async function seedPersona(
  timezone = 'Europe/London',
  /** What Claude already read from the schedule text; null when it was never asked. */
  slots: readonly WeeklySlot[] | null = [],
): Promise<void> {
  const { weeklySchedule } = validPersonaProfile.constraints
  await collections().personaProfiles.insertOne({
    _id: new ObjectId(),
    creatorId: account.creatorId,
    archetype: 'community-heart',
    timezone,
    data: {
      ...validPersonaProfile,
      constraints: { ...validPersonaProfile.constraints, timezone },
    },
    ...(slots && { scheduleSlots: { sourceText: weeklySchedule, timeZone: timezone, slots } }),
    createdAt: NOW,
    updatedAt: NOW,
  })
}

/** Never answers: ends only when the request is aborted. */
function hang({ signal }: HelixCall): Promise<HelixReply> {
  return new Promise((_resolve, reject) => {
    signal?.throwIfAborted()
    signal?.addEventListener('abort', () => reject(signal.reason))
  })
}

/** Makes one time limit run out at once. */
function runOut(limitMs: number): void {
  const timeout = AbortSignal.timeout.bind(AbortSignal)
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => timeout(ms === limitMs ? 1 : ms))
}

async function load(): Promise<CollabFinder> {
  return (await loadCollabTab(account, NOW)).finder
}

async function loadReady(): Promise<ReadyCollabFinder> {
  const finder = await load()
  if (finder.status !== 'ready') throw new Error(`finder is ${finder.status}`)
  return finder
}

beforeEach(async () => {
  reportError.mockClear()
  askClaude.mockReset().mockRejectedValue(new Error('not expected'))
  writeDrafts.mockReset().mockResolvedValue(NO_DRAFTS)
  schedules = new Map()
  profiles = new Map()
  followed = []
  helix = stubHelix()
  account = await seedTwitchAccount()
  helix.on('GET /channels/followed', () => ({
    body: {
      data: followed.map((id, index) => ({
        broadcaster_id: id,
        broadcaster_login: `login${id}`,
        broadcaster_name: `Name${id}`,
        followed_at: new Date(NOW.getTime() - index * DAY_MS).toISOString(),
      })),
    },
  }))
  helix.on('GET /channels', ({ query }) => ({
    body: { data: query.getAll('broadcaster_id').map(profileOf) },
  }))
  helix.on('GET /schedule', ({ query }) => {
    const segments = schedules.get(query.get('broadcaster_id') ?? '')
    return segments ? { body: { data: { segments } } } : { status: 404, body: {} }
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

afterAll(() => {
  vi.unstubAllEnvs()
})

describe('who is suggested', () => {
  it('suggests channels you follow and channels seen at least twice', async () => {
    await finishLearning()
    followed = ['501']
    await see('502', 2)
    await see('503', 1)

    const finder = await loadReady()

    expect(finder.isLearning).toBe(false)
    expect(finder.picks.map((pick) => pick.broadcasterId).sort()).toEqual(['501', '502'])
    expect(finder.poolSize).toBe(2)
  })

  it('suggests followed channels only while it is still learning', async () => {
    followed = ['501']
    await see('502', 5)
    const finder = await loadReady()
    expect(finder.isLearning).toBe(true)
    expect(finder.picks.map((pick) => pick.broadcasterId)).toEqual(['501'])
  })

  it('never suggests you or a channel you asked not to see', async () => {
    followed = [account.externalId, '501', '502']
    await collections().raidExclusions.insertOne({
      _id: `${account.creatorId}:501`,
      creatorId: account.creatorId,
      broadcasterId: '501',
      createdAt: NOW,
    })
    expect((await loadReady()).picks.map((pick) => pick.broadcasterId)).toEqual(['502'])
  })

  it('reads details for the best 100 only', async () => {
    followed = Array.from({ length: 130 }, (_, index) => String(1000 + index))
    await loadReady()
    const asked = helix.callsTo('GET /channels').map(({ query }) => query.getAll('broadcaster_id'))
    expect(asked.map((ids) => ids.length)).toEqual([1, 100])
  })

  it('asks for at most 20 schedules besides yours, and lists the best 10', async () => {
    followed = Array.from({ length: 30 }, (_, index) => String(1000 + index))
    const finder = await loadReady()
    expect(helix.callsTo('GET /schedule')).toHaveLength(21)
    expect(finder.picks).toHaveLength(10)
    expect(finder.poolSize).toBe(30)
  })
})

describe('what a pick says', () => {
  beforeEach(async () => {
    await finishLearning()
    await seedPersona()
    schedules.set(account.externalId, [scheduleSegment()])
  })

  it('shows shared hours in your time zone, size, categories and names', async () => {
    await see('501', 2, { viewers: 30 })
    schedules.set('501', [scheduleSegment({ start_time: '2026-01-20T20:00:00Z' })])
    profiles.set(account.externalId, { game_name: 'Hades II' })
    await collections().metricSnapshots.insertOne({
      capturedAt: new Date(NOW.getTime() - DAY_MS),
      meta: { creatorId: account.creatorId, platform: 'twitch', scope: 'channel' },
      metrics: { ccv: 40 },
    })

    const finder = await loadReady()

    expect(finder.timeZone).toBe('Europe/London')
    expect(finder.ownHours).toEqual({ status: 'twitch' })
    expect(finder.picks).toEqual([
      {
        broadcasterId: '501',
        login: 'login501',
        displayName: 'Name501',
        isFollowed: false,
        sightings: 2,
        averageViewers: 30,
        sharedCategories: ['Hades II'],
        schedule: { status: 'overlap', windows: ['Tue 8–10 pm'] },
        chips: [
          { tone: 'positive', label: 'Similar size to you' },
          { tone: 'positive', label: 'Same category' },
          { tone: 'positive', label: 'Same language' },
          { tone: 'positive', label: '2 h a week at the same time' },
        ],
      },
    ])
  })

  it('tells no schedule, no shared hours and an unreadable schedule apart', async () => {
    followed = ['501', '502', '503']
    schedules.set('502', [
      scheduleSegment({ start_time: '2026-01-19T09:00:00Z', end_time: '2026-01-19T10:00:00Z' }),
    ])
    schedules.set('503', [{ start_time: 'soon' }])

    const { picks } = await loadReady()

    const statusOf = (id: string): string | undefined =>
      picks.find((pick) => pick.broadcasterId === id)?.schedule.status
    expect(statusOf('501')).toBe('none')
    expect(statusOf('502')).toBe('no_overlap')
    expect(statusOf('503')).toBe('unreadable')
    // Only the channel known not to overlap is marked down.
    expect(picks.at(-1)?.broadcasterId).toBe('502')
  })

  it('uses what a never-seen channel says about itself', async () => {
    followed = ['501', '502']
    profiles.set(account.externalId, { game_name: '' })
    profiles.set('502', { game_name: 'valorant' })
    const { picks } = await loadReady()
    expect(picks[0]).toMatchObject({
      broadcasterId: '502',
      sightings: 0,
      averageViewers: null,
      sharedCategories: ['valorant'],
    })
  })

  it('still lists channels when their details cannot be read', async () => {
    await see('501', 2)
    followed = ['502']
    helix.on('GET /channels', () => ({ status: 500, body: {} }))
    const { picks } = await loadReady()
    expect(picks.map(({ displayName }) => displayName).sort()).toEqual(['Name502', 'login501'])
    expect(reportError).toHaveBeenCalled()
  })

  it('passes over a name that would show as nothing', async () => {
    followed = ['501']
    profiles.set('501', { broadcaster_name: '\u{202E}' })
    expect((await loadReady()).picks[0]?.displayName).toBe('Name501')
  })

  it('compares with the categories you plan to stream', async () => {
    followed = ['501']
    profiles.set(account.externalId, { game_name: '' })
    schedules.set(account.externalId, [scheduleSegment({ category: { id: '1', name: 'Tetris' } })])
    profiles.set('501', { game_name: 'Tetris' })
    expect((await loadReady()).picks[0]?.sharedCategories).toEqual(['Tetris'])
  })

  it('takes the language from the channel itself when no sighting has one', async () => {
    followed = ['501']
    await see('502', 2, { language: '' })
    profiles.set('501', { broadcaster_language: 'fr' })
    profiles.set('502', { broadcaster_language: 'fr' })
    const { picks } = await loadReady()
    expect(picks).toHaveLength(2)
    for (const { chips } of picks) {
      expect(chips).toContainEqual({ tone: 'negative', label: 'Another language' })
    }
  })
})

describe('your own hours', () => {
  const evening: readonly WeeklySlot[] = [{ day: 'tuesday', start: '19:00', end: '22:00' }]

  beforeEach(() => {
    followed = ['501']
    schedules.set('501', [scheduleSegment()])
  })

  it('come from your persona when you have no Twitch schedule', async () => {
    await seedPersona('Europe/London', evening)
    const finder = await loadReady()
    expect(finder.ownHours).toEqual({ status: 'persona', windows: ['Tue 7–10 pm'] })
    expect(finder.picks[0]?.schedule).toEqual({ status: 'overlap', windows: ['Tue 7–10 pm'] })
  })

  it('never come from your persona while you have a Twitch schedule', async () => {
    await seedPersona('Europe/London', evening)
    schedules.set(account.externalId, [
      scheduleSegment({ start_time: '2026-01-19T09:00:00Z', end_time: '2026-01-19T10:00:00Z' }),
    ])
    const finder = await loadReady()
    expect(finder.ownHours).toEqual({ status: 'twitch' })
    expect(finder.picks[0]?.schedule).toEqual({ status: 'no_overlap' })
  })

  it('are missing with neither, and then nobody is said to have no shared hours', async () => {
    const finder = await loadReady()
    expect(finder.ownHours).toEqual({ status: 'missing' })
    expect(finder.timeZone).toBe('UTC')
    expect(finder.picks[0]?.schedule).toEqual({ status: 'posted' })
  })

  it('are not read in a time zone nobody can name, and the page is told which', async () => {
    await seedPersona('Nar\u{202E}nia', evening)
    const finder = await loadReady()
    expect(finder.timeZone).toBe('UTC')
    expect(finder.unknownTimeZone).toBe('Narnia')
    expect(finder.ownHours).toEqual({ status: 'missing' })

    schedules.set(account.externalId, [scheduleSegment()])
    expect(await loadReady()).toMatchObject({
      ownHours: { status: 'twitch' },
      unknownTimeZone: 'Narnia',
    })
  })

  it('cut a long unknown time zone short', async () => {
    await seedPersona('x'.repeat(500))
    expect(Array.from((await loadReady()).unknownTimeZone ?? '')).toHaveLength(40)
  })

  it('use the region a common abbreviation stands for', async () => {
    await seedPersona('BST')
    expect(await loadReady()).toMatchObject({ timeZone: 'Europe/London', unknownTimeZone: null })
  })

  it('are asked for while details and schedules are read, not before', async () => {
    await seedPersona('Europe/London', null)
    askClaude.mockImplementation(async () => {
      await vi.waitFor(() => expect(helix.callsTo('GET /schedule')).toHaveLength(2))
      return { slots: evening }
    })
    const finder = await loadReady()
    expect(finder.ownHours).toEqual({ status: 'persona', windows: ['Tue 7–10 pm'] })
    expect(finder.picks[0]?.schedule).toEqual({ status: 'overlap', windows: ['Tue 7–10 pm'] })
  })

  it('are still used, and the failure reported, when they cannot be stored', async () => {
    await seedPersona('Europe/London', null)
    askClaude.mockResolvedValue({ slots: evening })
    vi.spyOn(Collection.prototype, 'updateOne').mockRejectedValue(new Error('no database'))
    const finder = await loadReady()
    expect(finder.ownHours).toEqual({ status: 'persona', windows: ['Tue 7–10 pm'] })
    expect(finder.picks).toHaveLength(1)
    expect(reportError).toHaveBeenCalledOnce()
  })

  it('are said to be unread from your profile, not missing, when Claude fails', async () => {
    await seedPersona('Europe/London', null)
    askClaude.mockRejectedValue(new Error('no answer'))
    const finder = await loadReady()
    expect(finder.ownHours).toEqual({ status: 'profile_unreadable' })
    expect(finder.picks[0]?.schedule).toEqual({ status: 'posted' })
  })

  it('are unreadable, not missing, when Twitch fails', async () => {
    await seedPersona('Europe/London', evening)
    helix.on('GET /schedule', () => ({ status: 500, body: {} }))
    const finder = await loadReady()
    expect(finder.ownHours).toEqual({ status: 'unreadable' })
    expect(finder.picks[0]?.schedule).toEqual({ status: 'unreadable' })
  })
})

describe('when Twitch does not answer', () => {
  it('marks only the schedules it is slow on, yours included', async () => {
    runOut(4_000)
    followed = ['501', '502']
    helix.on('GET /schedule', (call) =>
      call.query.get('broadcaster_id') === '502' ? { status: 404, body: {} } : hang(call),
    )
    const finder = await loadReady()
    expect(finder.ownHours).toEqual({ status: 'unreadable' })
    const statuses = finder.picks.map(({ broadcasterId, schedule }) => [
      broadcasterId,
      schedule.status,
    ])
    expect(Object.fromEntries(statuses)).toEqual({ '501': 'unreadable', '502': 'none' })
  })

  it('gives the whole page 15 seconds', async () => {
    runOut(15_000)
    helix.on('GET /channels/followed', hang)
    expect(await load()).toEqual({ status: 'unavailable' })
    expect(reportError).toHaveBeenCalledOnce()
  })
})

describe('loadCollabTab', () => {
  it('asks for drafts for the listed picks without waiting for them', async () => {
    followed = ['501']
    await seedPersona()
    let finish: (drafts: unknown) => void = () => undefined
    writeDrafts.mockReturnValue(new Promise((resolve) => (finish = resolve)))

    const { finder, sentences, intros } = await loadCollabTab(account, NOW)

    finish({ sentences: { '501': 'Fits.' }, intros: { '501': 'Hey!' } })
    expect(await sentences).toEqual({ '501': 'Fits.' })
    expect(await intros).toEqual({ '501': 'Hey!' })
    expect(finder.status).toBe('ready')
    const [creatorId, persona, picks] = writeDrafts.mock.calls[0] ?? []
    expect(creatorId).toBe(account.creatorId)
    expect(persona.profile.voice.sampleLines).toEqual(['gg'])
    expect(picks).toEqual([
      {
        broadcasterId: '501',
        displayName: 'Name501',
        categoryName: 'Just Chatting',
        title: 'title 501',
        tags: ['Cozy'],
        sharedCategories: ['Just Chatting'],
      },
    ])
  })

  it('tells the drafts what a channel was seen streaming when it does not say', async () => {
    await finishLearning()
    await see('501', 2, { categoryName: 'Tetris' })
    followed = ['502']
    helix.on('GET /channels', () => ({ status: 500, body: {} }))
    await loadCollabTab(account, NOW)
    const [, , picks] = writeDrafts.mock.calls[0] ?? []
    expect(picks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ broadcasterId: '501', categoryName: 'Tetris', title: '' }),
        expect.objectContaining({ broadcasterId: '502', categoryName: '', tags: [] }),
      ]),
    )
  })

  it('is unavailable, and never rejects, when your follows cannot be read', async () => {
    helix.on('GET /channels/followed', () => ({ status: 500, body: {} }))
    const { finder, sentences, intros } = await loadCollabTab(account, NOW)
    expect(finder).toEqual({ status: 'unavailable' })
    expect({ sentences: await sentences, intros: await intros }).toEqual(NO_DRAFTS)
    expect(writeDrafts).not.toHaveBeenCalled()
    expect(reportError).toHaveBeenCalledOnce()
  })

  it.each(UNDECIDED_REFRESHES)(
    'blames Twitch, not your sign-in, when a token refresh fails: %s',
    async (how) => {
      shortenRefreshTimeout()
      account = await seedTwitchAccount({ tokenExpiresAt: new Date(0) })
      helix.failRefresh(how)
      expect(await load()).toEqual({ status: 'unavailable' })
      await expect(loadRaidAccess(account.creatorId)).resolves.toMatchObject({ status: 'ready' })
    },
  )

  it('blames your saved data when a refreshed token cannot be stored', async () => {
    const failure = new MongoServerError({ message: 'no database' })
    await collections().platformAccounts.updateOne(
      { _id: account._id },
      { $set: { tokenExpiresAt: new Date(0) } },
    )
    account = { ...account, tokenExpiresAt: new Date(0) }
    vi.spyOn(Collection.prototype, 'updateOne').mockRejectedValue(failure)

    expect(await load()).toEqual({ status: 'unavailable', cause: 'saved_data' })
    expect(reportError).toHaveBeenCalledWith(failure)
  })

  it.each(['personaProfiles', 'channelSightings', 'raidExclusions'])(
    'blames your saved data, not Twitch, when %s cannot be read',
    async (name) => {
      const failure = new Error('no database')
      const find = Collection.prototype.find
      const findOne = Collection.prototype.findOne
      const aggregate = Collection.prototype.aggregate
      const failFor = (collection: Collection): void => {
        if (collection.collectionName === name) throw failure
      }
      vi.spyOn(Collection.prototype, 'find').mockImplementation(function (
        this: Collection,
        ...args
      ) {
        failFor(this)
        return find.apply(this, args)
      })
      vi.spyOn(Collection.prototype, 'findOne').mockImplementation(async function (
        this: Collection,
        ...args
      ) {
        failFor(this)
        return findOne.apply(this, args)
      })
      vi.spyOn(Collection.prototype, 'aggregate').mockImplementation(function (
        this: Collection,
        ...args
      ) {
        failFor(this)
        return aggregate.apply(this, args)
      })

      expect(await load()).toEqual({ status: 'unavailable', cause: 'saved_data' })
      expect(reportError).toHaveBeenCalledExactlyOnceWith(failure)
    },
  )

  describe('asks for a new sign-in', () => {
    it('when the stored one is dead, which was already reported', async () => {
      helix.on('GET /channels/followed', () => ({ status: 401, body: {} }))
      await collections().platformAccounts.updateOne(
        { _id: account._id },
        { $unset: { refreshToken: '' } },
      )
      account = { ...account, refreshToken: undefined }
      const { finder, sentences, intros } = await loadCollabTab(account, NOW)
      expect(finder).toEqual({ status: 'reauth' })
      expect({ sentences: await sentences, intros: await intros }).toEqual(NO_DRAFTS)
    })

    it('when Twitch refuses the refreshed one too', async () => {
      helix.on('GET /channels/followed', () => ({ status: 401, body: {} }))
      expect(await load()).toEqual({ status: 'reauth' })
      expect(helix.refreshes()).toBe(1)
      expect(reportError).toHaveBeenCalledOnce()
    })

    it('when neither token is valid', async () => {
      helix.failValidation(401)
      expect(await load()).toEqual({ status: 'reauth' })
    })
  })
})
