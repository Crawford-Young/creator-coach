import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import type { PlatformAccountStatus } from '@/db'
import { THEMES, expectNoAxeViolations, preferTheme } from './helpers/axe'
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
// Older than the widest bounded preset, so 'all' shows more than '90d'.
const HISTORY_DAYS = 120
const DAY_MS = 24 * 60 * 60 * 1000
const AUDIENCE_CHART = 'Followers & subscribers'
// First navigation pays the dev-mode compile of the dashboard module graph.
const FILE_TIMEOUT_MS = 60_000

async function authenticate(context: BrowserContext, sessionToken: string): Promise<void> {
  await context.addCookies([{ name: SESSION_COOKIE_NAME, value: sessionToken, url: BASE_URL }])
}

interface LinkStatuses {
  readonly twitch: PlatformAccountStatus
  readonly youtube: PlatformAccountStatus
}

const HEALTHY: LinkStatuses = { twitch: 'active', youtube: 'active' }
const EXPIRED: LinkStatuses = { twitch: 'reauth_required', youtube: 'reauth_required' }

/** A signed-in creator with a persona and no platform linked yet. */
async function seedSignedInCreator(context: BrowserContext): Promise<string> {
  const { sessionToken, userId } = await seedSession()
  const creatorId = await seedCreator(userId)
  await seedPersona(creatorId)
  await authenticate(context, sessionToken)
  return creatorId
}

/** Both platforms linked, with a month of channel snapshots each. */
async function seedDashboard(
  context: BrowserContext,
  statuses: LinkStatuses = HEALTHY,
): Promise<void> {
  const creatorId = await seedSignedInCreator(context)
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
}

// Followers by age in days. A window's oldest reading is N or N-1 days old
// depending on the time of day, so each step holds across both ages.
const FOLLOWER_STEPS = [
  { maxAge: 5, followers: 4000 },
  { maxAge: 28, followers: 3900 },
  { maxAge: 88, followers: 3500 },
  { maxAge: 100, followers: 3000 },
]
const EARLIEST_FOLLOWERS = 1000

function followersAtAge(age: number): number {
  return FOLLOWER_STEPS.find((step) => age <= step.maxAge)?.followers ?? EARLIEST_FOLLOWERS
}

function utcDayNumber(epochMs: number): number {
  return Math.floor(epochMs / DAY_MS)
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
})

test('every range preset rewrites the URL and the data on screen', async ({ page, context }) => {
  const creatorId = await seedSignedInCreator(context)
  await seedPlatformAccount(creatorId, 'twitch', 'e2e_twitch')
  const seededOn = utcDayNumber(Date.now())
  await seedChannelDays(creatorId, 'twitch', HISTORY_DAYS, (day) => ({
    followers: followersAtAge(HISTORY_DAYS - 1 - day),
  }))

  await page.goto('/')
  const picker = page.getByRole('navigation', { name: 'Date range' })
  const trend = page.getByTestId('metric-trend-followers')
  const rows = page.getByRole('table', { name: AUDIENCE_CHART }).locator('tbody tr')

  // A day axis includes its boundary day: 7 days is 8 rows.
  await expect(picker.getByRole('link', { name: '90 days' })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await expect(trend).toHaveText('+1,000 in range')
  await expect(rows).toHaveCount(91)

  // 'all' runs from the first seeded day to today, so it grows at UTC midnight.
  const historyRows = (): number => HISTORY_DAYS + utcDayNumber(Date.now()) - seededOn
  const presets = [
    { label: '7 days', range: '7d', delta: '+100 in range', days: () => 8 },
    { label: '30 days', range: '30d', delta: '+500 in range', days: () => 31 },
    { label: 'All time', range: 'all', delta: '+3,000 in range', days: historyRows },
    { label: '90 days', range: '90d', delta: '+1,000 in range', days: () => 91 },
  ]
  for (const preset of presets) {
    await picker.getByRole('link', { name: preset.label }).click()
    await expect(page).toHaveURL(`${BASE_URL}/?range=${preset.range}`)
    await expect(picker.locator('[aria-current="page"]')).toHaveText(preset.label)
    await expect(trend).toHaveText(preset.delta)
    await expect(rows).toHaveCount(preset.days())
  }
})

test('every expired link raises a banner with its own reconnect action', async ({
  page,
  context,
}) => {
  await seedDashboard(context, EXPIRED)
  await page.goto('/')

  const main = page.getByRole('main')
  await expect(main.getByText(/access for .+ expired/)).toHaveCount(2)
  const banners = main.getByRole('alert')
  const twitch = banners.filter({ hasText: 'Twitch access for e2e_twitch expired' })
  const youtube = banners.filter({ hasText: 'YouTube access for E2E YouTube expired' })
  await expect(twitch.getByText('Twitch access for e2e_twitch expired')).toBeVisible()
  await expect(twitch.getByRole('button', { name: 'Continue with Twitch' })).toBeVisible()
  await expect(youtube.getByText('YouTube access for E2E YouTube expired')).toBeVisible()
  await expect(youtube.getByRole('link', { name: 'Reconnect YouTube' })).toHaveAttribute(
    'href',
    '/api/connections/google/start',
  )
  // A stale link keeps its data on screen below the banner.
  await expect(page.getByRole('table', { name: AUDIENCE_CHART })).toBeAttached()
})

test('only the expired link is flagged', async ({ page, context }) => {
  await seedDashboard(context, { twitch: 'active', youtube: 'reauth_required' })
  await page.goto('/')

  const main = page.getByRole('main')
  await expect(main.getByText(/access for .+ expired/)).toHaveText(/^YouTube access/)
  await expect(main.getByRole('button', { name: 'Continue with Twitch' })).toHaveCount(0)
})

test('active links raise no reauth banner', async ({ page, context }) => {
  await seedDashboard(context)
  await page.goto('/')

  const main = page.getByRole('main')
  await expect(page.getByRole('table', { name: AUDIENCE_CHART })).toBeAttached()
  await expect(main.getByText(/access for .+ expired/)).toHaveCount(0)
  await expect(main.getByRole('link', { name: 'Reconnect YouTube' })).toHaveCount(0)
  await expect(main.getByRole('button', { name: 'Continue with Twitch' })).toHaveCount(0)
})

for (const theme of THEMES) {
  test(`axe: empty overview has zero violations in the ${theme} theme`, async ({
    page,
    context,
  }) => {
    await seedSignedInCreator(context)
    await preferTheme(page, theme)

    await page.goto('/')
    await expect(page.getByText('No platforms linked yet')).toBeVisible()
    await expectNoAxeViolations(page, theme)
  })

  test(`axe: seeded overview has zero violations in the ${theme} theme`, async ({
    page,
    context,
  }) => {
    // Expired links, so the sweep covers both banners as well as cards and charts.
    await seedDashboard(context, EXPIRED)
    await preferTheme(page, theme)

    await page.goto('/')
    await expect(page.getByRole('main').getByText(/access for .+ expired/)).toHaveCount(2)
    await expect(page.getByRole('table', { name: AUDIENCE_CHART })).toBeAttached()
    await expectDocumentFitsViewport(page)
    await expectNoAxeViolations(page, theme)
  })
}
