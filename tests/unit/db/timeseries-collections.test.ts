// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterAll, expect, inject, it } from 'vitest'
import { ensureIndexes, getClient, getDb } from '@/db'
import { TIMESERIES_COLLECTIONS } from '@/db/indexes'

declare module 'vitest' {
  interface ProvidedContext {
    timeseriesType: 'collection' | 'timeseries'
  }
}

afterAll(() => getClient().close())

// Also proves that each project really runs on its own kind: vitest.config.ts
// says which, not the setup file that picks the database.
it.each(TIMESERIES_COLLECTIONS.map(({ name }) => name))(
  'ensureIndexes accepts %s as it is, and changes no row',
  async (name) => {
    const creatorId = randomUUID()
    const now = new Date()
    await getDb().collection(name).insertOne({ capturedAt: now, seenAt: now, meta: { creatorId } })
    const mine = (): Promise<unknown> =>
      getDb().collection(name).find({ 'meta.creatorId': creatorId }).toArray()
    const before = await mine()

    await ensureIndexes()

    expect(before).toHaveLength(1)
    expect(await mine()).toEqual(before)
    const [found] = await getDb().listCollections({ name }).toArray()
    expect(found).toHaveProperty('type', inject('timeseriesType'))
  },
)
