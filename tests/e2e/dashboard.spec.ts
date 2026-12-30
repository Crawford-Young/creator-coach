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
const YEARS_OF_DAYS = 900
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

// Followers by age in days. A window's oldest reading is N days old at any
// time of day, so each step ends just short of a preset.
const FOLLOWER_STEPS = [
  { maxAge: 6, followers: 4000 },
  { maxAge: 29, followers: 3900 },
  { maxAge: 89, followers: 3500 },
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

test('a laptop screen holds the cards and the first row of charts', async ({ page, context }) => {
  await seedDashboard(context)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/')

  const chart = page.getByRole('slider', { name: `${AUDIENCE_CHART}, by day` })
  await expect(chart).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('slider', { name: 'Views, by day' })).toBeInViewport({ ratio: 1 })
})

test('a phone never scrolls sideways', async ({ page, context }) => {
  const creatorId = await seedSignedInCreator(context)
  await seedPlatformAccount(creatorId, 'twitch', 'e2e_twitch')
  // The longest name YouTube allows is 100 characters.
  await seedPlatformAccount(creatorId, 'youtube', 'A very long channel name '.repeat(4).trim())
  await seedChannelDays(creatorId, 'twitch', SEEDED_DAYS, (day) => ({ followers: 1000 + day }))
  await seedChannelDays(creatorId, 'youtube', SEEDED_DAYS, (day) => ({
    subscribers: 98_765_432 + day,
    views: 9_876_543_210 + day * 1000,
  }))
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 640 })
    await page.goto('/')
    await expect(page.getByRole('slider', { name: `${AUDIENCE_CHART}, by day` })).toBeAttached()

    const overflow = await page
      .getByRole('main')
      .evaluate((main) => main.scrollWidth - main.clientWidth)
    expect(overflow, `at ${width}px`).toBe(0)
  }
})

test('reading another day never moves the plot', async ({ page, context }) => {
  const creatorId = await seedSignedInCreator(context)
  await seedPlatformAccount(creatorId, 'twitch', 'e2e_twitch')
  await seedPlatformAccount(creatorId, 'youtube', 'E2E YouTube')
  await seedChannelDays(creatorId, 'twitch', SEEDED_DAYS, (day) => ({
    followers: 1_234_000 + day,
  }))
  // Half the days have no YouTube figure, so the reading gets shorter there.
  await seedChannelDays(creatorId, 'youtube', Math.floor(SEEDED_DAYS / 2), (day) => ({
    subscribers: 2_345_000 + day,
  }))
  const chart = page.getByRole('slider', { name: `${AUDIENCE_CHART}, by day` })

  for (const width of [320, 480, 1180, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/')
    await chart.focus()
    await page.keyboard.press('Home')
    const first = await chart.boundingBox()
    await page.keyboard.press('End')
    expect(await chart.boundingBox()).toEqual(first)
  }
})

test('no large figure runs into the next column', async ({ page, context }) => {
  const creatorId = await seedSignedInCreator(context)
  await seedPlatformAccount(creatorId, 'twitch', 'e2e_twitch')
  await seedPlatformAccount(creatorId, 'youtube', 'E2E YouTube')
  await seedChannelDays(creatorId, 'twitch', SEEDED_DAYS, (day) => ({ followers: 1000 + day }))
  await seedChannelDays(creatorId, 'youtube', SEEDED_DAYS, (day) => ({
    subscribers: 9_999_900 + day,
    views: 9_876_543_210 + day,
    watchTimeMin: 330_000 + day,
  }))

  for (const width of [1024, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/')
    const figures = page.getByRole('main').locator('p.text-xl')
    await expect(figures).toHaveCount(4)
    const overflowing = await figures.evaluateAll((nodes) =>
      nodes.filter((node) => node.scrollWidth > node.clientWidth).map((node) => node.textContent),
    )
    expect(overflowing).toEqual([])
  }
})

test('years of history name the year, with room for every label', async ({ page, context }) => {
  const creatorId = await seedSignedInCreator(context)
  await seedPlatformAccount(creatorId, 'twitch', 'e2e_twitch')
  await seedPlatformAccount(creatorId, 'youtube', 'E2E YouTube')
  await seedChannelDays(creatorId, 'twitch', YEARS_OF_DAYS, (day) => ({ followers: day * 9 }))
  await seedChannelDays(creatorId, 'youtube', SEEDED_DAYS, (day) => ({ subscribers: 800 + day }))
  const chart = page.getByRole('slider', { name: `${AUDIENCE_CHART}, by day` })
  const labels = chart.locator('[data-axis="x"] text')

  for (const width of [320, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/?range=all')
    await expect(chart).toHaveAttribute('aria-valuetext', /^[A-Z][a-z]{2} \d{1,2}, \d{4}, /)
    await expect(labels.first()).toHaveText(/^[A-Z][a-z]{2} \d{4}$/)
    // The chart draws again when a scrollbar narrows it, so the labels are read in one go.
    await expect(async () => {
      const names = await labels.allTextContents()
      expect(new Set(names).size).toBe(names.length)

      const card = await chart.locator('..').boundingBox()
      const boxes = await labels.evaluateAll((texts) =>
        texts.map((text) => {
          const { left, right } = text.getBoundingClientRect()
          return { left, right }
        }),
      )
      expect(boxes.length).toBeGreaterThan(0)
      let previousEnd = card?.x ?? 0
      for (const { left, right } of boxes) {
        expect(left).toBeGreaterThan(previousEnd)
        previousEnd = right
      }
      expect(previousEnd).toBeLessThan((card?.x ?? 0) + (card?.width ?? 0))
    }).toPass({ timeout: 10_000 })
    expect(
      await page.getByRole('main').evaluate((main) => main.scrollWidth - main.clientWidth),
    ).toBe(0)

    // Reading out a day still leaves the plot where it is.
    await chart.focus()
    await page.keyboard.press('Home')
    const first = await chart.boundingBox()
    await page.keyboard.press('End')
    expect(await chart.boundingBox()).toEqual(first)
  }
})

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } })

  test('a tap reads the day under the finger, and it stays', async ({ page, context }) => {
    await seedDashboard(context)
    await page.goto('/')

    const chart = page.getByRole('slider', { name: `${AUDIENCE_CHART}, by day` })
    await chart.scrollIntoViewIfNeeded()
    // The left edge of the plot. The default range is wider than the data, so
    // that is the first seeded day.
    await chart.tap({ position: { x: 60, y: 60 } })

    const reading = page.getByTestId('trend-reading').first()
    await expect(reading).toContainText('1,000')
    await expect(chart).toHaveAttribute('aria-valuenow', '0')

    // A tap anywhere else lets go of it.
    await page.getByRole('heading', { level: 1 }).tap()
    await expect(reading).toContainText('1,290')
  })
})

