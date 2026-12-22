install:
    pnpm install

dev:
    pnpm dev

test:
    pnpm vitest run --coverage

e2e:
    pnpm playwright test

storybook:
    pnpm storybook

storybook-build:
    pnpm build-storybook

lint:
    pnpm eslint . && pnpm prettier --check .

typecheck:
    pnpm tsc --noEmit

check: lint typecheck test build-check e2e

db-indexes:
    node --env-file=.env scripts/db-indexes.mjs

migrate-youtube-types:
    node --env-file=.env scripts/migrate-youtube-types.mjs

# Alias kept for the owner's existing to-do; runs the same script.
migrate-shorts: migrate-youtube-types

# next build with the placeholder env tests/e2e/start-server.mjs also reads, so env validation
# passes without a .env. Sourced values beat the shell's and .env's, and so does the empty
# SKIP_ENV_VALIDATION, so validation always runs (unset would let .env turn it off).
build-check:
    set -a && . ./tests/placeholder.env && set +a && SKIP_ENV_VALIDATION= MONGODB_DB=creator-coach-build pnpm build
