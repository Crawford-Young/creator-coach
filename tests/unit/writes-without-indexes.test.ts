// @vitest-environment node
import { Collection, MongoServerError, ObjectId } from 'mongodb'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { collections, ensureIndexes, getDb, type PlatformAccountDoc } from '@/db'
import { savePersonaProfile } from '@/lib/actions/persona'
import { linkPlatformAccount } from '@/lib/connections/link-account'
import { checkRaidSubscriptions } from '@/lib/eventsub/subscriptions'
import { runDailyIngest } from '@/lib/ingest/run-daily'
import { logger } from '@/lib/logger'
import { provisionCreator } from '@/lib/provision'
import { excludeChannelFor, suggestChannelAgainFor } from '@/lib/raids/commands'
import { reportError } from '@/lib/report-error'
import { requireCreator } from '@/lib/tenant'
import { Browser, fakeTwitch } from '../helpers/fake-twitch'

// A database of its own that never gets its indexes: the shared one has them.
vi.hoisted(() => {
  process.env.MONGODB_DB = `no-indexes-${process.pid}-${Date.now()}`
})
vi.mock('@/lib/report-error', () => ({ reportError: vi.fn() }))
vi.mock('@/lib/eventsub/subscriptions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/eventsub/subscriptions')>()
  return { ...actual, checkRaidSubscriptions: vi.fn(actual.checkRaidSubscriptions) }
})
vi.mock('@/lib/tenant', () => ({ requireCreator: vi.fn() }))

const RACERS = 8
const REFUSED = { name: 'CollectionNotWritableError' }
const CREATOR_ID = new ObjectId().toHexString()

function account(fields: Partial<PlatformAccountDoc> = {}): PlatformAccountDoc {
  return {
    _id: new ObjectId(),
    creatorId: CREATOR_ID,
    platform: 'twitch',
    externalId: 'channel',
    handle: 'channel',
    status: 'active',
    linkedAt: new Date(),
    ...fields,
  } as PlatformAccountDoc
}

beforeEach(() => vi.mocked(reportError).mockClear())
afterEach(async () => {
  vi.restoreAllMocks()
  await getDb().dropDatabase()
})
afterAll(() => getDb().dropDatabase())

