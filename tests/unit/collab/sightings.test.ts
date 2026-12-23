// @vitest-environment node
import { ObjectId } from 'mongodb'
import { describe, expect, it } from 'vitest'
import { collections, type ChannelSightingDoc } from '@/db'
import { readOwnAverage, readSightings } from '@/lib/collab/sightings'

const NOW = new Date('2026-03-31T12:00:00Z')
const DAY_MS = 86_400_000

function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * DAY_MS)
}

function newCreatorId(): string {
  return new ObjectId().toHexString()
}

function sighting(
  creatorId: string,
  broadcasterId: string,
  overrides: Partial<ChannelSightingDoc> = {},
): ChannelSightingDoc {
  return {
    seenAt: daysAgo(1),
    meta: { creatorId, broadcasterId },
    login: 'nova',
    gameId: '1',
    categoryName: 'Hades II',
    viewers: 20,
    language: 'en',
    ...overrides,
  }
}

describe('readSightings', () => {
  it('sums up the last 30 days per channel', async () => {
    const creatorId = newCreatorId()
    await collections().channelSightings.insertMany([
      sighting(creatorId, '501', { seenAt: daysAgo(20), login: 'old_nova', viewers: 10 }),
      sighting(creatorId, '501', { seenAt: daysAgo(2), viewers: 20 }),
      sighting(creatorId, '501', { categoryName: 'Tetris', language: 'fr', viewers: 45 }),
      sighting(creatorId, '502', { login: 'pixel' }),
      sighting(creatorId, '501', { seenAt: daysAgo(31), viewers: 9000 }),
      sighting(creatorId, '501', { seenAt: daysAgo(-1), viewers: 9000 }),
      sighting(newCreatorId(), '501', { viewers: 9000 }),
    ])

    const { channels } = await readSightings(creatorId, NOW)

    expect(channels.size).toBe(2)
    expect(channels.get('501')).toEqual({
      login: 'nova',
      sightings: 3,
      averageViewers: 25,
      categories: [
        { name: 'Hades II', count: 2 },
        { name: 'Tetris', count: 1 },
      ],
      language: 'en',
    })
    expect(channels.get('502')).toMatchObject({ login: 'pixel', sightings: 1 })
  })

  it('breaks a tie between two languages the same way every time', async () => {
    const creatorId = newCreatorId()
    await collections().channelSightings.insertMany([
      sighting(creatorId, '501', { language: 'fr' }),
      sighting(creatorId, '501', { language: 'de' }),
    ])
    expect((await readSightings(creatorId, NOW)).channels.get('501')?.language).toBe('de')
  })

  it('is still learning until the oldest sighting is two weeks old', async () => {
    const creatorId = newCreatorId()
    expect((await readSightings(creatorId, NOW)).isLearning).toBe(true)

    const { channelSightings } = collections()
    await channelSightings.insertOne(sighting(creatorId, '501', { seenAt: daysAgo(13.9) }))
    expect((await readSightings(creatorId, NOW)).isLearning).toBe(true)

    // Older than the 30 days that are summed, and still counts as history.
    await channelSightings.insertOne(sighting(creatorId, '501', { seenAt: daysAgo(90) }))
    expect((await readSightings(creatorId, NOW)).isLearning).toBe(false)
  })
})

describe('readOwnAverage', () => {
  async function snapshot(
    creatorId: string,
    ccv: number | null,
    capturedAt = daysAgo(1),
  ): Promise<void> {
    await collections().metricSnapshots.insertOne({
      capturedAt,
      meta: { creatorId, platform: 'twitch', scope: 'channel' },
      metrics: ccv === null ? { followers: 900 } : { ccv },
    })
  }

  it('averages your live viewers over the last 30 days', async () => {
    const creatorId = newCreatorId()
    await snapshot(creatorId, 30)
    await snapshot(creatorId, 50)
    await snapshot(creatorId, null)
    await snapshot(creatorId, 9000, daysAgo(31))

    expect(await readOwnAverage(creatorId, NOW)).toBe(40)
  })

  it('counts only your Twitch channel, not a video or another platform', async () => {
    const creatorId = newCreatorId()
    await snapshot(creatorId, 30)
    const row = { capturedAt: daysAgo(1), metrics: { ccv: 9000 } }
    await collections().metricSnapshots.insertMany([
      { ...row, meta: { creatorId, platform: 'youtube', scope: 'channel' } },
      { ...row, meta: { creatorId, platform: 'twitch', scope: 'item', itemExternalId: 'v1' } },
    ])
    expect(await readOwnAverage(creatorId, NOW)).toBe(30)
  })

  it('is unknown before you were ever seen live', async () => {
    const creatorId = newCreatorId()
    await snapshot(creatorId, null)
    expect(await readOwnAverage(creatorId, NOW)).toBeNull()
  })
})
