// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterAll, expect, it } from 'vitest'
import { collections, ensureIndexes, getClient, getDb } from '@/db'
import { METRIC_SNAPSHOTS_COLLECTION } from '@/db/indexes'
import { PLAIN_SNAPSHOTS_DB } from '../../globalSetup'

const name = METRIC_SNAPSHOTS_COLLECTION

afterAll(() => getClient().close())

// Also proves that each project really runs on its own kind.
it('ensureIndexes accepts the collection as it is, and changes no row', async () => {
  const isPlain = process.env.MONGODB_DB === PLAIN_SNAPSHOTS_DB
  const creatorId = randomUUID()
  await collections().metricSnapshots.insertOne({
    capturedAt: new Date(),
    meta: { creatorId, platform: 'twitch', scope: 'channel' },
    metrics: { followers: 1 },
  })
  const mine = (): Promise<unknown> =>
    getDb().collection(name).find({ 'meta.creatorId': creatorId }).toArray()
  const before = await mine()

  await ensureIndexes()

  expect(before).toHaveLength(1)
  expect(await mine()).toEqual(before)
  const [found] = await getDb().listCollections({ name }).toArray()
  expect(found).toHaveProperty('type', isPlain ? 'collection' : 'timeseries')
})