describe('without the indexes', () => {
  it('provisions one creator for sign-ins that race', async () => {
    const userId = new ObjectId().toHexString()
    // Open sockets first, or the first write is over before the others start.
    await Promise.all(Array.from({ length: RACERS }, () => collections().creators.findOne({})))

    const created = await Promise.all(
      Array.from({ length: RACERS }, () => provisionCreator(userId, 'Racer')),
    )

    expect(await collections().creators.countDocuments({ userId })).toBe(1)
    expect(new Set(created.map(({ id }) => id))).toEqual(new Set([userId]))
  })

  it('finds the row of the sign-in that won, when its own insert collides', async () => {
    const userId = new ObjectId().toHexString()
    const collision = new MongoServerError({ message: 'E11000', code: 11000 })
    const upsert = vi.spyOn(Collection.prototype, 'findOneAndUpdate')
    upsert.mockRejectedValueOnce(collision)

    expect((await provisionCreator(userId, 'Loser')).id).toBe(userId)

    upsert.mockRejectedValue(collision)
    await expect(provisionCreator(userId, 'Loser')).rejects.toBe(collision)

    upsert.mockClear()
    const refused = new MongoServerError({ message: 'not allowed', code: 13 })
    upsert.mockRejectedValue(refused)
    await expect(provisionCreator(userId, 'Loser')).rejects.toBe(refused)
    expect(upsert).toHaveBeenCalledTimes(1)
  })

  it('keeps the id of a creator that exists', async () => {
    const userId = new ObjectId().toHexString()
    const _id = new ObjectId()
    await getDb().collection('creators').insertOne({ _id, userId, platforms: [] })

    expect((await provisionCreator(userId, 'Again')).id).toBe(_id.toHexString())
  })

  it('renews a linked account, and refuses a new one', async () => {
    const existing = account()
    await collections().platformAccounts.insertOne(existing)
    const link = { creatorId: CREATOR_ID, platform: 'twitch', handle: 'x' } as const
    const fields = { status: 'active' } as never

    expect(await linkPlatformAccount({ ...link, externalId: 'channel', fields })).toBe(true)
    await expect(
      linkPlatformAccount({ ...link, creatorId: 'someone', externalId: 'new', fields }),
    ).rejects.toMatchObject(REFUSED)
    expect(await collections().platformAccounts.countDocuments()).toBe(1)
  })

  it('signs in with Twitch, reports the refusal and stores no tokens', async () => {
    const errorLog = vi.spyOn(logger, 'error')
    const id = new ObjectId().toHexString()
    fakeTwitch({ id, email: `${id}@example.test`, name: 'Streamer' })
    const browser = new Browser()

    await browser.signIn()

    const userId = await browser.userId()
    expect(userId).toBeDefined()
    expect(await collections().creators.countDocuments({ userId })).toBe(1)
    expect(await collections().platformAccounts.countDocuments()).toBe(0)
    expect(JSON.stringify(errorLog.mock.calls)).toContain(REFUSED.name)
  })

  it('refuses to save a persona', async () => {
    vi.mocked(requireCreator).mockResolvedValue({ id: CREATOR_ID, userId: 'user-1' } as never)
    const { personaInputSchema } = await import('@/lib/persona/schema')
    vi.spyOn(personaInputSchema, 'parse').mockReturnValue({} as never)

    await expect(savePersonaProfile({}, 'user-1', null)).rejects.toMatchObject(REFUSED)
    expect(await collections().personaProfiles.countDocuments()).toBe(0)
  })

  it('stores one row for "don\'t suggest" clicks that race', async () => {
    const { raidExclusions } = collections()
    // Creating the collection inside the race would put the clicks in line.
    await getDb().createCollection('raidExclusions')
    await Promise.all(Array.from({ length: RACERS }, () => raidExclusions.findOne({})))

    await Promise.all(Array.from({ length: RACERS }, () => excludeChannelFor(CREATOR_ID, '501')))

    expect(await raidExclusions.find().toArray()).toMatchObject([
      { _id: `${CREATOR_ID}:501`, creatorId: CREATOR_ID, broadcasterId: '501' },
    ])
  })

  it('leaves no older row behind when "don\'t suggest" is undone', async () => {
    const { raidExclusions } = collections()
    const older = { _id: new ObjectId() as unknown as string, creatorId: CREATOR_ID }
    await raidExclusions.insertOne({ ...older, broadcasterId: '501', createdAt: new Date() })
    await excludeChannelFor(CREATOR_ID, '501')
    await excludeChannelFor(CREATOR_ID, '502')

    await suggestChannelAgainFor(CREATOR_ID, '501')

    expect(await raidExclusions.find().toArray()).toMatchObject([{ broadcasterId: '502' }])
  })

  it('checks the raid subscriptions, and shows their rows, when no account can be synced', async () => {
    const row = { platform: 'twitch', task: 'raid_subscription', ok: true } as const
    vi.mocked(checkRaidSubscriptions).mockResolvedValueOnce([row])
    const twin = { platform: 'twitch', externalId: 'same' }
    await getDb()
      .collection('contentItems')
      .insertMany([{ ...twin }, { ...twin }])

    expect(await runDailyIngest()).toEqual([
      { step: 'indexes', ok: false, error: 'database_not_ready' },
      row,
    ])
  })

  it('syncs no account when contentItems has duplicates', async () => {
    const twin = { platform: 'twitch', externalId: 'same' }
    await getDb()
      .collection('contentItems')
      .insertMany([{ ...twin }, { ...twin }])
    await collections().platformAccounts.insertOne(account())

    expect(await runDailyIngest()).toEqual([
      { step: 'indexes', ok: false, error: 'database_not_ready' },
    ])
    expect(reportError).toHaveBeenCalledWith(expect.objectContaining(REFUSED))
  })

  it('fails the index step when metricSnapshots is a view', async () => {
    await getDb().createCollection('metricSnapshots', { viewOn: 'creators', pipeline: [] })

    await expect(ensureIndexes()).rejects.toThrow()
  })

  it('fails the whole ingest, as an outage does, when the check gets no answer', async () => {
    const outage = new Error('no server')
    vi.spyOn(Collection.prototype, 'indexes').mockRejectedValue(outage)

    await expect(runDailyIngest()).rejects.toBe(outage)
  })

  it('syncs no account, and answers, when the server refuses the check', async () => {
    const secret = 'mongodb://someone:hunter2@db.example'
    const refused = new MongoServerError({ message: secret, code: 13 })
    vi.spyOn(Collection.prototype, 'indexes').mockRejectedValue(refused)
    await collections().platformAccounts.insertOne(account())

    expect(await runDailyIngest()).toEqual([
      { step: 'indexes', ok: false, error: 'internal_error' },
    ])
    const reported = vi.mocked(reportError).mock.calls.map(([error]) => String(error))
    expect(reported).toEqual(['Error: Index of contentItems not checked: MongoServerError 13'])
  })

  // Last: contentItems passes here, and a pass is remembered.
  it('still syncs when only creators has duplicates', async () => {
    await getDb()
      .collection('creators')
      .insertMany([{ userId: 'same' }, { userId: 'same' }])
    await collections().platformAccounts.insertOne(account({ platform: 'youtube' }))

    expect(await runDailyIngest()).toEqual([
      { step: 'indexes', ok: false, error: 'internal_error' },
      expect.objectContaining({ platform: 'youtube' }),
    ])
  })
})
