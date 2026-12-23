// Typed door to ./index-specs.mjs. Pure module (no env import) so
// tests/globalSetup.ts can build the same indexes as ensureIndexes() before
// any vitest worker runs.

export interface IndexSpec {
  readonly collection: string
  readonly key: Readonly<Record<string, 1 | -1>>
}

export {
  createIndexes,
  DEFAULT_DB_NAME,
  METRIC_SNAPSHOTS_COLLECTION,
  METRIC_SNAPSHOTS_OPTIONS,
  UNIQUE_INDEXES,
} from './index-specs.mjs'
