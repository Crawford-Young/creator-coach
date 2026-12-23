// Setup file of the `plain-timeseries` project (vitest.config.ts): its
// suites use the database where globalSetup made every collection in
// TIMESERIES_COLLECTIONS a plain one, as production's metricSnapshots is.
import { PLAIN_TIMESERIES_DB } from './globalSetup'

process.env.MONGODB_DB = PLAIN_TIMESERIES_DB
