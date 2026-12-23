// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { Collection, MongoServerSelectionError } from 'mongodb'
import { describe, expect, it, vi } from 'vitest'
import { getClient } from '@/db'
import {
  createIndexes,
  METRIC_SNAPSHOTS_COLLECTION,
  METRIC_SNAPSHOTS_OPTIONS,
} from '@/db/index-specs.mjs'

const SNAPSHOT_ITEM_INDEX =
  'meta.creatorId_1_meta.scope_1_meta.platform_1_meta.itemExternalId_1_capturedAt_-1'

describe('index specs', () => {
  it('describes metricSnapshots as an hourly time-series on capturedAt/meta', () => {
    expect(METRIC_SNAPSHOTS_COLLECTION).toBe('metricSnapshots')
    expect(METRIC_SNAPSHOTS_OPTIONS).toEqual({
      timeseries: { timeField: 'capturedAt', metaField: 'meta', granularity: 'hours' },
    })
  })

  it('createIndexes reports each index it builds, unique ones first', async () => {
    const db = getClient().db(`index-specs-${randomUUID().slice(0, 8)}`)
    await db.createCollection(METRIC_SNAPSHOTS_COLLECTION, METRIC_SNAPSHOTS_OPTIONS)
    const created: string[] = []

    await createIndexes(db, (name) => created.push(name))

    expect(created).toEqual([
      'creators.userId_1',
      'personaProfiles.creatorId_1',
      'platformAccounts.creatorId_1_platform_1',
      'contentItems.platform_1_externalId_1',
      'contentItems.creatorId_1_publishedAt_-1__id_-1',
      `metricSnapshots.${SNAPSHOT_ITEM_INDEX}`,
    ])
    await db.dropDatabase()
  })

  it('createIndexes builds the others when one fails, then throws the first error', async () => {
    const db = getClient().db(`index-specs-${randomUUID().slice(0, 8)}`)
    await db.createCollection(METRIC_SNAPSHOTS_COLLECTION, METRIC_SNAPSHOTS_OPTIONS)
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
      ['contentItems.creatorId_1_publishedAt_-1__id_-1', undefined],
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
    await db.createCollection(METRIC_SNAPSHOTS_COLLECTION, METRIC_SNAPSHOTS_OPTIONS)
    const superseded = await db
      .collection('contentItems')
      .createIndex({ creatorId: 1, publishedAt: -1 })

    await createIndexes(db)

    expect(await db.collection('contentItems').indexExists(superseded)).toBe(true)
    await db.dropDatabase()
  })
})
