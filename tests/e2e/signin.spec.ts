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

test.describe('signed in', () => {
  let session: SeededSession

  async function addSessionCookie(context: BrowserContext): Promise<void> {
    const value = session.sessionToken
    await context.addCookies([{ name: SESSION_COOKIE_NAME, value, url: BASE_URL }])
  }

  test.beforeEach(async ({ context }) => {
    await wipe()
    session = await seedSession()
    await seedPersona(await seedCreator(session.userId))
    await addSessionCookie(context)
  })

  test('/signin says who is signed in and Continue goes to the dashboard', async ({ page }) => {
    await page.goto('/signin?error=Configuration')

    await expect(page.getByText('You are signed in as E2E Creator')).toBeVisible()
    await expect(page.getByText(/still signed in\. try again/i)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Continue with Twitch' })).toBeHidden()

    await page.getByRole('link', { name: 'Continue' }).click()

    await expect(page).toHaveURL(`${BASE_URL}/`)
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
  })

  for (const [place, path, viewport] of [
    ['the sign-in page', '/signin?error=AccountNotLinked', undefined],
    ['the sidebar', '/', undefined],
    ['the collapsed sidebar on a phone', '/content', PHONE],
  ] as const) {
    test(`Sign out on ${place} ends the session`, async ({ page, context }) => {
      if (viewport) await page.setViewportSize(viewport)
      await page.addInitScript(hideDevIndicator)
      await page.goto(path)

      await page.getByRole('button', { name: 'Sign out' }).click()

      await expect(page).toHaveURL(`${BASE_URL}/signin`)
      await expect(page.getByRole('button', { name: 'Continue with Twitch' })).toBeVisible()
      expect(await countSessions(session.userId)).toBe(0)

      // The session is over for a browser that still sends the old cookie, too.
      await addSessionCookie(context)
      await page.goto('/')
      await expect(page).toHaveURL(/\/signin/)
      await expect(page.getByRole('button', { name: 'Continue with Twitch' })).toBeVisible()
    })
  }

  for (const theme of THEMES) {
    test(`axe: a refusal while signed in has zero violations in the ${theme} theme`, async ({
      page,
    }) => {
      await preferTheme(page, theme)
      await page.route('**/api/auth/**', (route) => route.abort())
      await page.goto('/signin?error=AccountNotLinked')
      await expect(page.getByText(/sign out first to use another/i)).toBeVisible()

      await page.getByRole('button', { name: 'Sign out' }).click()

      await expect(page.getByText(/could not sign out/i)).toBeVisible()
      await expectNoAxeViolations(page, theme)
    })

    test(`a failed sign-out in the collapsed sidebar on a phone in the ${theme} theme`, async ({
      page,
    }) => {
      await page.setViewportSize(PHONE)
      await page.addInitScript(hideDevIndicator)
      await preferTheme(page, theme)
      await page.route('**/api/auth/**', (route) => route.abort())
      await page.goto('/content')
      const signOut = page.getByRole('button', { name: 'Sign out' })
      const toast = page.locator('[data-sonner-toast]', { hasText: /could not sign out/i })

      await signOut.click()

      // An icon and words, so that it reads as an error without colour.
      await expect(toast).toBeVisible()
      await expect(toast.locator('[data-icon] svg')).toBeVisible()
      // A toast stays up while the pointer is on it.
      await toast.hover()
      await expectNoAxeViolations(page, theme)

      // Meanwhile the heading can be read and the button pressed.
      const heading = page.getByRole('heading', { level: 1 })
      const [headingBox, toastBox, buttonBox] = await Promise.all(
        [heading, toast, signOut].map((part) => part.boundingBox()),
      )
      if (!headingBox || !toastBox || !buttonBox) throw new Error('a part is not on the page')
      expect(toastBox.y).toBeGreaterThanOrEqual(headingBox.y + headingBox.height)
      expect(toastBox.y + toastBox.height).toBeLessThan(buttonBox.y)

      await page.unroute('**/api/auth/**')
      await signOut.click()
      await expect(page).toHaveURL(`${BASE_URL}/signin`)
    })
  }
})
