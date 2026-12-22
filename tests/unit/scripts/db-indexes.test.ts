// @vitest-environment node
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from 'mongodb'
import { getClient } from '@/db'

const SCRIPT = path.join(process.cwd(), 'scripts/db-indexes.mjs')
const DEPLOY_SCRIPT = path.join(process.cwd(), 'scripts/deploy-indexes.mjs')
const OLD_READ_INDEX = 'creatorId_1_publishedAt_-1'
const NEW_READ_INDEX = 'creatorId_1_publishedAt_-1__id_-1'
const DROPPED = `contentItems.${OLD_READ_INDEX} dropped (superseded)`
const NOT_PRESENT = `contentItems.${OLD_READ_INDEX} not present, nothing to drop (superseded)`

let db: Db

interface ScriptResult {
  readonly code: number
  readonly output: string
}

/** Plain node, no TypeScript, as `just db-indexes` and the Vercel build run it. */
async function run(script: string, env: Record<string, string>): Promise<ScriptResult> {
  // VERCEL_ENV cleared: the test process must not decide which branch runs.
  const childEnv = { ...process.env, VERCEL_ENV: '', MONGODB_DB: db.databaseName, ...env }
  return new Promise((resolve) => {
    execFile(process.execPath, [script], { env: childEnv }, (error, stdout, stderr) => {
      resolve({ code: Number(error?.code ?? 0), output: stdout + stderr })
    })
  })
}

async function runScript(): Promise<string> {
  const { code, output } = await run(SCRIPT, {})
  expect(code).toBe(0)
  return output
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

describe('scripts/db-indexes.mjs, when it fails', () => {
  it('names the step and the error, not the stored value that breaks a unique index', async () => {
    const userId = 'private-user-id'
    await db.collection('creators').insertMany([{ userId }, { userId }])

    const { code, output } = await run(SCRIPT, {})

    expect(code).toBe(1)
    expect(output).toContain('building indexes, before the first one: MongoServerError 11000')
    expect(output).not.toContain(userId)
    expect(await db.collection('creators').countDocuments()).toBe(2)
  })

  it.each([
    ['unreachable', 'mongodb://someone:hunter2@127.0.0.1:1/?serverSelectionTimeoutMS=200'],
    ['malformed', 'mongodb://someone:hunter2@127.0.0.1:notaport/'],
    ['not a MongoDB address', 'someone:hunter2@127.0.0.1'],
  ])('keeps the connection string out of its output when it is %s', async (_, uri) => {
    const { code, output } = await run(SCRIPT, { MONGODB_URI: uri })

    expect(code).toBe(1)
    expect(output).toContain('Failed to update indexes while connecting: Mongo')
    expect(output).not.toMatch(/someone|hunter2|127\.0\.0\.1|notaport/)
  })
})

describe('scripts/deploy-indexes.mjs', () => {
  it('runs in the Vercel build, before next build', () => {
    const config: unknown = JSON.parse(readFileSync('vercel.json', 'utf8'))

    expect(config).toHaveProperty('buildCommand', 'node scripts/deploy-indexes.mjs && pnpm build')
  })

  it('updates the indexes on a production deploy', async () => {
    const { code, output } = await run(DEPLOY_SCRIPT, { VERCEL_ENV: 'production' })

    expect(code).toBe(0)
    expect(output).toContain(NOT_PRESENT)
    expect(await contentIndexNames()).toContain(NEW_READ_INDEX)
  })

  it('fails the production build when the indexes cannot be updated', async () => {
    const { code } = await run(DEPLOY_SCRIPT, { VERCEL_ENV: 'production', MONGODB_URI: '' })

    expect(code).toBe(1)
  })

  it.each(['preview', 'development', ''])(
    'leaves the database alone when VERCEL_ENV is "%s"',
    async (vercelEnv) => {
      const { code, output } = await run(DEPLOY_SCRIPT, { VERCEL_ENV: vercelEnv })

      expect(code).toBe(0)
      expect(output).toBe('Not a production deploy: database indexes left alone\n')
      expect(await db.listCollections().toArray()).toEqual([])
    },
  )
})
