import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import {
  seedClips,
  seedContentItem,
  seedCreator,
  seedItemDays,
  seedPersona,
  seedPlatformAccount,
  seedSession,
  wipe,
} from './helpers/seed'
import { THEMES, expectNoAxeViolations, preferTheme } from './helpers/axe'

const SESSION_COOKIE_NAME = 'authjs.session-token'
const BASE_URL = 'http://localhost:3000'
const SEEDED_DAYS = 3
// CONTENT_LIST_LIMIT is 500: three clips are left for the second page.
const PAGED_CLIPS = 503
// First navigation pays the dev-mode compile of the content module graph.
const FILE_TIMEOUT_MS = 60_000

async function authenticate(context: BrowserContext, sessionToken: string): Promise<void> {
  await context.addCookies([{ name: SESSION_COOKIE_NAME, value: sessionToken, url: BASE_URL }])
}

/** Three items across both platforms, with views that order differently from dates. */
async function seedLibrary(context: BrowserContext): Promise<string> {
  const { sessionToken, userId } = await seedSession()
  const creatorId = await seedCreator(userId)
  await seedPersona(creatorId)
  await seedPlatformAccount(creatorId, 'twitch', 'e2e_twitch')
  await seedPlatformAccount(creatorId, 'youtube', 'E2E YouTube')

  const vod = await seedContentItem(creatorId, {
    platform: 'twitch',
    type: 'vod',
    title: 'Oldest VOD',
    publishedAt: new Date('2026-07-01T18:00:00.000Z'),
  })
  const video = await seedContentItem(creatorId, {
    platform: 'youtube',
    type: 'video',
    title: 'Middle video',
    publishedAt: new Date('2026-07-10T18:00:00.000Z'),
  })
  await seedContentItem(creatorId, {
    platform: 'twitch',
    type: 'clip',
    title: '',
    publishedAt: new Date('2026-07-20T18:00:00.000Z'),
  })
  await seedItemDays(creatorId, 'twitch', vod, SEEDED_DAYS, (day) => ({ views: 5000 + day }))
  await seedItemDays(creatorId, 'youtube', video, SEEDED_DAYS, (day) => ({
    views: 200 + day,
    likes: 20,
    comments: 4,
  }))
  await authenticate(context, sessionToken)
  return creatorId
}

async function bodyTitles(page: Page): Promise<string[]> {
  return page.locator('tbody tr td:first-child a').allTextContents()
}

test.describe.configure({ mode: 'serial', timeout: FILE_TIMEOUT_MS })

test.beforeEach(async () => {
  await wipe()
})

