// @vitest-environment node
import { randomUUID } from 'node:crypto'
import type { Db } from 'mongodb'
import { describe, expect, it } from 'vitest'
import { getClient } from '@/db'
import {
  assertTimeseriesCollections,
  createIndexes,
  TIMESERIES_COLLECTIONS,
} from '@/db/index-specs.mjs'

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
      'incomingRaids.messageId_1',
      'contentItems.creatorId_1_publishedAt_-1__id_-1',
      'raidLog.creatorId_1_startedAt_-1',
      'incomingRaids.creatorId_1_receivedAt_-1',
      'channelSightings.meta.creatorId_1_seenAt_-1',
      `metricSnapshots.${SNAPSHOT_ITEM_INDEX}`,
    ])
    await db.dropDatabase()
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
  it('accepts collections that are missing or time-series', async () => {
    const db = getClient().db(`index-specs-${randomUUID().slice(0, 8)}`)
    await expect(assertTimeseriesCollections(db)).resolves.toBeUndefined()

    await createTimeseries(db)

    await expect(assertTimeseriesCollections(db)).resolves.toBeUndefined()
    await db.dropDatabase()
  })

  it('names every collection that exists plain', async () => {
    const db = getClient().db(`index-specs-${randomUUID().slice(0, 8)}`)
    for (const { name } of TIMESERIES_COLLECTIONS) await db.createCollection(name)

    await expect(assertTimeseriesCollections(db)).rejects.toThrow(
      /^metricSnapshots, channelSightings: not a time-series collection/,
    )
    await db.dropDatabase()
  })
})
