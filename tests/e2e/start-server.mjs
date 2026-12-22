import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { MongoClient } from 'mongodb'
import { MongoMemoryServer } from 'mongodb-memory-server'
import {
  createIndexes,
  METRIC_SNAPSHOTS_COLLECTION,
  METRIC_SNAPSHOTS_OPTIONS,
} from '../../src/db/index-specs.mjs'

const E2E_DB = 'creator-coach-e2e'

const mongod = await MongoMemoryServer.create({ instance: { port: 27097 } })

// Same shape as production (scripts/db-indexes.mjs) and tests/globalSetup.ts:
// the time-series collection first (a seed insert into a missing collection
// would auto-create it plain), then the indexes, so concurrent upserts cannot
// insert duplicates.
const setupClient = new MongoClient(mongod.getUri())
try {
  const db = setupClient.db(E2E_DB)
  await db.createCollection(METRIC_SNAPSHOTS_COLLECTION, METRIC_SNAPSHOTS_OPTIONS)
  await createIndexes(db)
} finally {
  await setupClient.close()
}

// Explicit env set here beats `.env` in Next, so these placeholders keep E2E
// independent of a checkout's `.env` (CI has none; a local one may leave
// required vars blank) and of real credentials.
const placeholders = parseEnv(readFileSync(new URL('../placeholder.env', import.meta.url), 'utf8'))

const dev = spawn('pnpm', ['dev'], {
  stdio: 'inherit',
  shell: true,
  env: {
    ...process.env,
    ...placeholders,
    MONGODB_DB: E2E_DB,
  },
})
dev.on('exit', (code) => {
  void mongod.stop().then(() => process.exit(code ?? 0))
})
