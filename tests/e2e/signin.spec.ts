import { expect, test, type BrowserContext } from '@playwright/test'
import { THEMES, expectNoAxeViolations, preferTheme } from './helpers/axe'
import {
  countSessions,
  seedCreator,
  seedPersona,
  seedSession,
  wipe,
  type SeededSession,
} from './helpers/seed'

const BASE_URL = 'http://localhost:3000'
const SESSION_COOKIE_NAME = 'authjs.session-token'
const PHONE = { width: 390, height: 844 }

// The badge `next dev` pins to the bottom-left corner lies over the sidebar's
// footer. A production build has none, so it is taken out as it appears.
function removeDevOverlay(): void {
  new MutationObserver(() => {
    document.querySelectorAll('nextjs-portal').forEach((overlay) => overlay.remove())
  }).observe(document, { childList: true, subtree: true })
}

// Never leaves for Twitch: requests to our own Auth.js routes are cut off instead.
const START_FAILED = /could not start the sign-in/i

test('a failed sign-in ends on /signin, not on an Auth.js page or in a loop', async ({ page }) => {
  await page.goto('/api/auth/error?error=Configuration')

  await expect(page).toHaveURL(/\/signin\?error=Configuration$/)
  await expect(page.getByText(/failed on our side/i)).toBeVisible()
})

for (const theme of THEMES) {
  test(`axe: failed sign-in states have zero violations in the ${theme} theme`, async ({
    page,
  }) => {
    await preferTheme(page, theme)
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
    await expect(page.getByText(/failed on our side/i)).toBeHidden()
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
      await page.addInitScript(removeDevOverlay)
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
  }
})
