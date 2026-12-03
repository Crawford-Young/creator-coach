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

# next build with the same placeholder env tests/e2e/start-server.mjs injects, so env validation
# passes without a .env. Placeholders only; no real secrets. TOKEN_ENC_KEY is 32 bytes of 0x01, base64.
build-check:
    MONGODB_URI=mongodb://127.0.0.1:27097 MONGODB_DB=creator-coach-build AUTH_TWITCH_ID=build-placeholder-client-id AUTH_TWITCH_SECRET=build-placeholder-client-secret AUTH_GOOGLE_ID=build-placeholder-google-client-id AUTH_GOOGLE_SECRET=build-placeholder-google-client-secret AUTH_SECRET=build-placeholder-secret-not-production TOKEN_ENC_KEY=AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE= CRON_SECRET=build-placeholder-cron-secret NEXT_PUBLIC_APP_URL=http://localhost:3000 pnpm build
