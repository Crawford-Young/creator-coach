import { test, expect, type BrowserContext } from '@playwright/test'
import {
  seedChannelDays,
  seedCreator,
  seedPersona,
  seedPlatformAccount,
  seedSession,
  wipe,
} from './helpers/seed'

const SESSION_COOKIE_NAME = 'authjs.session-token'
const BASE_URL = 'http://localhost:3000'
const SEEDED_DAYS = 30
// First navigation pays the dev-mode compile of the dashboard module graph.
const FILE_TIMEOUT_MS = 60_000

async function authenticate(context: BrowserContext, sessionToken: string): Promise<void> {
  await context.addCookies([{ name: SESSION_COOKIE_NAME, value: sessionToken, url: BASE_URL }])
}

test.describe.configure({ mode: 'serial', timeout: FILE_TIMEOUT_MS })

test.beforeEach(async () => {
  await wipe()
})

test('overview with a month of data scrolls inside the shell, not the page', async ({
  page,
  context,
}) => {
  const { sessionToken, userId } = await seedSession()
  const creatorId = await seedCreator(userId)
  await seedPersona(creatorId)
  await seedPlatformAccount(creatorId, 'twitch', 'e2e_twitch')
  await seedPlatformAccount(creatorId, 'youtube', 'E2E YouTube')
  await seedChannelDays(creatorId, 'twitch', SEEDED_DAYS, (day) => ({
    followers: 1000 + day * 10,
    subPoints: 40 + day,
  }))
  await seedChannelDays(creatorId, 'youtube', SEEDED_DAYS, (day) => ({
    subscribers: 800 + day * 5,
    views: 40_000 + day * 500,
    watchTimeMin: 300 + day,
  }))
  await authenticate(context, sessionToken)

  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible()
  // The trend charts' sr-only data tables are position:absolute. With no
  // positioned ancestor inside the shell's scroller they lay out against
  // <body> and stretch the document far past the viewport.
  await expect(page.getByRole('table').first()).toBeAttached()
  const { scrollHeight, innerHeight } = await page.evaluate(() => ({
    scrollHeight: document.documentElement.scrollHeight,
    innerHeight: window.innerHeight,
  }))
  expect(scrollHeight).toBe(innerHeight)
})
