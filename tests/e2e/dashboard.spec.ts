import AxeBuilder from '@axe-core/playwright'
import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import type { PlatformAccountStatus } from '@/db'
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
const THEMES = ['dark', 'light'] as const
// rangeDayKeys counts the boundary day: a 90-day axis is 91 rows, 7 days is 8.
const DEFAULT_RANGE_ROWS = 91
const WEEK_RANGE_ROWS = 8
const AUDIENCE_CHART = 'Followers & subscribers'

interface AccountStatuses {
  readonly twitch: PlatformAccountStatus
  readonly youtube: PlatformAccountStatus
}

const HEALTHY: AccountStatuses = { twitch: 'active', youtube: 'active' }

async function authenticate(context: BrowserContext, sessionToken: string): Promise<void> {
  await context.addCookies([{ name: SESSION_COOKIE_NAME, value: sessionToken, url: BASE_URL }])
}

/** A creator with both platforms linked and a month of channel snapshots each. */
async function seedDashboard(
  context: BrowserContext,
  statuses: AccountStatuses = HEALTHY,
): Promise<void> {
  const { sessionToken, userId } = await seedSession()
  const creatorId = await seedCreator(userId)
  await seedPersona(creatorId)
  await seedPlatformAccount(creatorId, 'twitch', 'e2e_twitch', statuses.twitch)
  await seedPlatformAccount(creatorId, 'youtube', 'E2E YouTube', statuses.youtube)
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
}

// The trend charts' sr-only data tables are position:absolute. With no
// positioned ancestor inside the shell's scroller they lay out against <body>
// and stretch the document far past the viewport.
async function expectDocumentFitsViewport(page: Page): Promise<void> {
  const { scrollHeight, innerHeight } = await page.evaluate(() => ({
    scrollHeight: document.documentElement.scrollHeight,
    innerHeight: window.innerHeight,
  }))
  expect(scrollHeight).toBe(innerHeight)
}

test.describe.configure({ mode: 'serial', timeout: FILE_TIMEOUT_MS })

test.beforeEach(async () => {
  await wipe()
})

test('overview with a month of data scrolls inside the shell, not the page', async ({
  page,
  context,
}) => {
  await seedDashboard(context)

  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible()
  await expect(page.getByRole('table').first()).toBeAttached()
  await expectDocumentFitsViewport(page)
  // Healthy links raise no reauth banner.
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0)
})

test('the range picker defaults to 90 days and narrows the charts to a week', async ({
  page,
  context,
}) => {
  await seedDashboard(context)
  await page.goto('/')

  const picker = page.getByRole('navigation', { name: 'Date range' })
  const audienceRows = page.getByRole('table', { name: AUDIENCE_CHART }).locator('tbody tr')
  await expect(picker.getByRole('link', { name: '90 days' })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await expect(audienceRows).toHaveCount(DEFAULT_RANGE_ROWS)

  await picker.getByRole('link', { name: '7 days' }).click()
  await expect(page).toHaveURL(`${BASE_URL}/?range=7d`)
  await expect(picker.getByRole('link', { name: '7 days' })).toHaveAttribute('aria-current', 'page')
  await expect(picker.getByRole('link', { name: '90 days' })).not.toHaveAttribute('aria-current')
  await expect(audienceRows).toHaveCount(WEEK_RANGE_ROWS)
})

test('an expired link raises a reauth banner with its own reconnect action', async ({
  page,
  context,
}) => {
  await seedDashboard(context, { twitch: 'reauth_required', youtube: 'reauth_required' })
  await page.goto('/')

  const alerts = page.getByRole('main').getByRole('alert')
  await expect(alerts).toHaveCount(2)
  const twitch = alerts.filter({ hasText: 'Twitch access for e2e_twitch expired' })
  await expect(twitch.getByRole('button', { name: 'Continue with Twitch' })).toBeVisible()
  const youtube = alerts.filter({ hasText: 'YouTube access for E2E YouTube expired' })
  await expect(youtube.getByRole('link', { name: 'Reconnect YouTube' })).toHaveAttribute(
    'href',
    '/api/connections/google/start',
  )
  // A stale link keeps its data on screen below the banner.
  await expect(page.getByRole('table', { name: AUDIENCE_CHART })).toBeAttached()
})

for (const theme of THEMES) {
  test(`overview has no axe violations in the ${theme} theme`, async ({ page, context }) => {
    // One stale link, so the sweep covers the banner as well as cards and charts.
    await seedDashboard(context, { twitch: 'active', youtube: 'reauth_required' })
    await page.addInitScript((value) => window.localStorage.setItem('theme', value), theme)

    await page.goto('/')
    await expect(page.locator('html')).toHaveClass(new RegExp(`\\b${theme}\\b`))
    await expect(page.getByRole('main').getByRole('alert')).toHaveCount(1)
    await expect(page.getByRole('table', { name: AUDIENCE_CHART })).toBeAttached()
    await expectDocumentFitsViewport(page)

    const results = await new AxeBuilder({ page }).analyze()
    expect(results.violations.map((violation) => violation.id)).toEqual([])
  })
}
