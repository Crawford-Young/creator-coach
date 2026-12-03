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

check: lint typecheck test e2e

db-indexes:
    node --env-file=.env scripts/db-indexes.mjs

migrate-youtube-types:
    node --env-file=.env scripts/migrate-youtube-types.mjs

# Alias kept for the owner's existing to-do; runs the same script.
migrate-shorts: migrate-youtube-types