test('lists seeded content newest first with its latest metrics', async ({ page, context }) => {
  await seedLibrary(context)

  await page.goto('/content')
  await expect(page.getByRole('heading', { level: 1, name: 'Content' })).toBeVisible()
  await expect(page).toHaveTitle('Content | Creator Coach')
  expect(await bodyTitles(page)).toEqual(['Untitled Clip', 'Middle video', 'Oldest VOD'])

  const vodRow = page.getByRole('row').filter({ hasText: 'Oldest VOD' })
  await expect(vodRow.getByText('5,002')).toBeVisible()
  await expect(vodRow.getByText('VOD', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Middle video' })).toHaveAttribute(
    'href',
    /^\/content\/[0-9a-f]{24}$/,
  )
  // The sidebar keeps the section lit.
  await expect(page.getByRole('link', { name: 'Content' }).first()).toHaveAttribute(
    'aria-current',
    'page',
  )
})

test('a sort header link sorts and then flips direction', async ({ page, context }) => {
  await seedLibrary(context)
  await page.goto('/content')

  await page.getByRole('link', { name: 'Views' }).click()
  await expect(page).toHaveURL(/\/content\?sort=views&dir=desc$/)
  await expect(page.getByRole('columnheader', { name: 'Views' })).toHaveAttribute(
    'aria-sort',
    'descending',
  )
  expect(await bodyTitles(page)).toEqual(['Oldest VOD', 'Middle video', 'Untitled Clip'])

  await page.getByRole('link', { name: 'Views' }).click()
  await expect(page).toHaveURL(/\/content\?sort=views&dir=asc$/)
  await expect(page.getByRole('columnheader', { name: 'Views' })).toHaveAttribute(
    'aria-sort',
    'ascending',
  )
  // Unmeasured items stay last in both directions.
  expect(await bodyTitles(page)).toEqual(['Middle video', 'Oldest VOD', 'Untitled Clip'])
})

test('a platform filter narrows the table and an unknown sort falls back', async ({
  page,
  context,
}) => {
  await seedLibrary(context)

  await page.goto('/content?sort=not-a-column&platform=youtube')
  expect(await bodyTitles(page)).toEqual(['Middle video'])
  await expect(
    page.getByRole('navigation', { name: 'Filter by platform' }).getByRole('link', {
      name: 'YouTube',
    }),
  ).toHaveAttribute('aria-current', 'page')
})

// Tall enough for every row where scrollbars take up room: only the width is under test.
const PHONE = { width: 320, height: 800 }
const LONG_WORD = 'https://example.com/'.padEnd(90, 'abcdefghij')

test('a phone shows each item’s title, date and views without scrolling', async ({
  page,
  context,
}) => {
  const creatorId = await seedLibrary(context)
  const item = await seedContentItem(creatorId, {
    platform: 'youtube',
    type: 'video',
    title: LONG_WORD,
    publishedAt: new Date('2026-07-12T18:00:00.000Z'),
  })
  await seedItemDays(creatorId, 'youtube', item, SEEDED_DAYS, () => ({ views: 1_234_567 }))
  await page.setViewportSize(PHONE)
  await page.goto('/content')

  // A link pasted as a title has nowhere to break.
  await expect(page.getByRole('link', { name: LONG_WORD })).toBeVisible()
  const row = page.getByRole('row').filter({ hasText: 'Oldest VOD' })
  for (const cell of [
    row.getByRole('link', { name: 'Oldest VOD' }),
    row.getByText('Jul 1, 2026'),
    row.getByText('5,002'),
    page.getByText('1,234,567'),
  ]) {
    await expect(cell).toBeInViewport({ ratio: 1 })
  }
  // The other metrics scroll inside the card; the page itself never moves sideways.
  const main = page.getByRole('main')
  expect(await main.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
})

// Beside the sidebar a tablet's table is hardly wider than a phone's.
test('titles keep a readable width at every screen size', async ({ page, context }) => {
  const creatorId = await seedLibrary(context)
  const title = 'Ranked climb to Diamond with viewers, the full stream from start to finish'
  const item = await seedContentItem(creatorId, {
    platform: 'youtube',
    type: 'video',
    title,
    publishedAt: new Date('2026-07-12T18:00:00.000Z'),
  })
  await seedItemDays(creatorId, 'youtube', item, SEEDED_DAYS, () => ({
    views: 1_234_567,
    likes: 123_456,
    comments: 12_345,
  }))

  for (const { width, atLeast } of [
    { width: 320, atLeast: 75 },
    { width: 375, atLeast: 130 },
    { width: 768, atLeast: 155 },
    { width: 1024, atLeast: 155 },
    { width: 1280, atLeast: 250 },
  ]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/content')
    const link = page.getByRole('link', { name: title })
    const block = await link.locator('..').boundingBox()
    expect(block?.width, `at ${width}`).toBeGreaterThanOrEqual(atLeast)
  }
})

test('the whole title cell opens the item, and a whole column head sorts', async ({
  page,
  context,
}) => {
  await seedLibrary(context)

  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/content')
    const head = page.getByRole('columnheader', { name: 'Title' })
    const box = await head.boundingBox()
    await head.click({ position: { x: (box?.width ?? 0) - 4, y: (box?.height ?? 0) - 4 } })
    await expect(head).toHaveAttribute('aria-sort', 'ascending')

    // The top left corner: over the padding on a phone, the thumbnail on a laptop.
    const cell = page.getByRole('cell', { name: 'Oldest VOD' })
    await cell.click({ position: { x: 14, y: 6 } })
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Oldest VOD')
  }
})

for (const theme of THEMES) {
  test(`older items are a page away, and an item leads back there, in the ${theme} theme`, async ({
    page,
    context,
  }) => {
    const { sessionToken, userId } = await seedSession()
    const creatorId = await seedCreator(userId)
    await seedPersona(creatorId)
    await seedClips(creatorId, PAGED_CLIPS)
    await authenticate(context, sessionToken)
    await preferTheme(page, theme)
    await page.setViewportSize({ width: 390, height: 800 })
    const main = page.getByRole('main')
    const sideways = (): Promise<number> => main.evaluate((el) => el.scrollWidth - el.clientWidth)

    await page.goto('/content')
    await expect(
      page.getByText('Showing the 500 most recently published items. Sorting ranks only these.'),
    ).toBeVisible()
    expect(await sideways()).toBe(0)

    const pages = page.getByRole('navigation', { name: 'Content pages' })
    await pages.getByRole('link', { name: 'Older items' }).click()
    await expect(page).toHaveURL(/\/content\?page=2$/)
    const notice = page.getByText(
      'Showing items 501 to 503, newest first. Sorting ranks only these.',
    )
    // The new page starts at its top, not where the old one was scrolled to.
    await expect(notice).toBeInViewport()
    expect(await bodyTitles(page)).toEqual(['Clip 3', 'Clip 2', 'Clip 1'])
    await expect(pages.getByRole('link', { name: 'Newer items' })).toBeVisible()
    await expect(pages.getByRole('link', { name: 'Older items' })).toHaveCount(0)
    expect(await sideways()).toBe(0)
    await expectNoAxeViolations(page, theme)

    await page.getByRole('link', { name: 'Clip 2', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Clip 2')
    await page.getByRole('link', { name: 'Back to content' }).click()
    await expect(page).toHaveURL(/\/content\?page=2$/)
    await expect(notice).toBeVisible()
  })

  test(`content page has no axe violations in the ${theme} theme`, async ({ page, context }) => {
    await seedLibrary(context)
    await preferTheme(page, theme)

    await page.goto('/content')
    await expect(page.getByRole('table')).toBeVisible()
    // The sr-only caption must not escape the shell's scroller.
    const { scrollHeight, innerHeight } = await page.evaluate(() => ({
      scrollHeight: document.documentElement.scrollHeight,
      innerHeight: window.innerHeight,
    }))
    expect(scrollHeight).toBe(innerHeight)

    await expectNoAxeViolations(page, theme)
  })
}
