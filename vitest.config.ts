import { configDefaults, defineConfig } from 'vitest/config'
import tsconfigPaths from 'vite-tsconfig-paths'
import react from '@vitejs/plugin-react'

const TIMESERIES_SUITES = [
  'tests/unit/collab/{finder,sightings}.test.ts',
  'tests/unit/connectors/{twitch,twitch-raids,youtube,youtube-analytics}.test.ts',
  'tests/unit/db/timeseries-collections.test.ts',
  'tests/unit/ingest/{run-*,youtube-backfill}.test.ts',
  'tests/unit/metrics/{query,live,content-list}.test.ts',
  'tests/unit/raids/finder.test.ts',
]

export default defineConfig({
  plugins: [tsconfigPaths(), react()],
  test: {
    environment: 'happy-dom',
    globalSetup: ['./tests/globalSetup.ts'],
    setupFiles: ['./tests/setup.ts'],
    globals: true,
    // Playwright specs live under tests/e2e and must never be collected by vitest.
    // .claude/** holds agent git worktrees: full repo copies whose db tests
    // would run against this suite's shared memory server.
    exclude: [...configDefaults.exclude, 'tests/e2e/**', '.claude/**'],
    // Multi-step form walks drive ~24 fields through userEvent; the default
    // 5s budget is tight under happy-dom on CI, so allow extra headroom.
    testTimeout: 15000,
    // next-auth imports `next/server` without its .js extension, which plain
    // Node ESM cannot resolve; inlined, Vite resolves it, so the sign-in tests
    // can drive the real handler.
    server: { deps: { inline: ['next-auth'] } },
    env: {
      NEXT_PUBLIC_APP_URL: 'http://localhost:3000',
    },
    projects: [
      { extends: true, test: { name: 'unit', provide: { timeseriesType: 'timeseries' } } },
      {
        // The suites that write or read a time-series collection, once more on plain ones.
        extends: true,
        test: {
          name: 'plain-timeseries',
          provide: { timeseriesType: 'collection' },
          include: TIMESERIES_SUITES,
          setupFiles: ['./tests/plain-timeseries.ts'],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      // vitest 4 removed coverage.all — without an explicit include, only
      // files loaded during the run are reported, silently narrowing the
      // 100% thresholds to whatever the tests happen to import.
      include: ['src/**'],
      thresholds: {
        statements: 100,
        functions: 100,
        lines: 100,
        branches: 97,
      },
      exclude: [
        // Generated and dependency dirs: untracked, so absent from a fresh checkout
        'node_modules/',
        '.next/',
        'coverage/',
        'storybook-static/',
        // Tests, stories and config: not app code
        'tests/',
        '.storybook/**',
        'stories/**',
        '**/*.stories.{ts,tsx}',
        '**/*.config.{ts,mjs,js}',
        'src/env.ts',
        // Infrastructure files requiring real credentials — tested via integration/E2E
        'src/db/**',
        'src/lib/auth.ts',
        'src/lib/ui.ts',
        // Next.js App Router files — tested via E2E / component tests
        'src/app/**',
        // Ops scripts: their tests run them as child processes, which coverage does not see
        'scripts/**',
      ],
    },
  },
})
