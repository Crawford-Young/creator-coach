// @vitest-environment node
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from 'mongodb'
import { getClient } from '@/db'

const SCRIPT = path.join(process.cwd(), 'scripts/db-indexes.mjs')
const OLD_READ_INDEX = 'creatorId_1_publishedAt_-1'
const NEW_READ_INDEX = 'creatorId_1_publishedAt_-1__id_-1'
const DROPPED = `contentItems.${OLD_READ_INDEX} dropped (superseded)`
const NOT_PRESENT = `contentItems.${OLD_READ_INDEX} not present, nothing to drop (superseded)`

let db: Db

/** The ops script as `just db-indexes` runs it: plain node, no TypeScript. */
async function runScript(): Promise<string> {
  const { stdout } = await promisify(execFile)(process.execPath, [SCRIPT], {
    env: { ...process.env, MONGODB_DB: db.databaseName },
  })
  return stdout
}

async function contentIndexNames(): Promise<string[]> {
  const indexes = await db.collection('contentItems').indexes()
  return indexes.map((index) => String(index.name)).sort()
}

beforeEach(() => {
  db = getClient().db(`db-indexes-${randomUUID().slice(0, 8)}`)
})

afterEach(async () => {
  await db.dropDatabase()
})

describe('scripts/db-indexes.mjs', () => {
  it('replaces the superseded read index, keeps every other one, and reruns as a no-op', async () => {
    await db.collection('contentItems').createIndex({ creatorId: 1, publishedAt: -1 })
    await db.collection('contentItems').createIndex({ title: 1 })
    const expected = ['_id_', NEW_READ_INDEX, 'platform_1_externalId_1', 'title_1'].sort()

    const first = await runScript()

    expect(await contentIndexNames()).toEqual(expected)
    expect(first).toContain(DROPPED)
    // Built before the old one goes, so /content is never without an index.
    expect(first.indexOf(`contentItems.${NEW_READ_INDEX} created`)).toBeGreaterThan(-1)
    expect(first.indexOf(`contentItems.${NEW_READ_INDEX} created`)).toBeLessThan(
      first.indexOf(DROPPED),
    )

    const second = await runScript()

    expect(await contentIndexNames()).toEqual(expected)
    expect(second).toContain(NOT_PRESENT)
    expect(second).not.toContain(DROPPED)
  })

  it('runs on an empty database, where there is nothing to drop', async () => {
    const output = await runScript()

    expect(output).toContain(NOT_PRESENT)
    expect(await contentIndexNames()).toEqual(
      ['_id_', NEW_READ_INDEX, 'platform_1_externalId_1'].sort(),
    )
  })
})
