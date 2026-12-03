import AxeBuilder from '@axe-core/playwright'
import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import {
  seedContentItem,
  seedCreator,
  seedItemDays,
  seedPersona,
  seedPlatformAccount,
  seedSession,
  wipe,
} from './helpers/seed'

const SESSION_COOKIE_NAME = 'authjs.session-token'
const BASE_URL = 'http://localhost:3000'
const SEEDED_DAYS = 3
// First navigation pays the dev-mode compile of the content module graph.
const FILE_TIMEOUT_MS = 60_000
const THEMES = ['dark', 'light'] as const

async function authenticate(context: BrowserContext, sessionToken: string): Promise<void> {
  await context.addCookies([{ name: SESSION_COOKIE_NAME, value: sessionToken, url: BASE_URL }])
}

/** Three items across both platforms, with views that order differently from dates. */
async function seedLibrary(context: BrowserContext): Promise<void> {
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

for (const theme of THEMES) {
  test(`content page has no axe violations in the ${theme} theme`, async ({ page, context }) => {
    await seedLibrary(context)
    await page.addInitScript((value) => window.localStorage.setItem('theme', value), theme)

    await page.goto('/content')
    await expect(page.locator('html')).toHaveClass(new RegExp(`\\b${theme}\\b`))
    await expect(page.getByRole('table')).toBeVisible()
    // The sr-only caption must not escape the shell's scroller.
    const { scrollHeight, innerHeight } = await page.evaluate(() => ({
      scrollHeight: document.documentElement.scrollHeight,
      innerHeight: window.innerHeight,
    }))
    expect(scrollHeight).toBe(innerHeight)

    const results = await new AxeBuilder({ page }).analyze()
    expect(results.violations.map((violation) => violation.id)).toEqual([])
  })
}
