// Typed door to ./index-specs.mjs. Pure module (no env import) so
// tests/globalSetup.ts can build the same indexes as ensureIndexes() before
// any vitest worker runs.

export interface IndexSpec {
  readonly collection: string
  readonly key: Readonly<Record<string, 1 | -1>>
}

export {
  assertTimeseriesCollections,
  createIndexes,
  DEFAULT_DB_NAME,
  TIMESERIES_COLLECTIONS,
} from './index-specs.mjs'
