import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test'
import {
  seedContentItem,
  seedCreator,
  seedItemDays,
  seedItemReading,
  seedPersona,
  seedPlatformAccount,
  seedSession,
  wipe,
} from './helpers/seed'
import { THEMES, expectNoAxeViolations, preferTheme } from './helpers/axe'

const SESSION_COOKIE_NAME = 'authjs.session-token'
const BASE_URL = 'http://localhost:3000'
const SEEDED_DAYS = 3
// Older than the drill-down's default 30 days.
const OLD_READING_AGE_DAYS = 200
// First navigation pays the dev-mode compile of the drill-down module graph.
const FILE_TIMEOUT_MS = 60_000
const OK_STATUS = 200
const NOT_FOUND_STATUS = 404
const ITEM_PATH = /\/content\/[0-9a-f]{24}$/

async function authenticate(context: BrowserContext, sessionToken: string): Promise<void> {
  await context.addCookies([{ name: SESSION_COOKIE_NAME, value: sessionToken, url: BASE_URL }])
}

/** A creator with one measured YouTube video and one measured Twitch VOD. */
async function seedCreatorLibrary(context: BrowserContext): Promise<void> {
  const { sessionToken, userId } = await seedSession()
  const creatorId = await seedCreator(userId)
  await seedPersona(creatorId)
  await seedPlatformAccount(creatorId, 'twitch', 'e2e_twitch')
  await seedPlatformAccount(creatorId, 'youtube', 'E2E YouTube')

  const vod = await seedContentItem(creatorId, {
    platform: 'twitch',
    type: 'vod',
    title: 'Ranked grind VOD',
    publishedAt: new Date('2026-07-01T18:00:00.000Z'),
  })
  const video = await seedContentItem(creatorId, {
    platform: 'youtube',
    type: 'video',
    title: 'Patch notes video',
    publishedAt: new Date('2026-07-10T18:00:00.000Z'),
  })
  await seedItemDays(creatorId, 'twitch', vod, SEEDED_DAYS, (day) => ({ views: 5000 + day }))
  await seedItemDays(creatorId, 'youtube', video, SEEDED_DAYS, (day) => ({
    views: 200 + day,
    likes: 20 + day,
    comments: 4,
  }))
  await authenticate(context, sessionToken)
}

/** The drill-down href the /content table links `title` to. */
async function itemHref(page: Page, title: string): Promise<string> {
  await page.goto('/content')
  const href = await page.getByRole('link', { name: title }).getAttribute('href')
  if (href === null) throw new Error(`no drill-down link for "${title}"`)
  return href
}

/**
 * Another creator's item id, read through that creator's own session, where it
 * must load: only then does a 404 for someone else prove tenant scoping.
 */
async function foreignItemHref(browser: Browser): Promise<string> {
  const context = await browser.newContext({ baseURL: BASE_URL })
  try {
    const { sessionToken, userId } = await seedSession()
    const creatorId = await seedCreator(userId)
    await seedPersona(creatorId)
    await seedContentItem(creatorId, {
      platform: 'youtube',
      type: 'video',
      title: 'Someone else’s video',
      publishedAt: new Date('2026-07-05T18:00:00.000Z'),
    })
    await authenticate(context, sessionToken)
    const ownerPage = await context.newPage()
    const href = await itemHref(ownerPage, 'Someone else’s video')
    const response = await ownerPage.goto(href)
    expect(response?.status(), 'the owner’s own item').toBe(OK_STATUS)
    return href
  } finally {
    await context.close()
  }
}

async function chartTitles(page: Page): Promise<string[]> {
  return page.getByRole('heading', { level: 3 }).allTextContents()
}

test.describe.configure({ mode: 'serial', timeout: FILE_TIMEOUT_MS })

test.beforeEach(async () => {
  await wipe()
})

