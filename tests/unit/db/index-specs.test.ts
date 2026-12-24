// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { Collection, MongoServerSelectionError, type Db } from 'mongodb'
import { describe, expect, it, vi } from 'vitest'
import { getClient } from '@/db'
import { createIndexes, TIMESERIES_COLLECTIONS } from '@/db/index-specs.mjs'

async function createTimeseries(db: Db): Promise<void> {
  for (const { name, options } of TIMESERIES_COLLECTIONS) {
    await db.createCollection(name, options)
  }
}

const SNAPSHOT_ITEM_INDEX =
  'meta.creatorId_1_meta.scope_1_meta.platform_1_meta.itemExternalId_1_capturedAt_-1'

describe('index specs', () => {
  it('describes each hourly time-series collection by its time and meta fields', () => {
    expect(TIMESERIES_COLLECTIONS).toEqual([
      {
        name: 'metricSnapshots',
        options: {
          timeseries: { timeField: 'capturedAt', metaField: 'meta', granularity: 'hours' },
        },
      },
      {
        name: 'channelSightings',
        options: { timeseries: { timeField: 'seenAt', metaField: 'meta', granularity: 'hours' } },
      },
    ])
  })

  it('createIndexes reports each index it builds, unique ones first', async () => {
    const db = getClient().db(`index-specs-${randomUUID().slice(0, 8)}`)
    await createTimeseries(db)
    const created: string[] = []

    await createIndexes(db, (name) => created.push(name))

    expect(created).toEqual([
      'creators.userId_1',
      'personaProfiles.creatorId_1',
      'platformAccounts.creatorId_1_platform_1',
      'contentItems.platform_1_externalId_1',
      'raidExclusions.creatorId_1_broadcasterId_1',
      'accounts.provider_1_providerAccountId_1',
      'accounts.userId_1_provider_1',
      'contentItems.creatorId_1_publishedAt_-1__id_-1',
      'raidLog.creatorId_1_startedAt_-1',
      'incomingRaids.creatorId_1_receivedAt_-1',
      'channelSightings.meta.creatorId_1_seenAt_-1',
      `metricSnapshots.${SNAPSHOT_ITEM_INDEX}`,
    ])
    await db.dropDatabase()
  })

  it('createIndexes builds the others when one fails, then throws the first error', async () => {
    const db = getClient().db(`index-specs-${randomUUID().slice(0, 8)}`)
    await createTimeseries(db)
    await db.collection('creators').insertMany([{ userId: 'same' }, { userId: 'same' }])
    await db.collection('contentItems').createIndex({ platform: 1, externalId: 1 })
    const results: [string, unknown][] = []

    const building = createIndexes(db, (name, error) => results.push([name, error]))

    await expect(building).rejects.toMatchObject({ code: 11000 })
    expect(results).toEqual([
      ['creators.userId_1', expect.objectContaining({ code: 11000 })],
      ['personaProfiles.creatorId_1', undefined],
      ['platformAccounts.creatorId_1_platform_1', undefined],
      ['contentItems.platform_1_externalId_1', expect.objectContaining({ code: 86 })],
      ['raidExclusions.creatorId_1_broadcasterId_1', undefined],
      ['accounts.provider_1_providerAccountId_1', undefined],
      ['accounts.userId_1_provider_1', undefined],
      ['contentItems.creatorId_1_publishedAt_-1__id_-1', undefined],
      ['raidLog.creatorId_1_startedAt_-1', undefined],
      ['incomingRaids.creatorId_1_receivedAt_-1', undefined],
      ['channelSightings.meta.creatorId_1_seenAt_-1', undefined],
      [`metricSnapshots.${SNAPSHOT_ITEM_INDEX}`, undefined],
    ])
    await db.dropDatabase()
  })

  it('createIndexes stops at once when no server answers', async () => {
    const createIndex = vi
      .spyOn(Collection.prototype, 'createIndex')
      .mockRejectedValue(new MongoServerSelectionError('gone', {} as never))

    await expect(createIndexes(getClient().db('never-written'))).rejects.toThrow('gone')

    expect(createIndex).toHaveBeenCalledTimes(1)
    createIndex.mockRestore()
  })

  // The app and the tests share createIndexes: only the ops script may drop.
  it('createIndexes leaves a superseded index in place', async () => {
    const db = getClient().db(`index-specs-${randomUUID().slice(0, 8)}`)
    await createTimeseries(db)
    const superseded = await db
      .collection('contentItems')
      .createIndex({ creatorId: 1, publishedAt: -1 })

    await createIndexes(db)

    expect(await db.collection('contentItems').indexExists(superseded)).toBe(true)
    await db.dropDatabase()
  })

  it('createIndexes builds the same indexes on plain collections, which stay plain', async () => {
    const db = getClient().db(`index-specs-${randomUUID().slice(0, 8)}`)
    for (const { name } of TIMESERIES_COLLECTIONS) await db.createCollection(name)

    await createIndexes(db)

    for (const { name } of TIMESERIES_COLLECTIONS) {
      expect(await db.listCollections({ name }).toArray()).toMatchObject([{ type: 'collection' }])
      expect(await db.collection(name).indexes()).toHaveLength(2) // and _id
    }
    await db.dropDatabase()
  })
})
