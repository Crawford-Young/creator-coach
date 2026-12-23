// @vitest-environment node
import { Collection, Db, MongoServerError, ObjectId } from 'mongodb'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { collections, getDb, type PlatformAccountDoc } from '@/db'
import { savePersonaProfile } from '@/lib/actions/persona'
import { linkPlatformAccount } from '@/lib/connections/link-account'
import { runDailyIngest } from '@/lib/ingest/run-daily'
import { runLivePoll } from '@/lib/ingest/run-live-poll'
import { backfillYouTubeChannel } from '@/lib/ingest/youtube-backfill'
import { logger } from '@/lib/logger'
import { provisionCreator } from '@/lib/provision'
import { reportError } from '@/lib/report-error'
import { requireCreator } from '@/lib/tenant'
import { Browser, fakeTwitch } from '../helpers/fake-twitch'

// A database of its own that never gets its indexes: the shared one has them.
vi.hoisted(() => {
  process.env.MONGODB_DB = `no-indexes-${process.pid}-${Date.now()}`
})
vi.mock('@/lib/report-error', () => ({ reportError: vi.fn() }))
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
    vi.mocked(requireCreator).mockResolvedValue({ id: CREATOR_ID } as never)
    const { personaProfileSchema } = await import('@/lib/persona/schema')
    vi.spyOn(personaProfileSchema, 'parse').mockReturnValue({} as never)

    await expect(savePersonaProfile({})).rejects.toMatchObject(REFUSED)
    expect(await collections().personaProfiles.countDocuments()).toBe(0)
  })

  it.each([
    // The first case leaves nothing verified, so the order matters.
    ['contentItems has duplicates', 'contentItems'],
    ['metricSnapshots is a plain collection', 'metricSnapshots'],
  ])('syncs no account when %s', async (_, broken) => {
    if (broken === 'contentItems') {
      const twin = { platform: 'twitch', externalId: 'same' }
      await getDb()
        .collection(broken)
        .insertMany([{ ...twin }, { ...twin }])
    } else {
      await getDb().createCollection(broken)
    }
    await collections().platformAccounts.insertOne(account())

    expect(await runDailyIngest()).toEqual([
      { step: 'indexes', ok: false, error: 'database_not_ready' },
    ])
    expect(reportError).toHaveBeenCalledWith(expect.objectContaining(REFUSED))
  })

  it('fails the whole ingest, as an outage does, when the check gets no answer', async () => {
    const outage = new Error('no server')
    vi.spyOn(Db.prototype, 'listCollections').mockImplementation(() => {
      throw outage
    })

    await expect(runDailyIngest()).rejects.toBe(outage)
  })

  it('does not poll for live channels, or backfill one', async () => {
    await collections().platformAccounts.insertOne(account())

    expect(await runLivePoll()).toEqual([
      { platform: 'twitch', ok: false, error: 'database_not_ready' },
    ])
    await expect(backfillYouTubeChannel(account({ platform: 'youtube' }))).rejects.toMatchObject(
      REFUSED,
    )
    expect(await getDb().listCollections({ name: 'metricSnapshots' }).toArray()).toEqual([])
  })
})