test('opens a YouTube item from the content table with its detail and charts', async ({
  page,
  context,
}) => {
  await seedCreatorLibrary(context)
  await page.goto('/content')

  await page.getByRole('link', { name: 'Patch notes video' }).click()
  await expect(page).toHaveURL(ITEM_PATH)
  await expect(page.getByRole('heading', { level: 1, name: 'Patch notes video' })).toBeVisible()
  await expect(page).toHaveTitle('Patch notes video | Creator Coach')
  await expect(page.getByText('YouTube', { exact: true })).toBeVisible()
  await expect(page.getByText('Video', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: /^Watch on YouTube/ })).toHaveAttribute(
    'target',
    '_blank',
  )
  expect(await chartTitles(page)).toEqual(['Views', 'Likes', 'Comments'])
  // The latest seeded reading reaches the chart's table.
  await expect(
    page.getByRole('table', { name: 'Views' }).getByRole('cell', { name: '202' }),
  ).toHaveCount(1)
  // The drill-down defaults to 30 days, not the Overview's 90.
  const picker = page.getByRole('navigation', { name: 'Date range' })
  await expect(picker.getByRole('link', { name: '30 days' })).toHaveAttribute(
    'aria-current',
    'page',
  )
  // The sidebar keeps the section lit.
  await expect(page.getByRole('link', { name: 'Content', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  )

  await picker.getByRole('link', { name: '7 days' }).click()
  await expect(page).toHaveURL(/\/content\/[0-9a-f]{24}\?range=7d$/)
  await expect(picker.getByRole('link', { name: '7 days' })).toHaveAttribute('aria-current', 'page')

  await page.getByRole('link', { name: 'Back to content' }).click()
  await expect(page).toHaveURL(/\/content$/)
})

test('an item title keeps a readable width beside the sidebar', async ({ page, context }) => {
  const { sessionToken, userId } = await seedSession()
  const creatorId = await seedCreator(userId)
  await seedPersona(creatorId)
  const title = 'Ranked climb to Diamond with viewers, the full stream from start to finish'
  await seedContentItem(creatorId, {
    platform: 'youtube',
    type: 'video',
    title,
    publishedAt: new Date('2026-07-10T18:00:00.000Z'),
  })
  await authenticate(context, sessionToken)
  const href = await itemHref(page, title)

  for (const { width, atLeast } of [
    // The page's 288px, less a scrollbar where one takes up room.
    { width: 320, atLeast: 270 },
    { width: 768, atLeast: 400 },
    { width: 1024, atLeast: 400 },
  ]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto(href)
    const heading = await page.getByRole('heading', { level: 1 }).boundingBox()
    expect(heading?.width, `at ${width}`).toBeGreaterThanOrEqual(atLeast)
  }
})

test('an item last measured before the range points to a longer one', async ({ page, context }) => {
  const { sessionToken, userId } = await seedSession()
  const creatorId = await seedCreator(userId)
  await seedPersona(creatorId)
  const externalId = await seedContentItem(creatorId, {
    platform: 'youtube',
    type: 'video',
    title: 'Old video',
    publishedAt: new Date('2025-01-10T18:00:00.000Z'),
  })
  await seedItemReading(creatorId, 'youtube', externalId, OLD_READING_AGE_DAYS, { views: 77 })
  await authenticate(context, sessionToken)

  await page.goto(await itemHref(page, 'Old video'))
  await expect(page.getByText('No readings in this range')).toBeVisible()

  await page
    .getByRole('navigation', { name: 'Date range' })
    .getByRole('link', { name: 'All time' })
    .click()
  await expect(
    page.getByRole('table', { name: 'Views' }).getByRole('cell', { name: '77' }),
  ).toHaveCount(1)
})

test('the way back from an item keeps the list’s filters and sort', async ({ page, context }) => {
  await seedCreatorLibrary(context)
  const list = 'platform=youtube&sort=views&dir=asc'
  await page.goto(`/content?${list}`)

  await page.getByRole('link', { name: 'Patch notes video' }).click()
  await expect(page).toHaveURL(new RegExp(`/content/[0-9a-f]{24}\\?${list}$`))
  await page
    .getByRole('navigation', { name: 'Date range' })
    .getByRole('link', { name: '7 days' })
    .click()
  await expect(page).toHaveURL(new RegExp(`${list}&range=7d$`))
  // A reload keeps the way back.
  await page.reload()

  await page.getByRole('link', { name: 'Back to content' }).click()
  await expect(page).toHaveURL(`${BASE_URL}/content?${list}`)
  await expect(page.getByRole('link', { name: 'Ranked grind VOD' })).toHaveCount(0)
})

test('a Twitch item charts views only', async ({ page, context }) => {
  await seedCreatorLibrary(context)
  await page.goto(await itemHref(page, 'Ranked grind VOD'))

  await expect(page.getByRole('heading', { level: 1, name: 'Ranked grind VOD' })).toBeVisible()
  await expect(page.getByText('VOD', { exact: true })).toBeVisible()
  expect(await chartTitles(page)).toEqual(['Views'])
  await expect(
    page.getByRole('table', { name: 'Views' }).getByRole('cell', { name: '5,002' }),
  ).toHaveCount(1)
})

test('an unknown, malformed or foreign item id is a 404', async ({ page, context, browser }) => {
  await seedCreatorLibrary(context)
  const foreign = await foreignItemHref(browser)

  for (const path of ['/content/64b000000000000000000001', '/content/not-an-id', foreign]) {
    const response = await page.goto(path)
    expect(response?.status(), path).toBe(NOT_FOUND_STATUS)
    await expect(page).toHaveTitle('Item not found | Creator Coach')
    // Nowhere in the page, its title and metadata included.
    expect(await response?.text(), path).not.toContain('Someone else')
    await expect(page.getByRole('heading', { level: 1, name: 'Someone else’s video' })).toHaveCount(
      0,
    )
  }
})

for (const theme of THEMES) {
  test(`item page has no axe violations in the ${theme} theme`, async ({ page, context }) => {
    await seedCreatorLibrary(context)
    const href = await itemHref(page, 'Patch notes video')
    await preferTheme(page, theme)

    await page.goto(href)
    await expect(page.getByRole('table', { name: 'Views' })).toBeAttached()
    // The charts' sr-only tables must not escape the shell's scroller.
    const { scrollHeight, innerHeight } = await page.evaluate(() => ({
      scrollHeight: document.documentElement.scrollHeight,
      innerHeight: window.innerHeight,
    }))
    expect(scrollHeight).toBe(innerHeight)

    await expectNoAxeViolations(page, theme)
  })
}
