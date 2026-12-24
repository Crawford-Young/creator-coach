import { test, expect, type BrowserContext } from '@playwright/test'
import { seedCreator, seedPersona, seedSession, wipe } from './helpers/seed'
import { THEMES, expectNoAxeViolations, preferTheme } from './helpers/axe'

const SESSION_COOKIE_NAME = 'authjs.session-token'
// First navigation pays the dev-mode compile of the route.
const FILE_TIMEOUT_MS = 60_000
const NOT_FOUND_STATUS = 404
const PHONE = { width: 375, height: 812 }
const UNKNOWN_PATH = '/no-such-page'
const UNKNOWN_ITEM_PATH = '/content/not-an-id'

test.describe.configure({ mode: 'serial', timeout: FILE_TIMEOUT_MS })

test.beforeEach(async () => {
  await wipe()
})

async function signIn(context: BrowserContext, baseURL: string | undefined): Promise<void> {
  const { sessionToken, userId } = await seedSession()
  await seedPersona(await seedCreator(userId))
  await context.addCookies([{ name: SESSION_COOKIE_NAME, value: sessionToken, url: baseURL }])
}

test('an unknown address is a 404 that leads home', async ({ page }) => {
  const response = await page.goto(UNKNOWN_PATH)

  expect(response?.status()).toBe(NOT_FOUND_STATUS)
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible()
  await expect(page.getByRole('main')).toHaveCount(1)
  await expect(page.getByRole('link', { name: 'Back to home' })).toHaveAttribute('href', '/')
})

test('an unknown content id is a 404 inside the shell', async ({ page, context, baseURL }) => {
  await signIn(context, baseURL)
  const response = await page.goto(UNKNOWN_ITEM_PATH)

  expect(response?.status()).toBe(NOT_FOUND_STATUS)
  const main = page.getByRole('main')
  await expect(main).toHaveCount(1)
  await expect(main.getByRole('heading', { level: 1, name: 'Item not found' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Content', exact: true }).first()).toBeVisible()

  await main.getByRole('link', { name: 'Back to home' }).click()
  await expect(page).toHaveURL('/')
})

test('neither not-found page scrolls sideways on a phone', async ({ page, context, baseURL }) => {
  await signIn(context, baseURL)
  await page.setViewportSize(PHONE)

  for (const path of [UNKNOWN_PATH, UNKNOWN_ITEM_PATH]) {
    await page.goto(path)
    await expect(page.getByRole('link', { name: 'Back to home' })).toBeVisible()
    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    expect(width, path).toBeLessThanOrEqual(PHONE.width)
  }
})

for (const theme of THEMES) {
  test(`the not-found pages have no axe violations in ${theme}`, async ({
    page,
    context,
    baseURL,
  }) => {
    await signIn(context, baseURL)
    await preferTheme(page, theme)

    for (const path of [UNKNOWN_PATH, UNKNOWN_ITEM_PATH]) {
      await page.goto(path)
      await expect(page.getByRole('link', { name: 'Back to home' })).toBeVisible()
      await expectNoAxeViolations(page, theme)
    }
  })
}