test('the arrow keys read a chart day by day', async ({ page, context }) => {
  await seedDashboard(context)
  await page.goto('/')

  const chart = page.getByRole('slider', { name: `${AUDIENCE_CHART}, by day` })
  const reading = page.getByTestId('trend-reading').first()
  await chart.focus()
  await expect(reading).toContainText('1,290')
  await page.keyboard.press('ArrowLeft')
  await expect(reading).toContainText('1,280')
  await page.keyboard.press('Home')
  await expect(reading).toContainText('1,000')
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

  // A day axis includes the day it is compared with: 7 days is 8 rows.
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

test('watch time is summed over the range’s days, not the one before them', async ({
  page,
  context,
}) => {
  const creatorId = await seedSignedInCreator(context)
  await seedPlatformAccount(creatorId, 'youtube', 'E2E YouTube')
  await seedChannelDays(creatorId, 'youtube', SEEDED_DAYS, () => ({
    subscribers: 800,
    watchTimeMin: 100,
  }))

  await page.goto('/?range=7d')

  await expect(
    page.getByRole('main').locator('p.text-xl').filter({ hasText: /^700$/ }),
  ).toBeVisible()
  await expect(page.getByRole('table', { name: /^Watch time/ }).locator('tbody tr')).toHaveCount(7)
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
  await expect(twitch.getByRole('button', { name: 'Reconnect Twitch' })).toBeVisible()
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
  await expect(main.getByRole('button', { name: 'Reconnect Twitch' })).toHaveCount(0)
})

test('active links raise no reauth banner', async ({ page, context }) => {
  await seedDashboard(context)
  await page.goto('/')

  const main = page.getByRole('main')
  await expect(page.getByRole('table', { name: AUDIENCE_CHART })).toBeAttached()
  await expect(main.getByText(/access for .+ expired/)).toHaveCount(0)
  await expect(main.getByRole('link', { name: 'Reconnect YouTube' })).toHaveCount(0)
  await expect(main.getByRole('button', { name: 'Reconnect Twitch' })).toHaveCount(0)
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
