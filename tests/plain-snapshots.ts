// First setup file of the `plain-snapshots` project (vitest.config.ts): its
// suites use the database where globalSetup made metricSnapshots a plain
// collection, as production's is.
import { PLAIN_SNAPSHOTS_DB } from './globalSetup'

process.env.MONGODB_DB = PLAIN_SNAPSHOTS_DB
