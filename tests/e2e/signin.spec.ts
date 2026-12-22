import { test, expect } from '@playwright/test'
import { THEMES, expectNoAxeViolations, preferTheme } from './helpers/axe'
import { seedCreator, seedPersona, seedSession, wipe } from './helpers/seed'

const SESSION_COOKIE_NAME = 'authjs.session-token'
const BASE_URL = 'http://localhost:3000'
// First navigation pays the dev-mode compile of the sign-in route.
const FILE_TIMEOUT_MS = 60_000
const START_FAILED = /could not start the sign-in/i

test.describe.configure({ mode: 'serial', timeout: FILE_TIMEOUT_MS })

test.beforeEach(async () => {
  await wipe()
})

test('a failed sign-in ends on /signin, not on an Auth.js page or in a loop', async ({ page }) => {
  await page.goto('/api/auth/error?error=Configuration')

  await expect(page).toHaveURL(/\/signin\?error=Configuration$/)
  await expect(page.getByText(/failed on our side/i)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Continue with Twitch' })).toBeEnabled()
  await expect(page).toHaveTitle('Sign in | Creator Coach')

  await page.getByRole('link', { name: 'Privacy' }).click()
  await expect(page).toHaveURL('/privacy')
})

// Auth.js keeps the session when saving the creator fails, so this visitor is
// signed in with nothing behind it. The lead to onboarding repairs that.
test('a first sign-in that saved no creator still reaches onboarding', async ({
  page,
  context,
}) => {
  const { sessionToken } = await seedSession()
  await context.addCookies([{ name: SESSION_COOKIE_NAME, value: sessionToken, url: BASE_URL }])

  await page.goto('/signin')

  await expect(page).toHaveURL(`${BASE_URL}/onboarding`)
  await expect(page.getByRole('main')).toBeVisible()
})

test('a signed-in creator skips the page, unless there is an error to read', async ({
  page,
  context,
}) => {
  const { sessionToken, userId } = await seedSession()
  await seedPersona(await seedCreator(userId))
  await context.addCookies([{ name: SESSION_COOKIE_NAME, value: sessionToken, url: BASE_URL }])

  await page.goto('/signin')
  await expect(page).toHaveURL(`${BASE_URL}/`)

  await page.goto('/signin?error=OAuthAccountNotLinked')
  await expect(page.getByRole('main').getByRole('alert')).toContainText('signed in with first')
  await page.getByRole('link', { name: 'Back to overview' }).click()
  await expect(page).toHaveURL(`${BASE_URL}/`)
})

for (const theme of THEMES) {
  test(`axe: failed sign-in states have zero violations in the ${theme} theme`, async ({
    page,
  }) => {
    await preferTheme(page, theme)
    // Never leaves for Twitch: requests to our own Auth.js routes are cut off.
    await page.route('**/api/auth/**', (route) => route.abort())
    await page.goto('/signin?error=OAuthCallbackError')
    await expect(page.getByText(/twitch did not finish/i)).toBeVisible()

    await page.getByRole('button', { name: 'Continue with Twitch' }).click()

    await expect(page.getByText(START_FAILED)).toBeVisible()
    await expectNoAxeViolations(page, theme)
  })
}
